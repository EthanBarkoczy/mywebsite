import {DatabaseSync} from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Webhook } from "svix";
import { disposablePostgres } from "../test-support/postgres.mjs";
import { makePortal } from "../server.mjs";

const secret = "whsec_" + Buffer.alloc(32, 11).toString("base64");
const env = { PORTAL_DEMO:"1", RESEND_API_KEY:"fake-test-key", MAIL_FROM:"studio@example.test", RESEND_WEBHOOK_SECRET:secret };
const password = "Cortelis-sample-2026";
async function listen(e, provider, options) {
  const server = await makePortal(e,provider,options);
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

for (const backend of ["SQLite","Postgres"]) test(backend + " end-to-end workflow and tenant boundaries", async () => {
  const pg = backend==="Postgres" ? disposablePostgres() : null;
  const options = pg ? {pool:pg.pool} : undefined;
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
    p=await listen(settings,fake,options);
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
    const c2=(await action(p,o,"saveClient",{name:"Second account",email:"second@example.test",website:"example.test",plan:"Site updates",status:"active",template:"both",createInvite:true})).body;
    assert.equal(c2.added,14);
    const c2Id=c2.client.id;
    const checklist=(await data(p,o)).body.tasks.filter(task=>task.clientId===c2Id);
    assert.equal(checklist.length,14);
    assert.equal((await action(p,o,"applyChecklist",{clientId:c2Id,template:"both"})).body.added,0);
    const completed=(await action(p,o,"taskStatus",{id:checklist[0].id,status:"done"})).body.task;
    assert.equal(completed.status,"done");
    assert.match(completed.completedOn,/^\d{4}-\d{2}-\d{2}$/);
    assert.equal((await action(p,o,"taskStatus",{id:checklist[0].id,status:"done"})).body.task.completedOn,completed.completedOn);
    const reopened=(await action(p,o,"taskStatus",{id:checklist[0].id,status:"todo"})).body.task;
    assert.equal(reopened.status,"todo");
    assert.equal(reopened.completedOn,null);
    const customized=(await action(p,o,"saveTask",{id:checklist[0].id,clientId:c2Id,title:"Custom check",due:"",status:"todo"})).body.task;
    assert.equal(customized.title,"Custom check");
    assert.equal((await action(p,o,"deleteTask",{id:checklist[1].id})).status,200);
    assert.equal((await data(p,o)).body.tasks.filter(task=>task.clientId===c2Id).length,13);
    // The preview is server-defined and private. Its keys are checked again
    // inside the write transaction, so stale screens do not add unseen tasks.
    const optionsBefore=(await data(p,o)).body.checklistOptions;
    assert.equal((await data(p,client.cookie)).body.checklistOptions,undefined);
    const handoff=optionsBefore.find(option=>option.key==="handoff");
    const keys=handoff.items.map(item=>item.templateKey);
    assert.equal(keys.length,6);
    assert.ok(keys.every(key=>key.startsWith("handoff:")));
    const stale=await action(p,o,"applyChecklist",{clientId:c2Id,template:"handoff",expectedTemplateKeys:keys.slice(1)});
    assert.equal(stale.status,409);
    assert.equal((await data(p,o)).body.tasks.filter(task=>task.clientId===c2Id).length,13);
    assert.equal((await action(p,client.cookie,"applyChecklist",{clientId:c2Id,template:"handoff",expectedTemplateKeys:keys})).status,403);
    assert.equal((await action(p,o,"applyChecklist",{clientId:c2Id,template:"handoff",expectedTemplateKeys:keys})).body.added,6);
    assert.equal((await action(p,o,"applyChecklist",{clientId:c2Id,template:"handoff",expectedTemplateKeys:keys})).status,409);
    assert.equal((await action(p,o,"applyChecklist",{clientId:c2Id,template:"handoff",expectedTemplateKeys:[]})).body.added,0);
    assert.equal((await data(p,o)).body.tasks.filter(task=>task.clientId===c2Id && task.checklist==="handoff").length,6);
    assert.equal((await data(p,o)).body.tasks.filter(task=>task.clientId===c.id && task.checklist==="handoff").length,0);
    const care=optionsBefore.find(option=>option.key==="care");
    assert.match(care.month,/^\d{4}-\d{2}$/);
    assert.ok(care.items.every(item=>item.templateKey.startsWith("care:"+care.month+":")));
    // New-client transaction rolls back a stale reviewed checklist rather than
    // saving the client or an invite alone.
    const staleNew=await action(p,o,"saveClient",{name:"Stale sample",email:"stale@example.test",status:"active",template:"handoff",expectedTemplateKeys:[]});
    assert.equal(staleNew.status,409);
    assert.equal((await data(p,o)).body.clients.some(client=>client.email==="stale@example.test"),false);

    assert.equal((await action(p,o,"saveClient",{name:"Paused invite",email:"paused@example.test",status:"paused",template:"care",createInvite:true})).status,409);
    assert.equal((await data(p,o)).body.clients.some(client=>client.email==="paused@example.test"),false);
    const inviteCode=new URLSearchParams(new URL(c2.url).hash.slice(1)).get("token");
    const activation=await p.req("/api/auth/activate",{data:{token:inviteCode,password}});
    assert.equal(activation.status,200);
    assert.equal((await p.req("/api/auth/activate",{data:{token:inviteCode,password}})).status,410);
    const second=activation.cookie;
    assert.equal((await action(p,client.cookie,"saveTask",{})).status,403);
    assert.equal((await action(p,o,"saveTask",{clientId:c.id,title:"Apply homepage copy",due:"2026-12-14",status:"doing"})).status,200);
    assert.deepEqual((await data(p,client.cookie)).body.tasks,[]);
    const ordinarySupport={subject:"Homepage edits",body:"Please update our hours.",category:"content",
      page:"https://example.test/",requestedBy:"2027-02-01",requestReference:"sample-support-ref"};
    const t=(await action(p,client.cookie,"newTicket",ordinarySupport)).body.ticket;
    const repeated=await action(p,client.cookie,"newTicket",ordinarySupport);
    assert.equal(repeated.body.ticket.id,t.id);
    assert.equal(repeated.body.created,false);
    assert.equal((await action(p,client.cookie,"newTicket",{...ordinarySupport,body:"Different details"})).status,409);
    assert.equal((await data(p,client.cookie)).body.tickets.filter(ticket=>ticket.requestReference==="sample-support-ref").length,1);
    assert.equal((await data(p,second)).body.tickets.some(ticket=>ticket.id===t.id),false);
    assert.equal((await action(p,client.cookie,"taskFromTicket",{id:t.id,title:"Not allowed"})).status,403);
    const fromTicket=await action(p,o,"taskFromTicket",{id:t.id,title:"Update posted hours",due:"2026-12-10",clientId:c2Id});
    assert.equal(fromTicket.body.created,true);
    const linked=fromTicket.body.task;
    assert.equal(linked.clientId,c.id);
    assert.equal(linked.sourceTicketId,t.id);
    assert.equal(linked.body,undefined);
    assert.equal((await action(p,o,"taskFromTicket",{id:t.id,title:"Different duplicate"})).body.task.id,linked.id);
    assert.equal((await action(p,o,"saveTask",{id:linked.id,clientId:c2Id,title:"Wrong client",status:"todo"})).status,409);
    assert.equal((await action(p,o,"taskStatus",{id:linked.id,status:"done"})).body.task.status,"done");
    const clientAfterWork=(await data(p,client.cookie)).body;
    assert.deepEqual(clientAfterWork.tasks,[]);
    assert.equal(clientAfterWork.tickets.find(ticket=>ticket.id===t.id).status,"open");
    assert.equal(clientAfterWork.messages.some(m=>m.ticketId===t.id),false);
    assert.equal((await action(p,second,"reply",{id:t.id,body:"No cross-tenant replies."})).status,404);
    assert.equal((await action(p,o,"reply",{id:t.id,body:"Estimate privately",internal:true})).status,200);
    assert.equal((await action(p,o,"reply",{id:t.id,body:"Happy to help",internal:false})).status,200);
    assert.equal((await action(p,o,"ticketStatus",{id:t.id,status:"waiting"})).status,200);
    assert.equal((await action(p,client.cookie,"reply",{id:t.id,body:"Thanks",internal:true})).status,200);
    const workspace=(await data(p,client.cookie)).body;
    assert.equal(workspace.tickets.find(x=>x.id===t.id).status,"open");
    assert.deepEqual(workspace.messages.filter(x=>x.ticketId===t.id).map(m=>m.body),["Thanks","Happy to help"]);
    assert.equal((await data(p,second)).body.tickets.length,0);
    const appointmentRequest={title:"Check-in",preferred:"Tuesday, 2 pm Mountain",notes:"Content review",appointmentReference:"sample-meeting-ref"};
    const a=(await action(p,client.cookie,"requestAppointment",appointmentRequest)).body.appointment;
    const retryAppointment=await action(p,client.cookie,"requestAppointment",appointmentRequest);
    assert.equal(retryAppointment.body.appointment.id,a.id);
    assert.equal(retryAppointment.body.created,false);
    assert.equal((await action(p,client.cookie,"requestAppointment",{...appointmentRequest,notes:"Other details"})).status,409);
    assert.equal((await data(p,client.cookie)).body.appointments.filter(meeting=>meeting.appointmentReference==="sample-meeting-ref").length,1);
    assert.equal((await data(p,second)).body.appointments.some(meeting=>meeting.id===a.id),false);
    assert.equal((await action(p,o,"appointmentStatus",{id:a.id,status:"confirmed"})).status,400);
    const confirmMeeting={id:a.id,status:"confirmed",meetingDate:"2099-12-18",meetingTime:"15:15",meetingDetails:"Flourish will call the number we agreed on."};
    assert.equal((await action(p,o,"appointmentStatus",{...confirmMeeting,meetingTime:"27:10"})).status,400);
    assert.equal((await action(p,o,"appointmentStatus",{...confirmMeeting,meetingDate:"2020-12-18"})).status,400);
    assert.equal((await action(p,o,"appointmentStatus",{...confirmMeeting,meetingDetails:""})).status,400);
    assert.equal((await action(p,client.cookie,"appointmentStatus",confirmMeeting)).status,403);
    assert.equal((await action(p,o,"appointmentStatus",confirmMeeting)).status,200);
    assert.equal((await action(p,o,"appointmentStatus",{...confirmMeeting,meetingTime:"16:15"})).status,409);
    const confirmed=(await data(p,client.cookie)).body.appointments.find(x=>x.id===a.id);
    assert.equal(confirmed.status,"confirmed");
    assert.equal(confirmed.preferred,"Tuesday, 2 pm Mountain");
    assert.equal(confirmed.meetingDate,confirmMeeting.meetingDate);
    assert.equal(confirmed.meetingTime,confirmMeeting.meetingTime);
    assert.equal(confirmed.meetingDetails,confirmMeeting.meetingDetails);
    const reschedule={id:a.id,previousDate:confirmMeeting.meetingDate,previousTime:confirmMeeting.meetingTime,
      meetingDate:"2099-12-19",meetingTime:"16:15",meetingDetails:"Use the new meeting instructions."};
    const mailCallsBefore=calls.length;
    assert.equal((await action(p,client.cookie,"rescheduleAppointment",reschedule)).status,403);
    assert.equal((await action(p,o,"rescheduleAppointment",{...reschedule,meetingDetails:""})).status,400);
    assert.equal((await action(p,o,"rescheduleAppointment",{...reschedule,meetingDate:"2020-12-18"})).status,400);
    assert.equal((await action(p,o,"rescheduleAppointment",{...reschedule,meetingDate:confirmMeeting.meetingDate,meetingTime:confirmMeeting.meetingTime})).status,400);
    assert.equal((await data(p,client.cookie)).body.appointments.find(x=>x.id===a.id).meetingTime,confirmMeeting.meetingTime);
    const competing=await Promise.all([
      action(p,o,"rescheduleAppointment",reschedule),
      action(p,o,"rescheduleAppointment",{...reschedule,meetingTime:"16:45",meetingDetails:"Alternate instructions."}),
    ]);
    assert.deepEqual(competing.map(result=>result.status).sort(),[200,409]);
    const revised=(await data(p,client.cookie)).body.appointments.find(x=>x.id===a.id);
    const saved=competing.find(result=>result.status===200).body.appointment;
    assert.equal(revised.status,"confirmed");
    assert.equal(revised.meetingDate,reschedule.meetingDate);
    assert.equal(revised.meetingTime,saved.meetingTime);
    assert.equal(revised.meetingDetails,saved.meetingDetails);
    assert.ok(revised.rescheduledAt);
    assert.equal(calls.length,mailCallsBefore);
    assert.ok(!(await data(p,second)).body.appointments.some(x=>x.id===a.id));
    assert.equal((await action(p,o,"appointmentStatus",{id:a.id,status:"canceled"})).status,200);
    assert.equal((await action(p,o,"appointmentStatus",confirmMeeting)).status,409);
    assert.equal((await action(p,o,"rescheduleAppointment",reschedule)).status,409);
    assert.equal((await data(p,client.cookie)).body.appointments.find(x=>x.id===a.id).status,"canceled");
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
    const receiptId=payment.body.receipt.id;
    assert.equal(payment.body.receipt.status,"draft");
    assert.equal((await p.req("/document/"+receiptId,{cookie:client.cookie})).status,404);
    assert.equal((await data(p,client.cookie)).body.documents.some(d=>d.id===receiptId),false);
    const receipt=(await action(p,o,"saveReceipt",{id:receiptId,paidOn:"2026-01-01",method:"Check",notes:"Thank you <client>",reference:"Order 47",totalCents:1})).body.document;
    assert.equal(receipt.totalCents,15000);
    assert.equal(receipt.method,"Check");
    assert.equal((await action(p,o,"publishReceipt",{id:receiptId})).status,200);
    const printed=(await p.req("/document/"+receiptId,{cookie:client.cookie})).body;
    assert.match(printed,/Amount paid/);
    assert.match(printed,/Order 47/);
    assert.match(printed,/Thank you &lt;client&gt;/);
    assert.equal((await action(p,o,"saveReceipt",{id:receiptId,paidOn:"2026-01-01",method:"Cash"})).status,409);
    assert.equal((await action(p,o,"sendDocument",{id:receiptId})).status,200);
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
    assert.equal((await action(p,o,"taskFromTicket",{id:inbox[0].id,title:"Review quote request"})).status,409);
    await action(p,o,"assignTicket",{id:inbox[0].id,clientId:c.id});
    const emailTask=(await action(p,o,"taskFromTicket",{id:inbox[0].id,title:"Review quote request"})).body.task;
    assert.equal(emailTask.clientId,c.id);
    assert.equal((await action(p,o,"assignTicket",{id:inbox[0].id,clientId:c2Id})).status,409);
    assert.equal((await action(p,o,"deleteTask",{id:emailTask.id})).status,200);
    assert.equal((await data(p,client.cookie)).body.tickets.some(x=>x.id===inbox[0].id),false);
    assert.equal((await action(p,o,"emailReply",{id:inbox[0].id,body:"Thanks for writing."})).status,200);
    assert.equal(JSON.parse(calls.at(-1).config.body).headers["In-Reply-To"],"<inbound@example.test>");
    await close(p);
    p=await listen(settings,fake,options);
    assert.ok((await data(p,o)).body.documents.some(x=>x.id===payment.body.receipt.id));
    assert.equal((await p.req("/api/action",{cookie:o,headers:{Origin:"https://other.example.test"},data:{action:"bad"}})).status,403);
    assert.equal((await action(p,o,"saveClient",{...c2.client,status:"paused"})).status,200);
    assert.equal((await data(p,second)).status,401);
    await p.req("/api/auth/logout",{cookie:o,data:{}});
    assert.equal((await data(p,o)).status,401);
  } finally {
    if (p?.server.listening) await close(p);
    await pg?.close();
    rmSync(root,{recursive:true,force:true});
  }
});

