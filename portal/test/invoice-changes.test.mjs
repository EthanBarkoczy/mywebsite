import assert from "node:assert/strict";
import {test} from "node:test";
import {disposablePostgres} from "../test-support/postgres.mjs";
import {makePortal} from "../server.mjs";

const email = "owner@fixture.local", password = "A unique fixture password only";
const opts = {OWNER_EMAIL:email,OWNER_PASSWORD:password,PORTAL_DB_PATH:":memory:"};
async function fixture(env,provider,run,backend="SQLite") {
  const db = backend === "Postgres" ? disposablePostgres() : null;
  const server = await makePortal({...opts,...env},provider,db ? {pool:db.pool} : undefined);
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    async function request(path,data,cookie) {
      const res = await fetch(origin+path,{method:data?"POST":"GET",headers:{
        "content-type":"application/json",...(cookie?{cookie}:{}),
      },body:data?JSON.stringify(data):undefined});
      return {status:res.status,body:await res.json(),cookie:res.headers.get("set-cookie")?.split(";")[0]};
    }
    const owner = await request("/api/auth/login",{email,password});
    assert.equal(owner.status,200);
    const act = (action,data={})=>request("/api/action",{action,...data},owner.cookie);
    const {body:{client}} = await act("saveClient",{name:"Fixture",email:"client@fixture.local",status:"active"});
    const create = (fields={})=>act("draftInvoice",{clientId:client.id,lines:[{description:"Care",quantity:1,unitCents:10000}],...fields});
    await run({act,create,request,owner,client});
  } finally { await new Promise(resolve=>server.close(resolve)); if (db) await db.close(); }
}

test("edit drafts, replace published invoices exactly once, and track external refunds without moving money", async()=>{
  await fixture({},()=>assert.fail("Unexpected external network"),async({act,create,request,owner,client})=>{
    const draft = (await create()).body.document;
    const previous = (await create({id:draft.id,lines:[{description:"Updated care",quantity:1,unitCents:9500}]})).body.document;
    assert.equal(previous.number,draft.number);
    assert.equal(previous.totalCents,9500);
    assert.equal((await act("publishInvoice",{id:draft.id})).status,200);
    assert.equal((await create({id:draft.id})).status,409);
    const results = await Promise.all([act("replaceInvoice",{id:draft.id}),act("replaceInvoice",{id:draft.id})]);
    const {document,replacement} = results[0].body;
    assert.equal(document.status,"void");
    assert.equal(replacement.status,"draft");
    assert.notEqual(replacement.number,document.number);
    assert.equal(replacement.totalCents,9500);
    assert.equal(results[1].body.replacement.id,replacement.id);
    const invite = new URL((await act("invite",{clientId:client.id})).body.url);
    const activated = await request("/api/auth/activate",{token:new URLSearchParams(invite.hash.slice(1)).get("token"),password});
    assert.equal(activated.status,200);
    assert.equal((await request("/api/action",{action:"cancelInvoice",id:replacement.id},activated.cookie)).status,403);
    assert.deepEqual((await request("/api/data",undefined,activated.cookie)).body.documents,[]);
    assert.equal((await act("publishInvoice",{id:replacement.id})).status,200);
    assert.equal((await act("recordPayment",{id:replacement.id,method:"Check",paidOn:"2026-01-01"})).status,200);
    assert.equal((await act("cancelInvoice",{id:replacement.id})).status,409);
    const fields = {id:replacement.id,amountCents:2500,reference:"check-17",refundedOn:"2026-01-02"};
    assert.equal((await act("recordRefund",fields)).body.document.refundedCents,2500);
    assert.equal((await act("recordRefund",fields)).body.document.refundedCents,2500);
    assert.equal((await act("recordRefund",{...fields,amountCents:7500,reference:"check-18"})).status,409);
    const after = (await request("/api/data",undefined,owner.cookie)).body;
    assert.equal(after.documents.find(x=>x.id===replacement.id).status,"paid");
    assert.equal(after.documents.filter(x=>x.kind==="receipt").length,1);
    assert.equal((await act("cancelInvoice",{id:(await create()).body.document.id})).body.document.status,"void");
  });
});

for (const backend of ["SQLite","Postgres"]) test(backend + ": Stripe void closes the checkout, is safe to retry, and blocks replacement of a paid invoice",async()=>{
  const env={STRIPE_INVOICING:"live",STRIPE_INVOICE_KEY:"rk_live_fixture_only",STRIPE_INVOICE_ACCOUNT:"acct_fixture",
    STRIPE_INVOICE_WEBHOOK_SECRET:"whsec_fixture_only",RESEND_API_KEY:"fixture",MAIL_FROM:"studio@fixture.local"};
  let invoiceStatus="open",documentId="",postCount=0;
  async function provider(url,request) {
    const {pathname,hostname} = new URL(url);
    if (hostname==="api.resend.com") return Response.json({id:"fixture_mail"});
    assert.equal(hostname,"api.stripe.com");
    const invoice=()=>({id:"in_fixture",customer:"cus_fixture",status:invoiceStatus,livemode:true,currency:"usd",
      amount_paid:invoiceStatus==="paid"?10000:0,amount_remaining:invoiceStatus==="open"?10000:0,total:10000,
      hosted_invoice_url:"https://invoice.stripe.com/i/fixture",metadata:{cortelis_document:documentId}});
    switch (pathname) {
      case "/v1/account": return Response.json({id:"acct_fixture",charges_enabled:true,payouts_enabled:true});
      case "/v1/customers": return Response.json({id:"cus_fixture"});
      case "/v1/invoices": documentId=new URLSearchParams(request.body).get("metadata[cortelis_document]"); return Response.json({id:"in_fixture"});
      case "/v1/invoiceitems": return Response.json({id:"ii_fixture"});
      case "/v1/invoices/in_fixture/finalize": return Response.json(invoice());
      case "/v1/invoices/in_fixture": return Response.json(invoice());
      case "/v1/invoices/in_fixture/void": {
        postCount++; invoiceStatus="void";
        // Stripe performed the cancellation, but its response was lost.
        return Response.json({error:{message:"Response unavailable"}},{status:400});
      }
      default: assert.fail(pathname);
    }
  }
  await fixture(env,provider,async({act,create})=>{
    const doc=(await create()).body.document;
    assert.equal((await act("sendDocument",{id:doc.id})).status,200);
    invoiceStatus="paid";
    assert.equal((await act("replaceInvoice",{id:doc.id})).status,409);
    assert.equal(postCount,0);
    invoiceStatus="open";
    assert.equal((await act("replaceInvoice",{id:doc.id})).status,502);
    assert.equal((await act("cancelInvoice",{id:doc.id})).status,409);
    const retried=await act("replaceInvoice",{id:doc.id});
    assert.equal(retried.status,200);
    assert.equal(retried.body.document.stripeInvoiceUrl,null);
    assert.equal(retried.body.replacement.stripeInvoiceId,undefined);
    assert.equal(postCount,1);
  },backend);
});
