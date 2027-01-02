import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {makePortal} from "../server.mjs";
import {disposablePostgres} from "../test-support/postgres.mjs";

const origin="https://portal.cortelisstudio.com";
const ownerOrigin="https://owner.example.test";
const password="fixture passphrase only";
const ownerEmail="studio@owner.fixture.local";
const payUrl="https://invoice.stripe.com/i/fixture";
const auth = (email) => ({email,password});
const start=async(server)=>{
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  return async (path,body,cookie,headers={}) => {
    const response=await fetch("http://127.0.0.1:"+server.address().port+path,{
      method:body ? "POST" : "GET", redirect:"manual",
      headers:{"Content-Type":"application/json",...cookie&&{Cookie:cookie},...headers},
      ...body&&{body:typeof body === "string" ? body : JSON.stringify(body)},
    });
    return {status:response.status,location:response.headers.get("location"),cookie:response.headers.get("set-cookie")?.split(";")[0],
      data:response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text()};
  };
};
function restrictedPool(pool) {
  const acquire = async () => {
    const c=await pool.connect();
    try { await c.query("SET ROLE cortelis_client_runtime"); }
    catch(e) { c.release(); throw e; }
    return c;
  };
  return {
    async query(sql,args) {
      const c=await acquire();
      try { return await c.query(sql,args); }
      finally { try { await c.query("RESET ROLE"); } finally { c.release(); } }
    },
    async connect() {
      const c=await acquire();
      return {query:c.query,release(){void c.query("RESET ROLE").finally(()=>c.release());}};
    },
  };
}

