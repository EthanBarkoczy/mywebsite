import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";

// Keep migration IDs immutable. New schema changes get a new numbered file.
const migrations = [[1, readFileSync(new URL("./migrations/001-portal.sql",import.meta.url),"utf8")]];
const connection = new AsyncLocalStorage();
const lockNamespace = 48823;
const schemaLock = 1;
const writeLock = 2;

export function portalPool(url, {max=4} = {}) {
  if (!url || !["postgres:","postgresql:"].includes(new URL(url).protocol)) {
    throw new Error("Set DATABASE_URL to the hosted Postgres connection string.");
  }
  const pool = new pg.Pool({
    connectionString:url, max, idleTimeoutMillis:10_000, connectionTimeoutMillis:5_000,
    allowExitOnIdle:true
  });
  // pg emits idle network loss on the pool; do not log a connection string.
  pool.on("error", err=>console.error("Portal database connection interrupted.", err.code || ""));
  return pool;
}

// All statements in a transaction must use the same checked-out connection.
async function withTransaction(pool, fn) {
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { releaseError = rollbackError; }
    throw err;
  } finally {
    client.release(releaseError);
  }
}

export async function migratePortal(pool) {
  await withTransaction(pool, async client => {
    await client.query("SELECT pg_advisory_xact_lock($1, $2)",[lockNamespace,schemaLock]);
    await client.query("CREATE TABLE IF NOT EXISTS portal_schema (version INTEGER PRIMARY KEY)");
    const applied = new Set((await client.query("SELECT version FROM portal_schema")).rows.map(row=>row.version));
    if ([...applied].some(version=>!migrations.some(([known])=>known===version))) {
      throw new Error("Database schema is newer than this portal build.");
    }
    for (const [version, sql] of migrations) {
      if (applied.has(version)) continue;
      await client.query(sql);
      await client.query("INSERT INTO portal_schema(version) VALUES ($1)",[version]);
    }
  });
}

// Refuse to start a public client deployment with the owner connection,
// an admin role, or an incomplete policy install.
export async function verifyClientRole(pool) {
  const result = await pool.query(`SELECT current_user = 'cortelis_client_runtime'
    AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
    AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member=r.oid)
    AND NOT has_table_privilege(current_user,'public.counters','SELECT, INSERT, UPDATE, DELETE')
    AND row_security_active('public.users') AND row_security_active('public.records')
    AND row_security_active('public.sessions') AND row_security_active('public.invites')
    AND row_security_active('public.limits')
    AND (SELECT count(*) FROM pg_policies WHERE schemaname='public'
      AND policyname IN ('cortelis_client_users','cortelis_client_read','cortelis_client_insert','cortelis_client_ticket_update',
        'cortelis_client_sessions','cortelis_client_invites','cortelis_client_limits'))=7
    AS scoped FROM pg_roles r WHERE r.rolname=current_user`);
  if (result.rows[0]?.scoped !== true) throw new Error("Client deployment requires the restricted Postgres role.");
}

export function postgresStorage(pool) {
  const query = (sql, values = []) => {
    const scope = connection.getStore();
    return (scope?.pool === pool ? scope.client : pool).query(sql,values);
  };
  const first = async (sql,values) => (await query(sql,values)).rows[0];
  async function transaction(fn) {
    // Higher-level actions may call an operation that is also atomic on its own.
    if (connection.getStore()?.pool === pool) return fn();
    return withTransaction(pool, async (client) => {
      // The owner workflow performs short read-check-write transactions.
      // Serialize these across function instances, never during external mail calls.
      await client.query("SELECT pg_advisory_xact_lock($1, $2)",[lockNamespace,writeLock]);
      return connection.run({pool,client}, fn);
    });
  }
  async function get(kind,id) {
    return (await first("SELECT data FROM records WHERE kind=$1 AND id=$2",[kind,id]))?.data;
  }
  async function list(kind,clientId) {
    const result = clientId === undefined
      ? await query("SELECT data FROM records WHERE kind=$1 ORDER BY created DESC,seq DESC",[kind])
      : await query('SELECT data FROM records WHERE kind=$1 AND "clientId"=$2 ORDER BY created DESC,seq DESC',[kind,clientId]);
    return result.rows.map(row=>row.data);
  }
  async function put(kind,data,emailId=null) {
    const row = {id:randomUUID(),createdAt:new Date().toISOString(),...data};
    const result = await query(`INSERT INTO records(id,kind,"clientId",data,created,"emailId")
      VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT(id) DO UPDATE SET "clientId"=excluded."clientId",data=excluded.data
      WHERE records.kind=excluded.kind RETURNING data`,
      [row.id,kind,kind==="clients" ? row.id : (row.clientId??null),JSON.stringify(row),row.createdAt,emailId]);
    if (!result.rows.length) throw new Error("Cross-table record ID conflict.");
    return result.rows[0].data;
  }
  async function next(kind) {
    return (await first(`INSERT INTO counters VALUES ($1,1)
      ON CONFLICT(kind) DO UPDATE SET value=counters.value+1 RETURNING value`,[kind])).value;
  }
  async function limited(key,max,duration) {
    const now = Date.now();
    if (key === "global-login" || key === "client-global-login") await query("DELETE FROM limits WHERE expires<=$1",[now]);
    const result = await first(`INSERT INTO limits AS l VALUES ($1,1,$2)
      ON CONFLICT(key) DO UPDATE SET hits=CASE WHEN l.expires<=$3 THEN 1 ELSE l.hits+1 END,
      expires=CASE WHEN l.expires<=$3 THEN excluded.expires ELSE l.expires END RETURNING hits`,[key,now+duration,now]);
    return result.hits > max;
  }
  async function pruneExpired(time=Date.now()) {
    await query("DELETE FROM limits WHERE expires<=$1",[time]);
    await query("DELETE FROM sessions WHERE expires<=$1",[time]);
    await query("DELETE FROM invites WHERE expires<=$1",[time]);
  }
  return {query,first,transaction,get,list,put,next,limited,pruneExpired};
}