test("Production rejects demo, insecure origin, or ephemeral configuration", async () => {
  await assert.rejects(makePortal({NODE_ENV:"production",PORTAL_DEMO:"1"}), /Production requires/);
  await assert.rejects(makePortal({NODE_ENV:"production",PORTAL_ORIGIN:"https://portal.example.test",PORTAL_DB_PATH:":memory:"}), /Production requires/);
});

test("Uncertain Gmail acceptance pauses a document across restart until the owner reconciles it", async () => {
  const root=mkdtempSync(join(tmpdir(),"cortelis-gmail-hold-"));
  const vars={PORTAL_DEMO:"1",PORTAL_DB_PATH:join(root,"db.sqlite"),MAIL_TRANSPORT:"gmail",
    GMAIL_FROM:"studio@example.test",GMAIL_CLIENT_ID:"test-id",GMAIL_CLIENT_SECRET:"test-secret",GMAIL_REFRESH_TOKEN:"test-refresh"};
  let sends=0;
  const fake=async(url)=>{
    if (url.includes("oauth2.googleapis.com")) return Response.json({access_token:"fake",token_type:"Bearer",expires_in:3600,scope:"https://www.googleapis.com/auth/gmail.send"});
    if (!url.endsWith("/messages/send")) throw new Error("Unexpected provider call.");
    sends++;
    return sends===1 ? Response.json({}, {status:503}) : Response.json({id:"gmail-accepted"});
  };
  let p;
  try {
    p=await listen(vars,fake);
    const owner=await login(p,"owner@example.test");
    const client=await login(p,"juniper@example.test");
    const c=(await data(p,client.cookie)).body.clients[0];
    const draft=(await action(p,owner.cookie,"draftInvoice",{clientId:c.id,lines:[{description:"Test service",quantity:1,unitCents:1000}]})).body.document;
    assert.equal((await action(p,owner.cookie,"sendDocument",{id:draft.id})).status,502);
    assert.equal((await data(p,owner.cookie)).body.documents.find(d=>d.id===draft.id).deliveryHold,true);
    assert.equal((await p.req("/document/"+draft.id,{cookie:client.cookie})).status,404);
    await close(p);
    p=await listen(vars,fake);
    assert.equal((await action(p,owner.cookie,"sendDocument",{id:draft.id})).status,409);
    assert.equal(sends,1);
    assert.equal((await action(p,owner.cookie,"resolveDocumentDelivery",{id:draft.id,outcome:"notSent"})).status,200);
    assert.equal((await action(p,owner.cookie,"sendDocument",{id:draft.id})).status,200);
    assert.equal(sends,2);
    assert.equal((await p.req("/document/"+draft.id,{cookie:client.cookie})).status,200);
  } finally {
    if (p?.server.listening) await close(p);
    rmSync(root,{recursive:true,force:true});
  }
});

