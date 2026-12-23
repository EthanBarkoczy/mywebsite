import assert from "node:assert/strict";
import {test} from "node:test";
import {createHmac} from "node:crypto";
import {makePortal} from "../server.mjs";
import {disposablePostgres} from "../test-support/postgres.mjs";

const ownerEmail = "owner@fixture.local"; // No outbound providers used.
const password = "Unique fixture password only";
const signingSecret = "whsec_fixture_only";
const options = {
  OWNER_EMAIL:ownerEmail, OWNER_PASSWORD:password, PORTAL_DB_PATH:":memory:",
  STRIPE_INVOICING:"live", STRIPE_INVOICE_KEY:"rk_live_fixture_only",
  STRIPE_INVOICE_ACCOUNT:"acct_fixture", STRIPE_INVOICE_WEBHOOK_SECRET:signingSecret,
  RESEND_API_KEY:"fake-test-key", MAIL_FROM:"studio@fixture.local",
};

for (const backend of ["SQLite","Postgres","Sync"]) test(backend + ": Email invoice to signed Stripe payment and one receipt draft, without real network calls", async () => {
  const stripeCalls = [];
  const emails = [];
  const customer = "cus_fixture", invoiceId = "in_fixture";
  const hosted = "https://invoice.stripe.com/i/fixture";
  let paymentData;
  let missingInvoice = false;
  let declineGmail = true;
  async function provider(url, request) {
    const {pathname,hostname} = new URL(url);
    if (hostname === "api.resend.com") {
      if (declineGmail) { declineGmail=false; return Response.json({}, {status:400}); }
      emails.push(JSON.parse(request.body));
      return Response.json({id:"mail_fixture"});
    }
    assert.equal(hostname,"api.stripe.com");
    const body = new URLSearchParams(request.body);
    stripeCalls.push({pathname,body,request});
    switch (pathname) {
      case "/v1/account": return Response.json({id:"acct_fixture",charges_enabled:true,payouts_enabled:true});
      case "/v1/customers": return Response.json({id:customer});
      case "/v1/invoices/in_fixture": return missingInvoice ? Response.json({error:{message:"Fixture not found",type:"invalid_request_error"}},{status:404}) : Response.json(paymentData);
      case "/v1/invoices": return Response.json({id:invoiceId});
      case "/v1/invoiceitems": return Response.json({id:"ii_fixture"});
      case "/v1/invoices/in_fixture/finalize": return Response.json({
        id:invoiceId,customer,status:"open",livemode:true,currency:"usd",total:12500,hosted_invoice_url:hosted,
      });
      default: assert.fail("Unexpected provider path " + pathname);
    }
  }
  const db = backend === "Postgres" ? disposablePostgres() : null;
  const server = await makePortal(backend==="Sync" ? {...options,STRIPE_INVOICING:"sync",STRIPE_INVOICE_WEBHOOK_SECRET:""} : options,provider,db ? {pool:db.pool} : undefined);
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    let cookie;
    const request = async (path, data, headers={}) => {
      const body = typeof data === "string" ? data : data && JSON.stringify(data);
      const response = await fetch("http://127.0.0.1:"+server.address().port+path,{
        method:body ? "POST" : "GET", body, headers:{...cookie && {Cookie:cookie},"Content-Type":"application/json",...headers},
      });
      return {response,status:response.status, body:await response.json()};
    };
    const act = (action,fields) => request("/api/action",{action,...fields});
    const logged = await request("/api/auth/login",{email:ownerEmail,password});
    assert.equal(logged.status,200);
    cookie=logged.response.headers.get("set-cookie").split(";")[0];
    const client = (await act("saveClient",{name:"Sample client",email:"client@example.test",status:"active"})).body.client;
    const doc = (await act("draftInvoice",{clientId:client.id,lines:[{description:"Website maintenance",unitCents:6250,quantity:2}]})).body.document;
    const send = () => act("sendDocument",{id:doc.id});
    assert.equal((await act("checkStripe",{})).status,200);
    assert.equal(emails.length,0);
    assert.equal(stripeCalls.length,1);
    stripeCalls.length=0;
    assert.equal((await send()).status,502,"mail failed after Stripe finalized");
    assert.equal((await send()).status,200,"retry reuses stored Stripe checkout");
    assert.equal((await send()).status,409,"no second email");
    assert.deepEqual(stripeCalls.map(call=>call.pathname),["/v1/account","/v1/customers","/v1/invoices","/v1/invoiceitems","/v1/invoices/in_fixture/finalize"]);
    assert.equal(stripeCalls[2].body.get("auto_advance"),"false");
    assert.equal(stripeCalls[2].body.get("metadata[cortelis_document]"),doc.id);
    assert.equal(stripeCalls[3].body.get("amount"),"12500");
    assert.equal(stripeCalls[3].body.get("invoice"),invoiceId);
    assert.equal(emails.length,1);
    assert.ok(emails[0].text.includes(hosted));
    assert.equal((await act("recordPayment",{id:doc.id,method:"Check"})).status,409);

    const pay = (patch={}, eventPatch={}, tamper=false) => {
      const event = {id:"evt_fixture",type:"invoice.paid",livemode:true,data:{object:{
        id:invoiceId, customer, livemode:true, status:"paid", currency:"usd", amount_paid:12500, amount_remaining:0,
        metadata:{cortelis_document:doc.id},status_transitions:{paid_at:Math.floor(Date.now()/1000)},...patch,
      }},...eventPatch};
      const raw=JSON.stringify(event), time=Math.floor(Date.now()/1000);
      const mac=createHmac("sha256",signingSecret).update(time+"."+raw).digest("hex");
      return request("/api/webhook/stripe",tamper ? raw+" " : raw,{"Stripe-Signature":`t=${time},v1=${mac}`});
    };
    if (backend === "Sync") {
      assert.equal((await pay()).status,404);
      paymentData = {id:invoiceId,customer,livemode:true,status:"paid",currency:"usd",amount_paid:12500,
        amount_remaining:0,metadata:{cortelis_document:doc.id},status_transitions:{paid_at:Math.floor(Date.now()/1000)}};
      const sync = () => act("syncInvoice",{id:doc.id});
      missingInvoice = true;
      const unavailable = await sync();
      assert.equal(unavailable.status,502);
      assert.match(unavailable.body.error,/made no payment changes/);
      assert.equal((await request("/api/data")).body.documents[0].status,"sent");
      missingInvoice = false;
      for (const patch of [{customer:"wrong"},{amount_paid:1},{livemode:false},{metadata:{}},{status:"open"}]) {
        const valid = paymentData;
        paymentData = {...valid,...patch};
        assert.equal((await sync()).body.paid,false);
        paymentData = valid;
      }
      assert.ok((await Promise.all([sync(),sync()])).every(r=>r.body.paid));
    } else {
      assert.equal((await pay({}, {}, true)).status,400);
      assert.equal((await pay({amount_paid:1})).status,200);
      assert.equal((await pay({customer:"cus_other"})).status,200);
      assert.equal((await pay({}, {livemode:false})).status,200);
      assert.equal((await request("/api/data")).body.documents.length,1);
      const parallel = await Promise.all([pay(),pay()]);
      assert.ok(parallel.every(x=>x.status===200));
    }
    const docs = (await request("/api/data")).body.documents;
    assert.equal(docs.find(d=>d.id===doc.id).status,"paid");
    const [receipt,...duplicates] = docs.filter(d=>d.kind==="receipt");
    assert.equal(duplicates.length,0);
    assert.equal(receipt.invoiceId,doc.id);
    assert.equal(receipt.status,"draft");
    assert.equal(receipt.totalCents,12500);
    assert.equal((await act("saveReceipt",{id:receipt.id,paidOn:receipt.paidOn,method:receipt.method,notes:"Approved note"})).status,200);
  } finally { await new Promise(resolve=>server.close(resolve)); if (db) await db.close(); }
});

