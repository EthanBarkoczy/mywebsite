import test from "node:test";
import assert from "node:assert/strict";
import { createHostedPortal } from "../index.mjs";
import { disposablePostgres } from "../test-support/postgres.mjs";

async function start(app) {
  const server=app.listen(0,"127.0.0.1");
  await new Promise((ok,no)=>{server.once("listening",ok);server.once("error",no);});
  return {server,base:"http://127.0.0.1:"+server.address().port};
}
const close=server=>new Promise(resolve=>server.close(resolve));

test("Hosted Express entry uses Postgres and a secure owner login", async () => {
  const db=disposablePostgres();
  const origin="https://portal.example.test";
  const password="sample-hosted-owner-password";
  const settings={PORTAL_ORIGIN:origin,DATABASE_URL:"postgresql://fixture.invalid/sample",OWNER_EMAIL:"owner@example.test",OWNER_PASSWORD:password};
  const first=await start(createHostedPortal(settings,fetch,{pool:db.pool}));
  let next;
  try {
    const homepage=await fetch(first.base+"/login");
    assert.equal(homepage.status,200);
    assert.match(homepage.headers.get("content-type"),/html/);
    assert.match(homepage.headers.get("cache-control"),/no-store/);
    const signIn=await fetch(first.base+"/api/auth/login",{
      method:"POST",headers:{"Content-Type":"application/json",Origin:origin},
      body:JSON.stringify({email:settings.OWNER_EMAIL,password})
    });
    assert.equal(signIn.status,200);
    const fullCookie=signIn.headers.get("set-cookie");
    assert.match(fullCookie,/HttpOnly; SameSite=Lax; Secure/);
    const auth=fullCookie.split(";")[0];
    next=await start(createHostedPortal({...settings,OWNER_PASSWORD:undefined},fetch,{pool:db.pool}));
    const owner=await fetch(next.base+"/owner",{headers:{Cookie:auth}});
    assert.equal(owner.status,200);
    assert.match(await owner.text(),/Workspace|Owner/);
    const denied=await fetch(next.base+"/owner",{redirect:"manual"});
    assert.equal(denied.headers.get("location"),"/login");
  } finally {
    await close(first.server);
    if(next)await close(next.server);
    await db.close();
  }
});