test("Two Postgres-backed portal instances cannot duplicate a send or receipt", async () => {
  const db=disposablePostgres();
  let first,second,sends=0, release, providerReached;
  const waiting=new Promise(resolve=>{providerReached=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const provider=async () => { sends++;providerReached();await gate;return Response.json({id:"one-acceptance"}); };
  try {
    first=await listen(env,provider,{pool:db.pool});
    second=await listen(env,provider,{pool:db.pool});
    const o=(await login(first,"owner@example.test")).cookie;
    const client=(await data(first,o)).body.clients.find(c=>c.email==="juniper@example.test");
    const d=(await action(first,o,"draftInvoice",{clientId:client.id,lines:[{description:"Fixture",quantity:1,unitCents:1000}]})).body.document;
    const pending=action(first,o,"sendDocument",{id:d.id});
    await waiting;
    try {
      assert.equal((await action(second,o,"sendDocument",{id:d.id})).status,409);
      assert.equal((await action(second,o,"resolveDocumentDelivery",{id:d.id,outcome:"notSent"})).status,409);
    } finally {release();}
    assert.equal((await pending).status,200);
    assert.equal(sends,1);

    const receipts=await Promise.all([first,second].map(p=>action(p,o,"recordPayment",{id:d.id,method:"Check"})));
    assert.deepEqual(receipts.map(r=>r.status).sort(),[200,409]);
    assert.equal((await data(first,o)).body.documents.filter(x=>x.invoiceId===d.id).length,1);
  } finally {
    release();
    if(first)await close(first);
    if(second)await close(second);
    await db.close();
  }
});

for (const backend of ["SQLite","Postgres"]) test(backend + " written fee sign-off is independent of preview approval", async () => {
  const pg = backend==="Postgres" ? disposablePostgres() : null;
  const root = mkdtempSync(join(tmpdir(),"flourish-extra-test-"));
  const providerCalls = [];
  const p = await listen({...env,PORTAL_DB_PATH:join(root,"db.sqlite")},async (...call)=>{
    providerCalls.push(call); return Response.json({id:"unexpected-provider-call"});
  },pg ? {pool:pg.pool} : undefined);
  try {
    const o = (await login(p,"owner@example.test")).cookie;
    const c = (await login(p,"juniper@example.test")).cookie;
    const account = (await data(p,c)).body.clients[0];
    const t = (await action(p,c,"newTicket",{subject:"Add a seasonal page",body:"Can we add a second service page?"})).body.ticket;
    const term = {id:t.id,description:"Add a second service page",feeCents:12500};
    const due = new Date(Date.now()+2*86400000).toISOString().slice(0,10);
    const approvedOn = new Date(Date.now()-86400000).toISOString().slice(0,10);
    const reference = "Sample: written approval ref 27";
    assert.equal((await action(p,c,"quoteExtraWork",term)).status,403);
    assert.equal((await action(p,o,"quoteExtraWork",{...term,feeCents:0})).status,400);
    const original = (await action(p,o,"quoteExtraWork",{...term,clientId:"ignored"})).body.quote;
    assert.equal(original.clientId,account.id);
    const quote = (await action(p,o,"quoteExtraWork",{...term,version:original.version,feeCents:15000})).body.quote;
    assert.notEqual(quote.version,original.version);
    assert.equal((await action(p,o,"recordExtraApproval",{id:t.id,version:original.version,approvedOn,reference})).status,409);
    const preview = (await action(p,o,"sendReview",{id:t.id,url:"https://preview.example.test/",summary:"Look at the design."})).body.ticket.review;
    assert.equal((await action(p,c,"decideReview",{id:t.id,reviewId:preview.id,reviewDecision:"approved"})).status,200);
    const bill = {id:t.id,version:quote.version,due};
    assert.equal((await action(p,o,"draftExtraInvoice",bill)).status,409);
    const approval = {id:t.id,version:quote.version,approvedOn,reference};
    assert.equal((await action(p,c,"recordExtraApproval",approval)).status,403);
    assert.equal((await action(p,o,"recordExtraApproval",{...approval,approvedOn:due})).status,400);
    assert.equal((await action(p,o,"recordExtraApproval",approval)).status,200);
    assert.equal((await action(p,o,"recordExtraApproval",approval)).status,200);
    assert.equal((await action(p,o,"quoteExtraWork",{...term,version:quote.version})).status,409);
    const firstDraft = await action(p,o,"draftExtraInvoice",bill);
    assert.equal(firstDraft.status,200);
    const doc = firstDraft.body.document;
    assert.equal(doc.clientId,account.id);
    assert.equal(doc.totalCents,15000);
    assert.equal(doc.status,"draft");
    assert.equal((await action(p,o,"draftExtraInvoice",bill)).body.document.id,doc.id);
    assert.equal((await action(p,o,"draftInvoice",{id:doc.id,clientId:account.id,due,lines:[{description:"Other work",quantity:1,unitCents:15000}]})).status,409);
    assert.equal((await action(p,o,"draftInvoice",{id:doc.id,clientId:account.id,due,lines:[{description:quote.description,quantity:1,unitCents:10000}]})).status,409);
    assert.equal((await action(p,o,"draftInvoice",{id:doc.id,clientId:account.id,due,lines:doc.lines})).status,200);
    assert.equal((await p.req("/document/"+doc.id,{cookie:c})).status,404);
    assert.equal((await action(p,o,"publishInvoice",{id:doc.id})).status,200);
    const customer = (await data(p,c)).body;
    assert.equal(customer.extraWork,undefined);
    assert.equal(customer.documents.find(d=>d.id===doc.id).extraWorkId,undefined);
    assert.doesNotMatch(JSON.stringify(customer),/written approval ref 27/);
    assert.doesNotMatch((await p.req("/document/"+doc.id,{cookie:c})).body,/written approval ref 27/);
    const other = await action(p,o,"saveClient",{name:"Second account",email:"sample-extra-second@example.test",status:"active",createInvite:true});
    const invite = new URLSearchParams(new URL(other.body.url).hash.slice(1)).get("token");
    const otherCookie = (await p.req("/api/auth/activate",{data:{token:invite,password}})).cookie;
    assert.equal((await p.req("/document/"+doc.id,{cookie:otherCookie})).status,404);
    const replacement = await action(p,o,"replaceInvoice",{id:doc.id});
    assert.equal(replacement.status,200);
    assert.equal(replacement.body.replacement.extraWorkId,quote.id);
    assert.equal((await action(p,o,"draftExtraInvoice",bill)).body.document.id,replacement.body.replacement.id);
    assert.deepEqual(providerCalls,[]);
  } finally {
    await close(p); await pg?.close(); rmSync(root,{recursive:true,force:true});
  }
});

for (const backend of ["SQLite","Postgres"]) test(backend + " private website inquiry handoff", async () => {
  const root = mkdtempSync(join(tmpdir(),"flourish-intake-"));
  const pg = backend==="Postgres" ? disposablePostgres() : null;
  let p;
  let providerCalls=0;
  try {
    p=await listen({...env,PORTAL_DB_PATH:join(root,"db.sqlite")},async()=>{
      providerCalls++;
      return Response.json({id:"not-expected"});
    },pg ? {pool:pg.pool} : undefined);
    const o=(await login(p,"owner@example.test")).cookie;
    const c=(await login(p,"juniper@example.test")).cookie;
    const before=(await data(p,o)).body;
    const input={from:"shop@example.test",subject:"Website design or redesign",
      body:"Hi Flourish Web Studio,\r\n\r\nI’m reaching out about: Website design or redesign\r\nBusiness: Fictional Mesa Bike Repair\r\nTarget timing: First week of March\r\n\r\nMake repair bookings easier to find.",
      nextStep:"Ask how repair bookings are handled now."};
    assert.equal((await action(p,c,"logInquiry",input)).status,403);
    assert.equal((await action(p,o,"logInquiry",{...input,from:"bad"})).status,400);
    assert.equal((await action(p,o,"logInquiry",{...input,nextStep:"x".repeat(161)})).status,400);
    const first=await action(p,o,"logInquiry",input);
    assert.equal(first.status,200);
    const {ticket}=first.body;
    assert.equal(ticket.clientId,null);
    assert.equal(ticket.nextStep,input.nextStep);
    assert.equal(ticket.body,input.body.replace(/\r\n/g,"\n"));
    assert.equal((await action(p,c,"saveInquiryNextStep",{id:ticket.id,nextStep:"Denied"})).status,403);
    assert.equal((await action(p,o,"ticketStatus",{id:ticket.id,status:"published"})).status,409);
    assert.equal((await action(p,o,"emailReply",{id:ticket.id,body:"Not sent"})).status,409);
    assert.equal((await action(p,o,"saveInquiryNextStep",{id:ticket.id,nextStep:"Ask for the current booking link."})).body.ticket.nextStep,"Ask for the current booking link.");
    const duplicate=(await action(p,o,"logInquiry",input)).body;
    assert.equal(duplicate.created,false);
    assert.equal(duplicate.ticket.id,ticket.id);
    assert.equal(duplicate.ticket.nextStep,"Ask for the current booking link.");
    const noTiming=(await action(p,o,"logInquiry",{from:"another@example.test",subject:"Website inquiry",body:"Could you make our hours easier to find?"})).body;
    assert.equal(noTiming.created,true);
    assert.equal(noTiming.ticket.nextStep,"");
    assert.equal((await action(p,o,"saveInquiryNextStep",{id:ticket.id,nextStep:""})).body.ticket.nextStep,"");
    // Even after organizing under a client, the inquiry and its notes stay private.
    const clientId=(await data(p,c)).body.clients[0].id;
    assert.equal((await action(p,o,"assignTicket",{id:ticket.id,clientId})).status,200);
    assert.equal((await action(p,o,"reply",{id:ticket.id,body:"Owner-only intake note",internal:false})).body.message.internal,true);
    const client=(await data(p,c)).body;
    assert.ok(!client.tickets.some(t=>t.id===ticket.id));
    assert.ok(!client.messages.some(m=>m.ticketId===ticket.id));
    assert.equal((await action(p,c,"reply",{id:ticket.id,body:"No client access"})).status,404);
    const after=(await data(p,o)).body;
    for (const key of ["clients","tasks","appointments","documents"]) assert.deepEqual(after[key],before[key]);
    assert.equal((await login(p,"shop@example.test")).status,401);
    assert.equal(providerCalls,0);
  } finally {
    if (p) await close(p);
    if (pg) await pg.close();
    rmSync(root,{recursive:true,force:true});
  }
});

for (const backend of ["SQLite","Postgres"]) test(backend + " owner sees client sign-in readiness without secrets", async () => {
  const root=mkdtempSync(join(tmpdir(),"flourish-access-"));
  const dbfile=join(root,"db.sqlite");
  const pg=backend==="Postgres" ? disposablePostgres() : null;
  let p;
  let calls=0;
  try {
    p=await listen({...env,PORTAL_DB_PATH:dbfile},async()=>{
      calls++;
      return Response.json({id:"unexpected"});
    },pg ? {pool:pg.pool} : undefined);
    const owner=(await login(p,"owner@example.test")).cookie;
    const fields={name:"Fictional repair shop",email:"repair@example.test",status:"active"};
    const c=(await action(p,owner,"saveClient",fields)).body.client;
    const readiness=async ()=>(await data(p,owner)).body.clients.find(row=>row.id===c.id).portalAccess;
    assert.deepEqual(await readiness(),{signIn:"notSetup",expiresAt:null});
    const make=async () => {
      const {status,body}=await action(p,owner,"invite",{clientId:c.id});
      assert.equal(status,200);
      return new URLSearchParams(new URL(body.url).hash.slice(1)).get("token");
    };
    const first=await make();
    const pending=await readiness();
    assert.equal(pending.signIn,"pending");
    assert.ok(Date.parse(pending.expiresAt)>Date.now());
    const raw=JSON.stringify((await data(p,owner)).body);
    assert.ok(!raw.includes(first));
    assert.ok(!raw.includes("password"));
    if(pg) await pg.pool.query('UPDATE invites SET expires=1 WHERE "clientId"=$1',[c.id]);
    else {
      const db=new DatabaseSync(dbfile);
      try { db.prepare("UPDATE invites SET expires=1 WHERE clientId=?").run(c.id); }
      finally { db.close(); }
    }
    assert.deepEqual(await readiness(),{signIn:"expired",expiresAt:null});
    const second=await make();
    const redeem=token=>p.req("/api/auth/activate",{data:{token,password}});
    assert.equal((await redeem(first)).status,410);
    const joined=await redeem(second);
    assert.equal(joined.status,200);
    assert.deepEqual(await readiness(),{signIn:"ready",expiresAt:null});
    assert.equal((await data(p,joined.cookie)).body.clients[0].portalAccess,undefined);
    const reset=await make();
    const ready=await readiness();
    assert.equal(ready.signIn,"ready");
    assert.ok(ready.expiresAt);
    assert.equal((await login(p,fields.email)).status,200);
    assert.equal((await action(p,owner,"saveClient",{...fields,id:c.id,status:"paused"})).status,200);
    assert.deepEqual(await readiness(),{signIn:"paused",expiresAt:null});
    assert.equal((await redeem(reset)).status,410);
    assert.equal((await login(p,fields.email)).status,401);
    assert.equal((await action(p,owner,"saveClient",{...fields,id:c.id})).status,200);
    assert.deepEqual(await readiness(),{signIn:"ready",expiresAt:null});
    assert.equal((await action(p,owner,"saveClient",{...fields,id:c.id,email:"new-repair@example.test"})).status,200);
    assert.deepEqual(await readiness(),{signIn:"notSetup",expiresAt:null});
    assert.equal(calls,0);
  } finally {
    if (p) await close(p);
    if (pg) await pg.close();
    rmSync(root,{recursive:true,force:true});
  }
});

for (const backend of ["SQLite","Postgres"]) test(backend + " creates a client from a manual inquiry without granting access", async () => {
  const root=mkdtempSync(join(tmpdir(),"flourish-handoff-"));
  const pg=backend==="Postgres" ? disposablePostgres() : null;
  let p; let calls=0;
  try {
    p=await listen({...env,PORTAL_DB_PATH:join(root,"db.sqlite")},async()=>{
      calls++;
      return Response.json({id:"unexpected"});
    },pg ? {pool:pg.pool} : undefined);
    const o=(await login(p,"owner@example.test")).cookie;
    const c=(await login(p,"juniper@example.test")).cookie;
    const input={from:"shop@example.test",subject:"Website design or redesign",body:"Private inquiry notes and client contact details."};
    const t=(await action(p,o,"logInquiry",input)).body.ticket;
    const publicRequest=(await action(p,c,"newTicket",{subject:"Public request",body:"Change the hours"})).body.ticket;
    const fields={sourceInquiryId:t.id,email:"shop@example.test",name:"Fictional bicycle shop",status:"active",template:"launch"};
    assert.equal((await action(p,c,"saveClient",fields)).status,403);
    assert.equal((await action(p,o,"saveClient",{...fields,sourceInquiryId:publicRequest.id})).status,409);
    assert.equal((await action(p,o,"saveClient",{...fields,createInvite:true})).status,409);
    assert.equal((await action(p,o,"saveClient",{...fields,email:"juniper@example.test"})).status,409);
    assert.equal((await action(p,o,"saveClient",{...fields,template:"invalid"})).status,400);
    const before=(await data(p,o)).body;
    assert.ok(!before.clients.some(x=>x.email===fields.email));
    assert.equal(before.tickets.find(x=>x.id===t.id).clientId,null);
    const save=await action(p,o,"saveClient",fields);
    assert.equal(save.status,200);
    assert.equal(save.body.inquiryLinked,true);
    assert.equal(save.body.url,undefined);
    const clientId=save.body.client.id;
    const snapshot=(await data(p,o)).body;
    assert.deepEqual(snapshot.clients.find(x=>x.id===clientId).portalAccess,{signIn:"notSetup",expiresAt:null});
    assert.equal(snapshot.tickets.find(x=>x.id===t.id).clientId,clientId);
    assert.equal(snapshot.tickets.find(x=>x.id===t.id).body,input.body);
    assert.ok(snapshot.tasks.some(x=>x.clientId===clientId));
    assert.equal((await action(p,o,"saveClient",{...fields,email:"duplicate@example.test"})).status,409);
    const link=(await action(p,o,"invite",{clientId})).body.url;
    const joined=await p.req("/api/auth/activate",{data:{token:new URLSearchParams(new URL(link).hash.slice(1)).get("token"),password}});
    assert.equal(joined.status,200);
    assert.ok(!(await data(p,joined.cookie)).body.tickets.some(x=>x.id===t.id));
    assert.equal((await action(p,joined.cookie,"reply",{id:t.id,body:"Unauthorized"})).status,404);
    assert.equal(calls,0);
  } finally {
    if(p) await close(p);
    if(pg) await pg.close();
    rmSync(root,{recursive:true,force:true});
  }
});
