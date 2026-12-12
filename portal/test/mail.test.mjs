import assert from "node:assert/strict";
import test from "node:test";
import { buildMailer } from "../mail.mjs";
import { UserAuthorizationRequiredError, NoValidTokenError } from "@vercel/connect";

const scope = "https://www.googleapis.com/auth/gmail.send";
const env = {
  NODE_ENV:"production", MAIL_TRANSPORT:"gmail",
  GMAIL_FROM:"studio-example@gmail.com", GMAIL_CLIENT_ID:"test-id",
  GMAIL_CLIENT_SECRET:"test-secret", GMAIL_REFRESH_TOKEN:"test-refresh",
  MAIL_REPLY_TO:"requests@example.test",
};
const doc = {
  id:"billing-1", kind:"receipt", number:"REC-00001", invoiceNumber:"INV-00002",
  lines:[{description:"Soins numériques",quantity:2,unitCents:6250}], totalCents:12500,
  due:"2026-12-22", method:"Bank transfer", paidOn:"2026-12-04",
  reference:"1234",notes:"Thank you, café team.",
};
const client = {name:"Le Café",email:"guest@example.test"};
const origin = "https://portal.example.test";
const googleToken = () => Response.json({access_token:"test-access",expires_in:3600,scope});
function checkUncertain(value) {
  return (error) => Boolean(error.uncertain) === value;
}
function decode(raw) {
  const [header, body] = Buffer.from(raw,"base64url").toString().split("\r\n\r\n");
  return {header, body:Buffer.from(body,"base64").toString()};
}

test("Connect authorizes only Gmail send for the fixed studio mailbox; it does not send during authorization", async () => {
  const config={...env,MAIL_TRANSPORT:"gmail-connect",GMAIL_CONNECTOR:"google/cortelis-workspace"};
  const expected={subject:{type:"user",id:"studio-gmail:studio-example@gmail.com"},scopes:[scope]};
  let grants=null, sends=0, apiEnabled=true;
  const agent={
    UserAuthorizationRequiredError,NoValidTokenError,
    async getTokenResponse(uid,params) {
      assert.equal(uid,config.GMAIL_CONNECTOR);
      assert.deepEqual(params,expected);
      if (!grants) throw new UserAuthorizationRequiredError("unauthorized");
      return {token:"short-lived-test-token",metadata:{scope:grants}};
    },
    async startAuthorization(uid,params,{callbackUrl}) {
      assert.equal(uid,config.GMAIL_CONNECTOR);
      assert.deepEqual(params,expected);
      assert.equal(callbackUrl,origin+"/owner#inbox");
      return {url:"https://connect.vercel.com/authorize?request=test"};
    },
  };
  const mailer=buildMailer(config,async(url,req)=>{
    assert.equal(url,"https://gmail.googleapis.com/gmail/v1/users/studio-example%40gmail.com/messages/send");
    assert.equal(req.headers.Authorization,"Bearer short-lived-test-token");
    if (req.body === "{}") {
      return apiEnabled
        ? Response.json({error:{status:"INVALID_ARGUMENT"}},{status:400})
        : Response.json({error:{details:[{reason:"SERVICE_DISABLED"}],message:"never expose this"}},{status:403});
    }
    ++sends;
    return Response.json({id:"ready"});
  },agent);
  assert.deepEqual(await mailer.gmailAuthorization(origin),{connected:false,authorizationUrl:"https://connect.vercel.com/authorize?request=test"});
  await assert.rejects(mailer.send(doc,client,origin),/Gmail is not ready/);
  grants=scope+" https://www.googleapis.com/auth/gmail.readonly";
  await assert.rejects(mailer.gmailAuthorization(origin),/only the send permission/);
  await assert.rejects(mailer.send(doc,client,origin),/Gmail is not ready/);
  assert.equal(sends,0);
  grants=scope;
  apiEnabled=false;
  await assert.rejects(mailer.gmailAuthorization(origin),/Enable Gmail API/);
  assert.equal(sends,0);
  apiEnabled=true;
  assert.deepEqual(await mailer.gmailAuthorization(origin),{connected:true});
  assert.equal(sends,0);
  assert.deepEqual(await mailer.send(doc,client,origin),{id:"ready"});
  assert.equal(sends,1);
});

test("Gmail uses only token refresh and addressed send; receipt data and identity survive MIME", async () => {
  const calls = [];
  const mailer = buildMailer(env, async (url, init) => {
    calls.push({url,init});
    if (url === "https://oauth2.googleapis.com/token") return googleToken();
    return Response.json({id:"provider-id"});
  });
  assert.equal(mailer.transport,"gmail");
  assert.equal(mailer.mode,"live");
  assert.deepEqual(await mailer.send(doc,client,origin),{id:"provider-id"});
  assert.deepEqual(await mailer.reply("client@example.test",{
    subject:"Bonjour\r\nBcc: bad@example.test",emailMessageId:"<message@example.test>",
  },"Reply body","idempotency-key-not-claimed"),{id:"provider-id"});
  assert.deepEqual(calls.map(c=>c.url),[
    "https://oauth2.googleapis.com/token",
    "https://gmail.googleapis.com/gmail/v1/users/studio-example%40gmail.com/messages/send",
    "https://gmail.googleapis.com/gmail/v1/users/studio-example%40gmail.com/messages/send",
  ]);
  assert.ok(calls.every(c=>c.init.method==="POST"));
  assert.deepEqual(Object.fromEntries(calls[0].init.body),{
    grant_type:"refresh_token",client_id:"test-id",client_secret:"test-secret",refresh_token:"test-refresh",
  });
  assert.equal(calls[1].init.headers.Authorization,"Bearer test-access");
  assert.equal(calls[1].init.headers["Idempotency-Key"],undefined);
  const {header,body} = decode(JSON.parse(calls[1].init.body).raw);
  assert.match(header,/^From: Flourish Web Studio <studio-example@gmail\.com>\r?$/m);
  assert.match(header,/^To: guest@example\.test\r?$/m);
  assert.match(header,/^Reply-To: requests@example\.test\r?$/m);
  assert.match(header,/charset="UTF-8"/);
  assert.match(body,/Le Café/);
  assert.match(body,/2 × Soins numériques/);
  assert.match(body,/Paid on: 2026-12-04/);
  assert.match(body,/Payment method: Bank transfer/);
  assert.match(body,/Original invoice: INV-00002/);
  assert.match(body,/Payment reference: 1234/);
  assert.match(body,/Notes: Thank you, café team\./);
  assert.match(body,/https:\/\/portal\.example\.test\/document\/billing-1/);
  const reply = decode(JSON.parse(calls[2].init.body).raw);
  assert.match(reply.header,/In-Reply-To: <message@example\.test>/);
  assert.match(reply.header,/References: <message@example\.test>/);
  assert.doesNotMatch(reply.header,/^Bcc:/m);
  assert.equal(reply.body,"Reply body");
});

