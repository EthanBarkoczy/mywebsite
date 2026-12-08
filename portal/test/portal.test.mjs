import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Webhook } from "svix";
import { makePortal } from "../server.mjs";

const secret = "whsec_" + Buffer.alloc(32, 11).toString("base64");
const env = { PORTAL_DEMO:"1", RESEND_API_KEY:"fake-test-key", MAIL_FROM:"studio@example.test", RESEND_WEBHOOK_SECRET:secret };
const password = "Cortelis-sample-2026";
async function listen(e, provider) {
  const server = await makePortal(e,provider);
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const base = "http://127.0.0.1:" + server.address().port;
  return { server, async req(path,{cookie, data, raw, headers} = {}) {
    const response = await fetch(base+path,{
      redirect:"manual", method:data || raw ? "POST" : "GET",
      headers:{...(cookie ? {Cookie:cookie} : {}),...(data ? {"Content-Type":"application/json"} : {}),...headers},
      ...(data || raw ? {body:raw || JSON.stringify(data)} : {})
    });
    const body = response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text();
    return {response,body,cookie:response.headers.get("set-cookie")?.split(";")[0],status:response.status};
  }};
}
const login = (p,email) => p.req("/api/auth/login",{data:{email,password}});
const action = (p,cookie,action,fields={}) => p.req("/api/action",{cookie,data:{action,...fields}});
const data = (p,cookie) => p.req("/api/data",{cookie});
const close = p => new Promise(r=>p.server.close(r));

