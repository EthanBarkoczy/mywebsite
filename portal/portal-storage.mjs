// The HTTP layer uses the same asynchronous storage interface in both modes.
// SQLite remains available for the self-contained local demo.
import { AsyncLocalStorage } from "node:async_hooks";
import { storage as sqliteStorage } from "./db.mjs";
import { portalPool, postgresStorage, migratePortal, verifyClientRole } from "./postgres.mjs";

function asynchronousSQLite(file) {
  const {db, ...store} = sqliteStorage(file);
  const context = new AsyncLocalStorage();
  let tail = Promise.resolve();
  function run(fn) {
    if (context.getStore()) return Promise.resolve().then(fn);
    const result = tail.then(fn);
    tail = result.catch(()=>{});
    return result;
  }
  return {
    ...Object.fromEntries(["get","list","put","next","limited"].map(name=>[name,(...args)=>run(()=>store[name](...args))])),
    db: {
      get:(sql,...args)=>run(()=>db.prepare(sql).get(...args)),
      all:(sql,...args)=>run(()=>db.prepare(sql).all(...args)),
      run:(sql,...args)=>run(()=>db.prepare(sql).run(...args))
    },
    async transaction(fn) {
      if (context.getStore()) return fn();
      return run(()=>context.run(true,async ()=>{
        db.exec("BEGIN IMMEDIATE");
        try { const result=await fn(); db.exec("COMMIT"); return result; }
        catch(err) { db.exec("ROLLBACK"); throw err; }
      }));
    },
    close:()=>run(()=>db.close())
  };
}

// Adapt only fixed SQL strings sourced from server.mjs. Customer values
// always stay in the separate parameter array.
function asPostgresSql(sql) {
  let i=0;
  return sql.replace(/\b(clientId|userId|emailId)\b/g,'"$1"').replace(/\?/g,()=>"$"+ ++i);
}
export async function openPortalStorage(env, injectedPool) {
  if (!env.DATABASE_URL && !injectedPool) return asynchronousSQLite(env.PORTAL_DB_PATH || "data/portal.sqlite");
  const pool = injectedPool || portalPool(env.DATABASE_URL);
  try {
    if (env.PORTAL_SURFACE === "client" && (env.NODE_ENV === "production" || env.PORTAL_REQUIRE_CLIENT_DB_ROLE === "1"))
      await verifyClientRole(pool);
    else await migratePortal(pool);
  }
  catch (error) { if (!injectedPool) await pool.end(); throw error; }
  const store = postgresStorage(pool);
  return {
    ...store,
    db: {
      get:(sql,...args)=>store.first(asPostgresSql(sql),args),
      all:async (sql,...args)=>(await store.query(asPostgresSql(sql),args)).rows,
      run:(sql,...args)=>store.query(asPostgresSql(sql),args)
    },
    close:()=>injectedPool ? Promise.resolve() : pool.end()
  };
}
