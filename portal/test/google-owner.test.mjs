import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makePortal } from "../server.mjs";
import { disposablePostgres } from "../test-support/postgres.mjs";

const email = "flourish-test@gmail.com";
const oldEmail = "old-owner@example.biz";
const password = "unique-fixture-owner-password";
const origin = "https://workspace.example.biz";
const credentials = { GOOGLE_LOGIN_CLIENT_ID:"fixture-client", GOOGLE_LOGIN_CLIENT_SECRET:"fixture-secret" };
async function launch(env, provider, options) {
  const s = await makePortal(env,provider,options);
  await new Promise(r=>s.listen(0,"127.0.0.1",r));
  const base = "http://127.0.0.1:"+s.address().port;
  return { async get(path,cookie) { return fetch(base+path,{redirect:"manual",headers:cookie?{Cookie:cookie}:{}}); },
    async login(address) { return fetch(base+"/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json",Origin:origin},
      body:JSON.stringify({email:address,password})}); },
    close:()=>new Promise(r=>s.close(r)) };
}
const pair = response => response.headers.getSetCookie()[0].split(";")[0];

for (const backend of ["SQLite","Postgres"]) test(backend+" owner migration and verified Google sign-in",async()=>{
  const root=mkdtempSync(join(tmpdir(),"flourish-auth-"));
  const pg=backend==="Postgres"?disposablePostgres():null;
  const options=pg?{pool:pg.pool}:undefined;
  const env={NODE_ENV:"production",PORTAL_DB_PATH:join(root,"db.sqlite"),PORTAL_ORIGIN:origin};
  let old,next;
  let identity={email,email_verified:true,sub:"fixture-google-id"};
  let calls=0;
  const provider=async(url,req)=>{
    ++calls;
    if(url==="https://oauth2.googleapis.com/token"){
      assert.equal(req.body.get("grant_type"),"authorization_code");
      assert.equal(req.body.get("redirect_uri"),origin+"/api/auth/google/callback");
      assert.equal(req.body.get("client_secret"),credentials.GOOGLE_LOGIN_CLIENT_SECRET);
      assert.match(req.body.get("code_verifier"),/^[\w-]{43}$/);
      return Response.json({access_token:"fixture-access",token_type:"Bearer"});
    }
    assert.equal(url,"https://openidconnect.googleapis.com/v1/userinfo");
    assert.equal(req.headers.Authorization,"Bearer fixture-access");
    return Response.json(identity);
  };
  try {
    old=await launch({...env,OWNER_EMAIL:oldEmail,OWNER_PASSWORD:password},provider,options);
    const initial=await old.login(oldEmail);
    assert.equal(initial.status,200);
    const initialCookie=pair(initial), initialId=(await initial.json()).user.id;
    assert.doesNotMatch(await (await old.get("/login")).text(),/href="\/api\/auth\/google\/start"/);
    assert.equal((await old.get("/api/auth/google/start")).status,404);
    await old.close();old=null;
    next=await launch({...env,OWNER_EMAIL:email,OWNER_LOGIN_EMAIL:email,...credentials},provider,options);
    assert.equal((await next.login(oldEmail)).status,401);
    const migrated=await next.login(email);
    assert.equal(migrated.status,200);
    assert.equal((await migrated.json()).user.id,initialId);
    assert.equal((await (await next.get("/api/me",initialCookie)).json()).user.email,email);
    assert.match(await (await next.get("/login")).text(),/Sign in with Google/);
    assert.doesNotMatch(await (await next.get("/activate")).text(),/href="\/api\/auth\/google\/start"/);
    async function attempt(){
      const start=await next.get("/api/auth/google/start");
      assert.equal(start.status,303);assert.match(start.headers.get("set-cookie"),/HttpOnly; SameSite=Lax; Secure/);
      const u=new URL(start.headers.get("location"));
      assert.equal(u.origin,"https://accounts.google.com");
      assert.equal(u.searchParams.get("scope"),"openid email");
      assert.equal(u.searchParams.get("code_challenge_method"),"S256");
      return {path:"/api/auth/google/callback?code=fixture-code&state="+u.searchParams.get("state"),cookie:pair(start)};
    }
    let a=await attempt();
    assert.equal((await next.get(a.path)).headers.get("location"),"/login?google=failed");
    assert.equal((await next.get(a.path+"&error=access_denied",a.cookie)).headers.get("location"),"/login?google=failed");
    assert.equal(calls,0);
    identity={...identity,email:"unrelated@gmail.com"};
    assert.equal((await next.get(a.path,a.cookie)).headers.get("location"),"/login?google=failed");
    identity={email,email_verified:false,sub:"fixture-google-id"};
    a=await attempt();
    assert.equal((await next.get(a.path,a.cookie)).headers.get("location"),"/login?google=failed");
    identity.email_verified=true;
    a=await attempt();
    const result=await next.get(a.path,a.cookie);
    assert.equal(result.headers.get("location"),"/owner");
    const cookies=result.headers.getSetCookie();
    assert.equal(cookies.length,2);assert.match(cookies[0],/Max-Age=0/);
    const user=await (await next.get("/api/me",cookies[1].split(";")[0])).json();
    assert.equal(user.user.id,initialId);assert.equal(user.user.role,"owner");
  } finally {if(old)await old.close();if(next)await next.close();if(pg)await pg.close();rmSync(root,{recursive:true,force:true});}
});
test("Google owner routes are not available in the client portal",async()=>{
  const client=await launch({PORTAL_SURFACE:"client",PORTAL_DB_PATH:":memory:"},fetch);
  try {
    assert.equal((await client.get("/api/auth/google/start")).status,404);
    assert.equal((await client.get("/api/auth/google/callback")).status,404);
    assert.doesNotMatch(await (await client.get("/login")).text(),/href="\/api\/auth\/google\/start"/);
  } finally {await client.close();}
});