test("first-client rehearsal across protected workspace and branded client portal",async () => {
  const db=disposablePostgres();
  let owner,customer;
  const messages=[];
  let rejectNextMail=true, invoiceCreations=0;
  const fakeProvider=async (url,opt)=>{
    const u=new URL(url);
    if (u.hostname==="gmail.googleapis.com") {
      if (rejectNextMail) { rejectNextMail=false; return Response.json({error:{message:"Fixture rejection"}},{status:403}); }
      messages.push(Buffer.from(JSON.parse(opt.body).raw,"base64url").toString("utf8"));
      return Response.json({id:"gmail_fixture"});
    }
    assert.equal(u.hostname,"api.stripe.com");
    if (u.pathname==="/v1/invoices") invoiceCreations++;
    const response={
      "/v1/account":{id:"acct_fixture",charges_enabled:true,payouts_enabled:true},
      "/v1/customers":{id:"cus_fixture"}, "/v1/invoices":{id:"in_fixture"},
      "/v1/invoiceitems":{id:"ii_fixture"}, "/v1/invoices/in_fixture/finalize":{
        id:"in_fixture",customer:"cus_fixture",status:"open",livemode:true,currency:"usd",total:2500,hosted_invoice_url:payUrl,
      },
    }[u.pathname];
    assert.ok(response);
    return Response.json(response);
  };
  try {
    owner=await makePortal({
      PORTAL_ORIGIN:ownerOrigin,PORTAL_CLIENT_ORIGIN:origin,OWNER_EMAIL:ownerEmail,OWNER_PASSWORD:password,
      GMAIL_FROM:ownerEmail,GMAIL_CONNECTOR:"google/fake",MAIL_TRANSPORT:"gmail-connect",
      STRIPE_INVOICING:"live",STRIPE_INVOICE_ACCOUNT:"acct_fixture",STRIPE_INVOICE_KEY:"rk_"+"live_fixture",
      STRIPE_INVOICE_WEBHOOK_SECRET:"whsec_fixture",
    },fakeProvider,{pool:db.pool,connect:{getTokenResponse:async()=>({token:"fixture"})}});
    const o=await start(owner);
    const ownerSession=await o("/api/auth/login",auth(ownerEmail));
    assert.equal(ownerSession.status,200);
    const cookie=ownerSession.cookie;
    const action=(action,data)=>o("/api/action",{action,...data},cookie);
    const roleSql=readFileSync(new URL("../db-admin/limited-client-role.sql",import.meta.url),"utf8");
    await db.exec(roleSql);
    const limited=restrictedPool(db.pool);
    assert.deepEqual((await limited.query("SELECT id FROM public.users WHERE role='owner'")).rows,[]);
    await assert.rejects(limited.query("SELECT * FROM public.counters"),/permission denied/);
    await assert.rejects(makePortal({PORTAL_ORIGIN:origin,PORTAL_SURFACE:"client",PORTAL_REQUIRE_CLIENT_DB_ROLE:"1"},fetch,{pool:db.pool}),/requires the restricted Postgres role/);
    customer=await makePortal({PORTAL_ORIGIN:origin,PORTAL_SURFACE:"client",PORTAL_REQUIRE_CLIENT_DB_ROLE:"1"},()=>{
      assert.fail("Client host must not call mail or payment providers");
    },{pool:limited});
    const c=await start(customer);
    assert.equal((await c("/")).location,"/login");
    assert.match((await c("/login")).data,/cortelis-mark\.webp/);
    assert.equal((await c("/cortelis-mark.webp")).status,200);
    assert.equal((await c("/owner",null,cookie)).status,404);
    assert.equal((await c("/owner.js")).status,404);
    assert.equal((await c("/api/data",null,cookie)).status,401);
    assert.equal((await c("/api/auth/login",auth(ownerEmail))).status,401);
    assert.equal((await c("/api/email/gmail-connect",{})).status,404);
    assert.equal((await c("/api/webhook/stripe",{})).status,404);

    async function addClient(email) {
      const result=await action("saveClient",{name:"Sample",email,status:"active",createInvite:true});
      assert.equal(result.status,200);
      const link=new URL(result.data.url);
      assert.equal(link.origin,origin);
      const code=new URLSearchParams(link.hash.slice(1)).get("token");
      assert.equal((await o("/api/auth/activate",{token:code,password})).status,404);
      const activation=await c("/api/auth/activate",{token:code,password});
      assert.equal(activation.status,200);
      assert.match(activation.cookie,/^cortelis_client_session=/);
      assert.equal((await c("/api/auth/activate",{token:code,password})).status,410);
      return {id:result.data.client.id,email,cookie:activation.cookie};
    }
    const first=await addClient("one@example.test");
    const second=await addClient("two@example.test");
    assert.equal((await o("/api/auth/login",auth("one@example.test"))).status,401);
    assert.equal((await c("/api/auth/login",auth("one@example.test"))).status,200);
    assert.equal((await c("/client",null,first.cookie)).status,200);
    assert.equal((await c("/api/action",{action:"checkStripe"},first.cookie)).status,403);

    const extraTicket=(await c("/api/action",{action:"newTicket",subject:"Optional page",body:"Can we add it?"},first.cookie)).data.ticket;
    const terms=(await action("quoteExtraWork",{id:extraTicket.id,description:"Optional page",feeCents:3000})).data.quote;
    assert.ok(terms.id);
    assert.deepEqual((await limited.query("SELECT data FROM public.records WHERE id=$1",[terms.id])).rows,[]);
    assert.equal((await c("/api/action",{action:"draftExtraInvoice",id:extraTicket.id,version:terms.version},first.cookie)).status,403);
    assert.equal((await c("/api/data",null,first.cookie)).data.extraWork,undefined);

    const noticeOn=new Date(Date.now()-86400000).toISOString().slice(0,10);
    const paidThrough=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
    const notice={id:first.id,noticeOn,paidThrough};
    assert.equal((await c("/api/action",{action:"recordCareNotice",...notice},first.cookie)).status,403);
    assert.equal((await action("recordCareNotice",{...notice,paidThrough:"2020-01-01"})).status,400);
    const recorded=await action("recordCareNotice",notice);
    assert.equal(recorded.status,200);
    const closeout=recorded.data.closeout;
    assert.equal(closeout.renewal,undefined);
    assert.equal((await action("recordCareNotice",notice)).data.closeout.id,closeout.id);
    assert.deepEqual((await limited.query("SELECT data FROM public.records WHERE id=$1",[closeout.id])).rows,[]);
    assert.equal((await action("confirmCareRenewal",{id:first.id,revision:"stale",method:"manualDisabled",reference:"sample"})).status,409);
    const closeoutFields={id:first.id,revision:closeout.revision};
    assert.equal((await action("confirmCareRenewal",{...closeoutFields,method:"providerScheduled",reference:"sample-confirmation"})).status,200);
    assert.equal((await action("recordCareNotice",{...notice,paidThrough:"2099-01-01"})).status,409);
    const handoff=await action("createCareHandoff",closeoutFields);
    assert.equal(handoff.data.task.due,paidThrough);
    assert.equal((await action("createCareHandoff",closeoutFields)).data.task.id,handoff.data.task.id);
    assert.equal((await action("saveTask",{id:handoff.data.task.id,clientId:second.id,title:"Move task",status:"todo"})).status,409);
    for (const customerAccount of [first,second]) {
      const workspace=(await c("/api/data",null,customerAccount.cookie)).data;
      assert.equal(workspace.careCloseouts,undefined);
      assert.deepEqual(workspace.tasks,[]);
      assert.equal(workspace.clients[0].status,"active");
    }
    assert.equal((await c("/api/auth/login",auth(first.email))).status,200);
    assert.equal(invoiceCreations,0);
    assert.equal(messages.length,0);

    const draft=await action("draftInvoice",{clientId:first.id,lines:[{description:"Site care",quantity:1,unitCents:2500}]});
    const invoice=draft.data.document.id;
    assert.equal((await c("/document/"+invoice,null,first.cookie)).status,404);
    assert.deepEqual((await limited.query("SELECT data FROM public.records WHERE id=$1",[invoice])).rows,[]);
    assert.equal((await action("sendDocument",{id:invoice})).status,502);
    assert.equal(messages.length,0);
    assert.equal((await c("/document/"+invoice,null,first.cookie)).status,404);
    assert.equal((await action("sendDocument",{id:invoice})).status,200);
    assert.equal(invoiceCreations,1,"mail retry reuses the same Stripe invoice");
    assert.equal((await action("sendDocument",{id:invoice})).status,409);
    assert.equal(messages.length,1);
    // Gmail encodes the text body in a second Base64 layer.
    const body=Buffer.from(messages[0].split("\r\n\r\n").at(-1),"base64").toString("utf8");
    assert.ok(body.includes(origin+"/document/"+invoice));
    assert.ok(body.includes(payUrl));
    assert.ok(!body.includes(ownerOrigin));
    assert.equal((await c("/document/"+invoice)).location,"/login?next="+encodeURIComponent("/document/"+invoice));
    assert.match((await c("/document/"+invoice,null,first.cookie)).data,/Review this invoice on Stripe/);
    assert.equal((await c("/document/"+invoice,null,second.cookie)).status,404);
    const edit=await limited.query("UPDATE public.records SET data=data WHERE id=$1",[invoice]);
    assert.equal(edit.rowCount,0,"client database role cannot modify a published invoice");
    const firstData=await c("/api/data",null,first.cookie);
    assert.equal(firstData.data.documents[0].stripeInvoiceUrl,payUrl);
    assert.deepEqual((await c("/api/data",null,second.cookie)).data.documents,[]);
    const ticket = await c("/api/action",{
      action:"newTicket", category:"content", page:"https://example.test/hours", requestedBy:"2026-12-20",
      subject:"Update", body:"Change hours"
    },first.cookie);
    assert.equal(ticket.status,200);
    assert.equal(ticket.data.ticket.category,"content");
    assert.equal(ticket.data.ticket.page,"https://example.test/hours");
    assert.equal(ticket.data.ticket.requestedBy,"2026-12-20");
    assert.equal((await c("/api/action",{
      action:"newTicket", subject:"Invalid link", body:"Change hours", page:"javascript://example.test"
    },first.cookie)).status,400);
    const ticketId = ticket.data.ticket.id;
    const task = await action("taskFromTicket",{id:ticketId,title:"Review and confirm hours"});
    assert.equal(task.status,200);
    assert.equal((await action("taskStatus",{id:task.data.task.id,status:"done"})).status,200);
    assert.deepEqual((await c("/api/data",null,first.cookie)).data.tasks,[]);
    assert.deepEqual((await limited.query("SELECT data FROM public.records WHERE id=$1",[task.data.task.id])).rows,[]);
    const publication = {id:ticketId,url:"https://example.test/hours",summary:"Published updated hours."};
    const preview = {id:ticketId,url:"https://preview.example.test/hours",summary:"Updated weekday hours."};
    const firstReview = await action("sendReview",preview);
    assert.equal(firstReview.status,200);
    assert.equal(firstReview.data.ticket.review.version,1);
    assert.equal((await action("publishChange",{...publication,reviewId:firstReview.data.ticket.review.id})).status,409);
    const decide = (cookie,reviewId,reviewDecision,feedback) =>
      c("/api/action",{action:"decideReview",id:ticketId,reviewId,reviewDecision,feedback},cookie);
    const firstReviewId = firstReview.data.ticket.review.id;
    assert.equal((await decide(second.cookie,firstReviewId,"approved")).status,404);
    assert.equal((await decide(first.cookie,firstReviewId,"changes")).status,400);
    assert.equal((await decide(first.cookie,firstReviewId,"changes","Please also update weekends.")).status,200);
    const secondReview = await action("sendReview",{...preview,summary:"Updated weekday and weekend hours."});
    assert.equal(secondReview.status,200);
    assert.equal(secondReview.data.ticket.review.version,2);
    const secondReviewId = secondReview.data.ticket.review.id;
    assert.equal((await decide(first.cookie,firstReviewId,"approved")).status,409);
    const approved = await decide(first.cookie,secondReviewId,"approved");
    assert.equal(approved.status,200);
    assert.equal((await decide(first.cookie,secondReviewId,"approved")).data.message.id,approved.data.message.id);
    assert.equal((await action("ticketStatus",{id:ticketId,status:"published"})).status,409);
    assert.equal((await action("publishChange",{...publication,reviewId:secondReviewId})).status,200);
    const delivered = (await c("/api/data",null,first.cookie)).data.tickets[0];
    assert.equal(delivered.status,"published");
    assert.deepEqual(delivered.publication,{url:publication.url,summary:publication.summary});
    assert.equal((await c("/api/action",{action:"reply",id:ticketId,body:"A new change."},first.cookie)).status,409);

    const report = {id:first.id,month:"2024-01",summary:"Updated website hours.",nextSteps:"Send spring hours."};
    const published = await action("publishCareReport",report);
    assert.equal(published.status,200);
    assert.equal((await action("publishCareReport",{...report,summary:"Accidental overwrite"})).status,409);
    assert.equal((await action("publishCareReport",{...report,reportId:published.data.report.id,reportRevision:"stale",summary:"Stale overwrite"})).status,409);
    const revised = await action("publishCareReport",{...report,reportId:published.data.report.id,reportRevision:published.data.report.revision,summary:"Updated website hours and tested contact form."});
    assert.equal(revised.status,200);
    assert.equal((await action("publishCareReport",{...report,reportId:published.data.report.id,reportRevision:published.data.report.revision})).status,409);
    assert.equal(revised.data.report.id,published.data.report.id);
    assert.equal((await c("/api/data",null,first.cookie)).data.careReports.length,1);
    assert.deepEqual((await c("/api/data",null,second.cookie)).data.careReports,[]);
    assert.equal((await c("/api/action",{...report,action:"publishCareReport"},first.cookie)).status,403);
    const modifyReport = await limited.query("UPDATE public.records SET data=data WHERE id=$1",[published.data.report.id]);
    assert.equal(modifyReport.rowCount,0);
    // Clients may open a question about their own published summary only.
    // The restricted client role writes a normal scoped ticket; provider calls
    // and report contents are untouched. A lost response can safely retry.
    const careQuestion = {action:"newTicket",careReportId:published.data.report.id,
      careQuestionId:"fictional-request-ref",subject:"Caller cannot override subject",category:"content",
      body:"Here are our spring hours."};
    assert.equal((await c("/api/action",careQuestion,second.cookie)).status,404);
    assert.equal((await c("/api/action",{...careQuestion,careReportId:"missing"},first.cookie)).status,404);
    assert.equal((await c("/api/action",{...careQuestion,body:" "},first.cookie)).status,400);
    assert.equal((await c("/api/action",{...careQuestion,careQuestionId:""},first.cookie)).status,400);
    const simultaneous=await Promise.all([
      c("/api/action",careQuestion,first.cookie),c("/api/action",careQuestion,first.cookie)
    ]);
    assert.deepEqual(simultaneous.map(q=>q.status),[200,200]);
    const question=simultaneous[0].data.ticket;
    assert.equal(simultaneous[1].data.ticket.id,question.id);
    assert.deepEqual(simultaneous.map(q=>q.data.created).sort(),[false,true]);
    assert.equal(question.clientId,first.id);
    assert.equal(question.subject,"Care summary: 2024-01");
    assert.equal(question.category,"question");
    assert.equal(question.careReportMonth,"2024-01");
    assert.equal(question.careReportId,published.data.report.id);
    assert.equal(question.body,careQuestion.body);
    assert.equal((await c("/api/action",{...careQuestion,body:"Different text"},first.cookie)).status,409);
    assert.equal((await c("/api/data",null,first.cookie)).data.tickets.filter(t=>t.careReportId===question.careReportId).length,1);
    assert.equal((await c("/api/data",null,second.cookie)).data.tickets.some(t=>t.id===question.id),false);
    assert.equal((await c("/api/action",{action:"reply",id:question.id,body:"Cross-account reply"},second.cookie)).status,404);
    assert.equal((await action("reply",{id:question.id,body:"Thank you for the update",internal:false})).status,200);
    assert.equal((await c("/api/data",null,first.cookie)).data.careReports[0].summary,revised.data.report.summary);
    assert.equal(messages.length,1);

    // A standard support submission uses a per-client reference. Lost
    // responses and simultaneous retries return the same original ticket.
    const support={action:"newTicket",requestReference:"ordinary-fixture-ref",subject:"Update summer hours",
      body:"Please use the posted summer schedule.",category:"content",page:"https://example.test/hours",requestedBy:"2027-02-01"};
    const supportPair=await Promise.all([c("/api/action",support,first.cookie),c("/api/action",support,first.cookie)]);
    assert.deepEqual(supportPair.map(r=>r.status),[200,200]);
    const original=supportPair[0].data.ticket;
    assert.equal(supportPair[1].data.ticket.id,original.id);
    assert.deepEqual(supportPair.map(r=>r.data.created).sort(),[false,true]);
    for(const changed of [{body:"Different body"},{subject:"Different subject"},{category:"broken"},
      {page:"https://example.test/contact"},{requestedBy:"2027-02-02"}]){
      assert.equal((await c("/api/action",{...support,...changed},first.cookie)).status,409);
    }
    const sameRefOther=await c("/api/action",{...support,body:"A different client's independent request"},second.cookie);
    assert.equal(sameRefOther.status,200);
    assert.notEqual(sameRefOther.data.ticket.id,original.id);
    assert.equal((await c("/api/data",null,first.cookie)).data.tickets.filter(t=>t.requestReference===support.requestReference).length,1);
    assert.equal((await c("/api/data",null,second.cookie)).data.tickets.some(t=>t.id===original.id),false);
    assert.equal(messages.length,1);

    // Scoped meeting-request references survive concurrent retries and
    // preserve the owner-confirmed schedule, even after a lost response.
    const meeting={action:"requestAppointment",appointmentReference:"fictional-meeting-ref",
      title:"Website planning call",preferred:"Next Monday morning Mountain",notes:"Review service photos"};
    const meetingPair=await Promise.all([c("/api/action",meeting,first.cookie),c("/api/action",meeting,first.cookie)]);
    assert.deepEqual(meetingPair.map(r=>r.status),[200,200]);
    const originalMeeting=meetingPair[0].data.appointment;
    assert.equal(meetingPair[1].data.appointment.id,originalMeeting.id);
    assert.deepEqual(meetingPair.map(r=>r.data.created).sort(),[false,true]);
    assert.equal(originalMeeting.status,"requested");
    for(const changed of [{title:"Different topic"},{preferred:"Different time"},{notes:"Different notes"}])
      assert.equal((await c("/api/action",{...meeting,...changed},first.cookie)).status,409);
    const otherMeeting=await c("/api/action",{...meeting,notes:"Other client's meeting"},second.cookie);
    assert.equal(otherMeeting.status,200);
    assert.notEqual(otherMeeting.data.appointment.id,originalMeeting.id);
    const futureDay=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
    const confirmed=await action("appointmentStatus",{id:originalMeeting.id,status:"confirmed",meetingDate:futureDay,meetingTime:"14:30",meetingDetails:"Fictional joining instructions"});
    assert.equal(confirmed.status,200);
    const afterConfirmation=await c("/api/action",meeting,first.cookie);
    assert.equal(afterConfirmation.data.created,false);
    assert.equal(afterConfirmation.data.appointment.status,"confirmed");
    assert.equal(afterConfirmation.data.appointment.meetingTime,"14:30");
    assert.equal((await c("/api/data",null,first.cookie)).data.appointments.filter(a=>a.appointmentReference===meeting.appointmentReference).length,1);
    assert.equal((await c("/api/data",null,second.cookie)).data.appointments.some(a=>a.id===originalMeeting.id),false);
    assert.equal(messages.length,1);

    // A valid signature isn't proof that the amount and invoice match.
    const paidAt=Math.floor(Date.now()/1000);
    const payment={
      id:"in_fixture",customer:"cus_fixture",status:"paid",livemode:true,currency:"usd",
      metadata:{cortelis_document:invoice},amount_paid:2500,amount_remaining:0,
      status_transitions:{paid_at:paidAt},
    };
    const delivery=(overrides={},valid=true,eventId="evt_fixture")=>{
      const raw=JSON.stringify({id:eventId,type:"invoice.paid",livemode:true,data:{object:{...payment,...overrides}}});
      const signature=createHmac("sha256",valid?"whsec_fixture":"whsec_wrong_fixture").update(paidAt+"."+raw).digest("hex");
      return o("/api/webhook/stripe",raw,null,{"Stripe-Signature":"t="+paidAt+",v1="+signature});
    };
    assert.equal((await delivery({},false)).status,400);
    assert.equal((await delivery({amount_paid:2499})).status,200);
    const ownerData=async()=> (await o("/api/data",null,cookie)).data;
    assert.equal((await ownerData()).documents.find(d=>d.id===invoice).status,"sent");
    for (const eventId of ["evt_fixture","evt_fixture","evt_duplicate_object"])
      assert.equal((await delivery({},true,eventId)).status,200);
    const receipts=(await ownerData()).documents.filter(d=>d.kind==="receipt"&&d.invoiceId===invoice);
    assert.equal(receipts.length,1);
    const receipt=receipts[0];
    assert.equal(receipt.status,"draft");
    const paidView=await c("/document/"+invoice,null,first.cookie);
    assert.equal(paidView.status,200);
    assert.doesNotMatch(paidView.data,/Review this invoice on Stripe/);
    assert.equal((await c("/document/"+receipt.id,null,first.cookie)).status,404);
    assert.equal((await action("publishReceipt",{id:receipt.id})).status,200);
    assert.match((await c("/document/"+receipt.id,null,first.cookie)).data,/Receipt/);
    assert.equal((await c("/document/"+receipt.id,null,second.cookie)).status,404);

    // Closing access does not erase the trail or affect another client.
    assert.equal((await action("saveClient",{id:first.id,name:"Sample",email:first.email,status:"paused"})).status,200);
    assert.equal((await c("/api/data",null,first.cookie)).status,401);
    assert.equal((await c("/api/auth/login",auth(first.email))).status,401);
    assert.equal((await c("/api/data",null,second.cookie)).status,200);
    assert.equal((await ownerData()).documents.find(d=>d.id===receipt.id).status,"ready");
    assert.equal(messages.length,1);
  } finally {
    for (const s of [owner,customer]) if(s) await new Promise(resolve=>s.close(resolve));
    await db.close();
  }
});

