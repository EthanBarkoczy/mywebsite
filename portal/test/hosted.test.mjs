import test from "node:test";
import assert from "node:assert/strict";
import { createHostedPortal } from "../index.mjs";
import { makePortalHandler } from "../server.mjs";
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

test("A hosted sample owner cannot be used to enable real mail", async () => {
  const shared={NODE_ENV:"production",PORTAL_ORIGIN:"https://portal.example.test",DATABASE_URL:"postgresql://fixture.invalid/sample"};
  const sample={...shared,OWNER_EMAIL:"owner@example.test",OWNER_PASSWORD:"Cortelis-sample-2026"};
  const db=disposablePostgres();
  try {
    await assert.rejects(makePortalHandler({...sample,MAIL_TRANSPORT:"gmail"},fetch,{pool:db.pool}),/Real mail cannot/);
    await makePortalHandler(sample,fetch,{pool:db.pool});
    await assert.rejects(makePortalHandler({...shared,OWNER_EMAIL:"owner@cortelis.example.biz",
      OWNER_PASSWORD:"unique-fixture-not-the-sample",RESEND_WEBHOOK_SECRET:"fixture"},fetch,{pool:db.pool}),/Real mail cannot/);
  } finally {
    await db.close();
  }
});

test("A fresh hosted database can enable mail with its own private owner", async () => {
  const db=disposablePostgres();
  try {
    await makePortalHandler({NODE_ENV:"production",PORTAL_ORIGIN:"https://portal.example.test",
      DATABASE_URL:"postgresql://fixture.invalid/fresh",OWNER_EMAIL:"owner@cortelis.example.biz",
      OWNER_PASSWORD:"unique-fixture-not-the-sample",RESEND_WEBHOOK_SECRET:"fixture"},fetch,{pool:db.pool});
  } finally {
    await db.close();
  }
});

test("The Gmail consent endpoint is owner-only, same-origin, and never returns a provider token", async () => {
  const db=disposablePostgres();
  const origin="https://portal.example.test";
  const email="owner@cortelis.example.biz";
  const password="fixture-private-owner-password";
  const settings={PORTAL_ORIGIN:origin,DATABASE_URL:"postgresql://fixture.invalid/fresh",
    OWNER_EMAIL:email,OWNER_PASSWORD:password,MAIL_TRANSPORT:"gmail-connect",
    GMAIL_FROM:"studio-example@gmail.com",GMAIL_CONNECTOR:"google/cortelis-workspace"};
  let calls=0;
  const confirmNoMail=async (url,request)=>{
    assert.equal(request.body,"{}");
    return Response.json({error:{status:"INVALID_ARGUMENT"}},{status:400});
  };
  const app=await start(createHostedPortal(settings,confirmNoMail,{pool:db.pool,connect:{
    async getTokenResponse(){++calls;return {token:"must-not-leave-server"};},
  }}));
  const post=(path,body,cookie,from=origin)=>fetch(app.base+path,{method:"POST",
    headers:{"Content-Type":"application/json",Origin:from,...(cookie?{Cookie:cookie}:{})},body:JSON.stringify(body)});
  try {
    const route="/api/email/gmail-connect";
    assert.equal((await post(route,{})).status,401);
    const signin=await post("/api/auth/login",{email,password});
    assert.equal(signin.status,200);
    const session=signin.headers.get("set-cookie").split(";")[0];
    assert.equal((await post(route,{},session,"https://untrusted.invalid")).status,403);
    assert.equal(calls,0);
    const result=await post(route,{scope:"forged",subject:"forged"},session);
    assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{connected:true});
    assert.equal(calls,1);
  } finally {
    await close(app.server);
    await db.close();
  }
});