test("The webhook stays disabled without complete live configuration", async () => {
  const server=await makePortal({...options,STRIPE_INVOICE_KEY:"rk_test_fixture_only"});
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const result=await fetch("http://127.0.0.1:"+server.address().port+"/api/webhook/stripe",{method:"POST",body:"{}"});
    assert.equal(result.status,404);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});

test("Verify-only mode checks the real-account key without any Stripe write capability", async () => {
  const calls=[];
  const server=await makePortal({...options,STRIPE_INVOICING:"verify",STRIPE_INVOICE_WEBHOOK_SECRET:""},
    async (url,request) => {
      const {hostname,pathname}=new URL(url);
      calls.push([hostname,pathname,request.method]);
      if (hostname==="api.stripe.com" && pathname==="/v1/account" && request.method==="GET")
        return Response.json({id:"acct_fixture",charges_enabled:true,payouts_enabled:false});
      throw new Error("Unexpected provider call");
    });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  try {
    const base="http://127.0.0.1:"+server.address().port;
    const request=(path,data,cookie) => fetch(base+path,{
      method:data ? "POST" : "GET",headers:{"Content-Type":"application/json",...cookie&&{Cookie:cookie}},
      ...data&&{body:JSON.stringify(data)},
    });
    const login=await request("/api/auth/login",{email:ownerEmail,password});
    const cookie=login.headers.get("set-cookie").split(";")[0];
    const data=await (await request("/api/data",null,cookie)).json();
    assert.equal(data.stripeVerificationAvailable,true);
    assert.equal(data.stripeInvoicing,false);
    const anon=await request("/api/action",{action:"checkStripe"});
    assert.equal(anon.status,401);
    const check=await request("/api/action",{action:"checkStripe"},cookie);
    assert.equal(check.status,200);
    assert.deepEqual(await check.json(),{ok:true,account:"acct_fixture",chargesReady:true,payoutsReady:false,paymentsEnabled:false,ready:false});
    assert.equal((await request("/api/webhook/stripe",{})).status,404);
    assert.deepEqual(calls,[["api.stripe.com","/v1/account","GET"]]);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});
