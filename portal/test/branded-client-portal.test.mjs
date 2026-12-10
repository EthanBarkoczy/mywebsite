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
    assert.match((await c("/document/"+invoice,null,first.cookie)).data,/Pay securely on Stripe/);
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
    const revised = await action("publishCareReport",{...report,summary:"Updated website hours and tested contact form."});
    assert.equal(revised.data.report.id,published.data.report.id);
    assert.equal((await c("/api/data",null,first.cookie)).data.careReports.length,1);
    assert.deepEqual((await c("/api/data",null,second.cookie)).data.careReports,[]);
    assert.equal((await c("/api/action",{...report,action:"publishCareReport"},first.cookie)).status,403);
    const modifyReport = await limited.query("UPDATE public.records SET data=data WHERE id=$1",[published.data.report.id]);
    assert.equal(modifyReport.rowCount,0);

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
    assert.doesNotMatch(paidView.data,/Pay securely on Stripe/);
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
