// All application records are persisted here. Tenant IDs are stored separately
// from the content so client reads can be scoped in SQL before deserialization.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export function storage(file) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  if (file !== ":memory:") chmodSync(file, 0o600);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('owner','client')), clientId TEXT, password TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_owner ON users(role) WHERE role='owner';
    CREATE UNIQUE INDEX IF NOT EXISTS one_client_login ON users(clientId) WHERE role='client';
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, userId TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (
      token TEXT PRIMARY KEY, clientId TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS records (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, clientId TEXT,
      data TEXT NOT NULL, created TEXT NOT NULL, emailId TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS record_scope ON records(kind,clientId,created);
    CREATE TABLE IF NOT EXISTS counters (kind TEXT PRIMARY KEY, value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
  `);
  const parse = row => row && JSON.parse(row.data);
  function get(kind, id) {
    return parse(db.prepare("SELECT data FROM records WHERE kind=? AND id=?").get(kind, id));
  }
  function list(kind, clientId) {
    const rows = clientId === undefined
      ? db.prepare("SELECT data FROM records WHERE kind=? ORDER BY created DESC, rowid DESC").all(kind)
      : db.prepare("SELECT data FROM records WHERE kind=? AND clientId=? ORDER BY created DESC, rowid DESC").all(kind, clientId);
    return rows.map(parse);
  }
  function put(kind, data, emailId = null) {
    const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...data };
    db.prepare(`INSERT INTO records(id,kind,clientId,data,created,emailId) VALUES (?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET clientId=excluded.clientId,data=excluded.data
      WHERE records.kind=excluded.kind`
    ).run(row.id, kind, kind === "clients" ? row.id : (row.clientId ?? null), JSON.stringify(row), row.createdAt, emailId);
    return row;
  }
  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try { const result = fn(); db.exec("COMMIT"); return result; }
    catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  function next(kind) {
    return db.prepare("INSERT INTO counters VALUES (?,1) ON CONFLICT(kind) DO UPDATE SET value=value+1 RETURNING value").get(kind).value;
  }
  function limited(key, max, duration) {
    const now = Date.now();
    db.prepare("DELETE FROM limits WHERE expires<?").run(now);
    const result = db.prepare(`INSERT INTO limits VALUES (?,1,?) ON CONFLICT(key)
      DO UPDATE SET hits=hits+1 RETURNING hits`).get(key, now + duration);
    return result.hits > max;
  }
  return { db, get, list, put, next, transaction, limited };
}