test("classify Gmail send acceptance without retrying", async (ctx) => {
  const cases = [
    ["network loss", () => { throw new TypeError("fetch failed"); }, true],
    ["provider timeout", () => { throw new DOMException("timed out","TimeoutError"); }, true],
    ["5xx", () => new Response(null,{status:503}), true],
    ["success without ID", () => Response.json({threadId:"x"}), true],
    ["malformed success", () => new Response("<html>not JSON</html>"), true],
    ["explicit 4xx", () => Response.json({error:"invalid"}, {status:400}), false],
    ["rate limited", () => new Response(null,{status:429}), false],
  ];
  for (const [name, outcome, uncertain] of cases) {
    await ctx.test(name, async () => {
      let submitted = 0;
      const mailer = buildMailer(env, async (url) => {
        if (url.includes("oauth2")) return googleToken();
        ++submitted;
        return outcome();
      });
      await assert.rejects(mailer.send(doc,client,origin),checkUncertain(uncertain));
      assert.equal(submitted,1);
    });
  }
});

test("OAuth and validation failures never submit mail or flag unknown acceptance", async () => {
  for (const outcome of [
    () => new Response(null,{status:503}),
    () => {throw new Error("network error")},
    () => Response.json({access_token:"token-with-too-much-access",scope:scope+" https://mail.google.com/"}),
  ]) {
    const urls = [];
    const mailer = buildMailer(env,async(url)=>{urls.push(url);return outcome()});
    await assert.rejects(mailer.send(doc,client,origin),checkUncertain(false));
    assert.deepEqual(urls,["https://oauth2.googleapis.com/token"]);
  }
  const never = async () => {assert.fail("An invalid recipient must not call Google");};
  const mailer = buildMailer(env,never);
  await assert.rejects(mailer.send(doc,{...client,email:"guest@example.test\r\nBcc: copy@example.test"},origin),/one email address/);
  assert.throws(()=>buildMailer({...env,MAIL_REPLY_TO:"a@example.test,b@example.test"},never),/MAIL_REPLY_TO/);
  assert.throws(()=>buildMailer({...env,GMAIL_FROM:"a@example.test\r\nBcc: b@example.test"},never),/GMAIL_FROM/);
});

test("explicit Gmail selection never falls back to Resend, but permits configured Resend intake", async () => {
  const calls=[];
  const fetcher=async (url,init)=>{
    calls.push({url,init});
    return Response.json({id:"inbound"});
  };
  const mixed={...env,RESEND_API_KEY:"test-resend",MAIL_FROM:"Cortelis <sender@example.test>"};
  const mailer = buildMailer(mixed,fetcher);
  assert.deepEqual(await mailer.receive("some/id"),{id:"inbound"});
  assert.equal(calls[0].url,"https://api.resend.com/emails/receiving/some%2Fid");
  assert.equal(calls[0].init.headers.Authorization,"Bearer test-resend");
  const incomplete = buildMailer({...mixed,GMAIL_CLIENT_SECRET:""},fetcher);
  assert.equal(incomplete.mode,"disabled");
  assert.equal(incomplete.transport,"none");
  await assert.rejects(incomplete.send(doc,client,origin), /verified sender/);
  assert.equal(calls.length,1);
});

test("Resend continues to use its original send route and idempotency plus Reply-To", async () => {
  const calls = [];
  const mailer = buildMailer({
    RESEND_API_KEY:"test-resend", MAIL_FROM:"Cortelis <sender@example.test>", MAIL_REPLY_TO:"reply@example.test",
  }, async (url,init) => {
    calls.push({url,init});
    return Response.json({id:"resend-id"});
  });
  assert.equal(mailer.transport,"resend");
  assert.equal(mailer.mode,"live");
  assert.deepEqual(await mailer.send({...doc,kind:"invoice"},client,origin,"Pay by bank transfer."),{id:"resend-id"});
  assert.equal(calls[0].url,"https://api.resend.com/emails");
  assert.equal(calls[0].init.headers["Idempotency-Key"],"cortelis-document/billing-1");
  const body=JSON.parse(calls[0].init.body);
  assert.equal(body.from,"Cortelis <sender@example.test>");
  assert.equal(body.reply_to,"reply@example.test");
  assert.match(body.text,/Due: 2026-12-22/);
  assert.match(body.text,/Pay by bank transfer\./);
  assert.doesNotMatch(body.text,/1234|Paid on:/);
});
