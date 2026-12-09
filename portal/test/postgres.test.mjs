import test from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { migratePortal, postgresStorage } from "../postgres.mjs";

// Run the same SQL on an isolated Postgres engine without a cloud account.
// PGlite is single-connection; deployment and multi-instance tests come later.
test("Postgres migration, scoped records, counters, expiry, and rollback", async () => {
  const engine = new PGlite();
  let inUse = false;
  const query = (sql, args) => sql.startsWith("-- This is the first Postgres schema")
    ? engine.exec(sql) : engine.query(sql,args);
  const pool = { query, async connect() {
    assert.equal(inUse,false);
    inUse=true;
    return { query, release() { inUse=false; } };
  }};
  try {
    await migratePortal(pool);
    await migratePortal(pool);
    const db=postgresStorage(pool);
    const schema=await db.first("SELECT version FROM portal_schema");
    assert.equal(schema.version,1);

    const first=await db.put("clients",{name:"Sample Oak"});
    const second=await db.put("clients",{name:"Sample Pine"});
    const task=await db.put("tasks",{clientId:first.id,title:"Check new contact form"});
    assert.equal((await db.get("tasks",task.id)).title,"Check new contact form");
    assert.equal(await db.get("clients",task.id),undefined);
    assert.deepEqual(await db.list("tasks",second.id),[]);
    assert.deepEqual((await db.list("tasks",first.id)).map(x=>x.id),[task.id]);
    assert.equal((await db.put("tasks",{...task,status:"done"})).status,"done");
    await assert.rejects(db.put("tickets",{...task}),/Cross-table record ID/);

    const numbered=await db.transaction(async ()=>{
      const number=await db.next("invoice");
      return db.put("documents",{clientId:first.id,kind:"invoice",number});
    });
    assert.equal(numbered.number,1);
    await assert.rejects(db.transaction(async ()=>{
      assert.equal(await db.next("invoice"),2);
      await db.put("documents",{clientId:first.id,number:2});
      throw new Error("Cancel the transaction");
    }),/Cancel the transaction/);
    assert.equal((await db.list("documents",first.id)).length,1);
    assert.equal(await db.next("invoice"),2);

    const ticket=await db.put("tickets",{clientId:first.id,subject:"Email sample"},"provider-id");
    await db.put("tickets",{...ticket,status:"waiting"});
    assert.equal((await db.first('SELECT "emailId" FROM records WHERE id=$1',[ticket.id])).emailId,"provider-id");
    await assert.rejects(db.put("tickets",{subject:"Duplicate"},"provider-id"),err=>err.code==="23505");

    assert.equal(await db.limited("sample",1,60000),false);
    assert.equal(await db.limited("sample",1,60000),true);
    await db.query("UPDATE limits SET expires=0 WHERE key=$1",["sample"]);
    assert.equal(await db.limited("sample",1,60000),false);
    await db.pruneExpired(Date.now()+61000);
    assert.equal(await db.first("SELECT key FROM limits"),undefined);

    await db.query("INSERT INTO users(id,email,name,role,password) VALUES ($1,$2,$3,'owner',$4)",["owner","owner@example.test","Owner","fixture"]);
    await assert.rejects(db.query("INSERT INTO users(id,email,name,role,password) VALUES ($1,$2,$3,'owner',$4)",["other","other@example.test","Other","fixture"]),err=>err.code==="23505");
    await db.query("INSERT INTO portal_schema VALUES (100)");
    await assert.rejects(migratePortal(pool),/newer/);
  } finally { await engine.close(); }
});