test("Durable end-to-end workflow and tenant boundaries", async () => {
  const root = mkdtempSync(join(tmpdir(),"cortelis-test-"));
  const calls = [];
  let failNext = true;
  const fake = async (url, config) => {
    calls.push({url,config});
    if (url.includes("/receiving/")) return Response.json({text:"Please quote a new website.",from:"Prospect <prospect@example.test>",subject:"Project inquiry",message_id:"<inbound@example.test>"});
    if (failNext) { failNext=false; return Response.json({}, {status:503}); }
    return Response.json({id:"provider-"+calls.length});
  };
  const settings={...env,PORTAL_DB_PATH:join(root,"db.sqlite")};
  let p;
  try {
    p=await listen(settings,fake);
    assert.equal((await p.req("/api/data")).status,401);
    assert.equal((await p.req("/owner")).response.headers.get("location"),"/login");
    assert.equal((await p.req("/api/auth/login",{data:{email:"owner@example.test",password:"wrong"}})).status,401);
    const owner=await login(p,"owner@example.test");
    assert.equal(owner.body.user.role,"owner");
    assert.match(owner.response.headers.get("set-cookie"),/HttpOnly; SameSite=Lax/);
    const client=await login(p,"juniper@example.test");
    assert.equal(client.body.user.role,"client");
    assert.equal((await p.req("/owner",{cookie:client.cookie})).response.headers.get("location"),"/client");
    const c=(await data(p,client.cookie)).body.clients[0];
    const o=owner.cookie;
    const c2=(await action(p,o,"saveClient",{name:"Second account",email:"second@example.test",website:"example.test",plan:"Site updates",status:"active"})).body.client;
    const invite=await action(p,o,"invite",{clientId:c2.id});
    const inviteCode=new URLSearchParams(new URL(invite.body.url).hash.slice(1)).get("token");
    const activation=await p.req("/api/auth/activate",{data:{token:inviteCode,password}});
    assert.equal(activation.status,200);
    assert.equal((await p.req("/api/auth/activate",{data:{token:inviteCode,password}})).status,410);
    const second=activation.cookie;
    assert.equal((await action(p,client.cookie,"saveTask",{})).status,403);
    assert.equal((await action(p,o,"saveTask",{clientId:c.id,title:"Apply homepage copy",due:"2026-12-14",status:"doing"})).status,200);
    assert.deepEqual((await data(p,client.cookie)).body.tasks,[]);
    const t=(await action(p,client.cookie,"newTicket",{subject:"Homepage edits",body:"Please update our hours."})).body.ticket;
    assert.equal((await action(p,second,"reply",{id:t.id,body:"No cross-tenant replies."})).status,404);
    assert.equal((await action(p,o,"reply",{id:t.id,body:"Estimate privately",internal:true})).status,200);
    assert.equal((await action(p,o,"reply",{id:t.id,body:"Happy to help",internal:false})).status,200);
    assert.equal((await action(p,o,"ticketStatus",{id:t.id,status:"waiting"})).status,200);
    assert.equal((await action(p,client.cookie,"reply",{id:t.id,body:"Thanks",internal:true})).status,200);
    const workspace=(await data(p,client.cookie)).body;
    assert.equal(workspace.tickets.find(x=>x.id===t.id).status,"open");
    assert.deepEqual(workspace.messages.filter(x=>x.ticketId===t.id).map(m=>m.body),["Thanks","Happy to help"]);
    assert.equal((await data(p,second)).body.tickets.length,0);
    const a=(await action(p,client.cookie,"requestAppointment",{title:"Check-in",preferred:"Tuesday, 2 pm Mountain",notes:"Content review"})).body.appointment;
    assert.equal((await action(p,o,"appointmentStatus",{id:a.id,status:"confirmed"})).status,200);
    assert.equal((await data(p,client.cookie)).body.appointments.find(x=>x.id===a.id).status,"confirmed");
    const d=(await action(p,o,"draftInvoice",{clientId:c.id,due:"2026-12-30",lines:[{description:"Support <review>",quantity:2,unitCents:7500}]})).body.document;
    assert.equal(d.totalCents,15000);
    assert.equal((await p.req("/document/"+d.id,{cookie:client.cookie})).status,404);
    assert.equal((await p.req("/document/"+d.id)).response.headers.get("location"),"/login?next=" + encodeURIComponent("/document/"+d.id));
    assert.equal((await action(p,o,"recordPayment",{id:d.id,method:"Bank transfer"})).status,409);
    assert.equal((await action(p,o,"sendDocument",{id:d.id})).status,502);
    assert.equal((await p.req("/document/"+d.id,{cookie:client.cookie})).status,404);
    assert.equal((await action(p,o,"sendDocument",{id:d.id})).status,200);
    assert.equal(calls[0].config.headers["Idempotency-Key"],calls[1].config.headers["Idempotency-Key"]);
    assert.equal(JSON.parse(calls[1].config.body).to[0],c.email);
    assert.equal((await action(p,o,"sendDocument",{id:d.id})).status,409);
    assert.match((await p.req("/document/"+d.id,{cookie:client.cookie})).body,/Support &lt;review&gt;/);
    assert.equal((await p.req("/document/"+d.id,{cookie:second})).status,404);
    const payment=await action(p,o,"recordPayment",{id:d.id,method:"Bank transfer"});
    assert.equal(payment.body.invoice.status,"paid");
    assert.equal(payment.body.receipt.totalCents,15000);
    assert.match((await p.req("/document/"+payment.body.receipt.id,{cookie:client.cookie})).body,/Amount paid/);
    assert.equal((await action(p,o,"sendDocument",{id:payment.body.receipt.id})).status,200);
    assert.equal((await action(p,o,"recordPayment",{id:d.id,method:"Bank transfer"})).status,409);
    const raw=JSON.stringify({type:"email.received",data:{email_id:"mail_123"}});
    const webhook=new Webhook(secret), time=new Date(), id="msg_123";
    const sign={"svix-id":id,"svix-timestamp":String(Math.floor(+time/1000)),"svix-signature":webhook.sign(id,time,raw)};
    assert.equal((await p.req("/api/webhook/resend",{raw,headers:{...sign,"svix-signature":"invalid"}})).status,400);
    assert.equal((await p.req("/api/webhook/resend",{raw,headers:sign})).status,200);
    assert.equal((await p.req("/api/webhook/resend",{raw,headers:sign})).status,200);
    const inbox=(await data(p,o)).body.tickets.filter(x=>x.subject==="Project inquiry");
    assert.equal(inbox.length,1);
    assert.equal(inbox[0].clientId,null);
    await action(p,o,"assignTicket",{id:inbox[0].id,clientId:c.id});
    assert.equal((await data(p,client.cookie)).body.tickets.some(x=>x.id===inbox[0].id),false);
    assert.equal((await action(p,o,"emailReply",{id:inbox[0].id,body:"Thanks for writing."})).status,200);
    assert.equal(JSON.parse(calls.at(-1).config.body).headers["In-Reply-To"],"<inbound@example.test>");
    await close(p);
    p=await listen(settings,fake);
    assert.ok((await data(p,o)).body.documents.some(x=>x.id===payment.body.receipt.id));
    assert.equal((await p.req("/api/action",{cookie:o,headers:{Origin:"https://other.example.test"},data:{action:"bad"}})).status,403);
    assert.equal((await action(p,o,"saveClient",{...c2,status:"paused"})).status,200);
    assert.equal((await data(p,second)).status,401);
    await p.req("/api/auth/logout",{cookie:o,data:{}});
    assert.equal((await data(p,o)).status,401);
  } finally {
    if (p?.server.listening) await close(p);
    rmSync(root,{recursive:true,force:true});
  }
});

test("Production rejects demo, insecure origin, or ephemeral configuration", async () => {
  await assert.rejects(makePortal({NODE_ENV:"production",PORTAL_DEMO:"1"}), /Production requires/);
  await assert.rejects(makePortal({NODE_ENV:"production",PORTAL_ORIGIN:"https://portal.example.test",PORTAL_DB_PATH:":memory:"}), /Production requires/);
});