test("owner records a signed agreement and prepares one private linked deposit",async()=>{
  const db=disposablePostgres();
  const servers=[];
  const denyNetwork=()=>assert.fail("Agreement workflow must not contact any provider.");
  const open=async(env,pool)=>{
    const s=await makePortal(env,denyNetwork,{pool});
    servers.push(s);
    return start(s);
  };
  try {
    const o=await open({PORTAL_ORIGIN:ownerOrigin,PORTAL_CLIENT_ORIGIN:origin,OWNER_EMAIL:ownerEmail,
      OWNER_PASSWORD:password,MAIL_TRANSPORT:"disabled"},db.pool);
    await db.exec(readFileSync(new URL("../db-admin/limited-client-role.sql",import.meta.url),"utf8"));
    const limited=restrictedPool(db.pool);
    const c=await open({PORTAL_ORIGIN:origin,PORTAL_SURFACE:"client",PORTAL_REQUIRE_CLIENT_DB_ROLE:"1"},limited);
    const session=await o("/api/auth/login",auth(ownerEmail));
    assert.equal(session.status,200);
    const act=(action,fields)=>o("/api/action",{action,...fields},session.cookie);
    const add=await act("saveClient",{name:"Agreement fixture",email:"agreement@example.test",status:"active",createInvite:true});
    const token=new URLSearchParams(new URL(add.data.url).hash.slice(1)).get("token");
    const signup=await c("/api/auth/activate",{token,password});
    assert.equal(signup.status,200);
    const record={id:add.data.client.id,version:"Website v1",signedOn:"2026-01-01",reference:"signed-fixture.pdf",depositCents:10925};
    assert.equal((await c("/api/action",{action:"recordAgreement",...record},signup.cookie)).status,403);
    assert.equal((await act("recordAgreement",{...record,reference:"https://example.test/private"})).status,400);
    const noDeposit=await act("recordAgreement",{...record,version:"Care plan v1",depositCents:0});
    assert.equal(noDeposit.status,200);
    assert.equal((await act("draftAgreementDeposit",{id:noDeposit.data.agreement.id,due:"2099-01-01"})).status,409);
    const saved=await act("recordAgreement",record);
    assert.equal(saved.status,200);
    const agreement=saved.data.agreement;
    assert.equal((await act("recordAgreement",record)).data.agreement.id,agreement.id);
    assert.equal((await act("recordAgreement",{...record,depositCents:12925})).status,409);
    assert.deepEqual((await limited.query("SELECT data FROM public.records WHERE id=$1",[agreement.id])).rows,[]);
    assert.equal((await act("draftAgreementDeposit",{id:agreement.id,due:"2026-01-01"})).status,400);
    const prepare=()=>act("draftAgreementDeposit",{id:agreement.id,due:"2099-01-01"});
    const results=await Promise.all([prepare(),prepare()]);
    assert.ok(results.every(r=>r.status===200));
    assert.equal(results.filter(r=>r.data.created).length,1);
    const draft=results[0].data.document;
    assert.equal(results[1].data.document.id,draft.id);
    assert.equal(draft.totalCents,record.depositCents);
    assert.equal(draft.status,"draft");
    assert.equal((await c("/document/"+draft.id,null,signup.cookie)).status,404);
    assert.equal((await act("draftInvoice",{id:draft.id,clientId:record.id,lines:[{description:"Changed",quantity:1,unitCents:100}]})).status,409);
    assert.equal((await act("draftInvoice",{id:draft.id,clientId:record.id,lines:[{description:"Wrong purpose",quantity:1,unitCents:record.depositCents}]})).status,409);
    assert.equal((await act("draftInvoice",{id:draft.id,clientId:record.id,due:"2099-01-02",lines:draft.lines})).status,200);
    assert.equal((await act("publishInvoice",{id:draft.id})).status,200);
    const visible=(await c("/api/data",null,signup.cookie)).data;
    assert.equal(visible.documents[0].number,draft.number);
    assert.doesNotMatch(JSON.stringify(visible),/signed-fixture|agreementId|Website v1/);
    const replaced=await act("replaceInvoice",{id:draft.id});
    assert.equal(replaced.status,200);
    assert.equal((await prepare()).data.document.id,replaced.data.replacement.id,"return the replacement, not a third invoice");
  } finally {
    for (const server of servers.reverse()) await new Promise(resolve=>server.close(resolve));
    await db.close();
  }
});
