import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";
import { readFileSync } from "node:fs";
import { openPortalStorage } from "./portal-storage.mjs";
import { buildMailer, GmailSetupError } from "./mail.mjs";
import { documentHtml } from "./documents.mjs";
import { buildStripe } from "./stripe-invoicing.mjs";
import { checklistOptions } from "./checklists.mjs";
import { googleOwnerAuth } from "./google-auth.mjs";

const derive = promisify(scrypt);
const DAY = 86400000;
const DEMO_PASSWORD = "Cortelis-sample-2026";
const now = () => new Date().toISOString();
// Record actual completion day in studio time. Older completed tasks have no reliable date.
const studioDate = () => new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Denver",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const hash = value => createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const values = {
  ticket: ["open","inProgress","waiting","review","published","closed"], task: ["todo","doing","done"],
  appointment:["confirmed","declined","canceled"], client:["active","paused"]
};

function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function str(value, max, label, required = true) {
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || value.length > max || (required && !value.trim()))
    fail(400, `${label} ${required ? "is required and" : ""} must be at most ${max} characters.`.replace("and  ", "and "));
  return value.trim();
}
function option(v, items) { if (!items.includes(v)) fail(400,"Choose a valid status."); return v; }
function email(value) {
  const v = str(value,254,"Email").toLowerCase();
  if (!emailPattern.test(v)) fail(400,"Enter a valid email address.");
  return v;
}
function date(value, label, required = false) {
  const v = str(value,10,label,required);
  if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) ||
      new Date(v).toISOString().slice(0,10) !== v)) fail(400,`Enter a valid ${label.toLowerCase()}.`);
  return v;
}
function website(value) {
  const v = str(value,500,"Website",false);
  if (!v) return "";
  let url;
  try { url = new URL(v.includes("://") ? v : "https://" + v); } catch { fail(400,"Enter a valid website URL."); }
  if (!["http:","https:"].includes(url.protocol) || url.username || url.password)
    fail(400,"Use an HTTP or HTTPS website URL.");
  return url.href;
}
function password(value) {
  if (typeof value !== "string" || value.length < 12 || value.length > 128)
    fail(400,"Use a password with 12 to 128 characters.");
  return value;
}
async function hashedPassword(value) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await derive(value,salt,64)).toString("hex");
}
async function correctPassword(value, stored) {
  const [salt,digest] = (stored || "b1e85aa03113b058ac5fa329ebd31a18:"+"0".repeat(128)).split(":");
  const actual = await derive(value,salt,64);
  return timingSafeEqual(actual,Buffer.from(digest,"hex")) && Boolean(stored);
}
function exposed(user) {
  return { id:user.id, role:user.role, email:user.email, name:user.name };
}

async function rawBody(req) {
  const parts = [];
  let length = 0;
  // Always cap the raw body, including inbound webhooks.
  for await (const part of req) {
    length += part.length;
    if (length > 100_000) fail(413,"Request too large.");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}
async function jsonBody(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") fail(415,"Send JSON.");
  const raw = await rawBody(req);
  let body;
  try { body = JSON.parse(raw); } catch { fail(400,"Invalid JSON."); }
  if (!body || typeof body !== "object" || Array.isArray(body)) fail(400,"Expected a JSON object.");
  return body;
}
// Explicit asset paths let the Vercel build include these files in its bundle.
const assets = new Map([
  ["cortelis-mark.webp", readFileSync(new URL("./public/cortelis-mark.webp",import.meta.url))],
  ["owner.html", readFileSync(new URL("./public/owner.html",import.meta.url))],
  ["owner.js", readFileSync(new URL("./public/owner.js",import.meta.url))],
  ["owner.css", readFileSync(new URL("./public/owner.css",import.meta.url))],
  ["client.html", readFileSync(new URL("./public/client.html",import.meta.url))],
  ["client.js", readFileSync(new URL("./public/client.js",import.meta.url))],
  ["client.css", readFileSync(new URL("./public/client.css",import.meta.url))],
  ["login.html", readFileSync(new URL("./public/login.html",import.meta.url))],
  ["login.js", readFileSync(new URL("./public/login.js",import.meta.url))],
  ["login.css", readFileSync(new URL("./public/login.css",import.meta.url))],
  ["print.js", readFileSync(new URL("./public/print.js",import.meta.url))],
  ["print.css", readFileSync(new URL("./public/print.css",import.meta.url))],
]);
const assetTypes = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".webp":"image/webp", ".css":"text/css; charset=utf-8" };
const asset = name => assets.get(name);

export async function makePortalHandler(env = process.env, fetcher = fetch, {pool,connect} = {}) {
  const production = env.NODE_ENV === "production";
  const port = Number(env.PORT || 4317);
  const origin = new URL(env.PORTAL_ORIGIN || `http://localhost:${port}`).origin;
  const clientOnly = env.PORTAL_SURFACE === "client";
  if (env.PORTAL_SURFACE && !["workspace","client"].includes(env.PORTAL_SURFACE))
    throw new Error("Unrecognized portal surface.");
  const google = googleOwnerAuth(env,origin,fetcher);
  const clientOrigin = env.PORTAL_CLIENT_ORIGIN ? new URL(env.PORTAL_CLIENT_ORIGIN).origin : origin;
  const workspaceOnly = !clientOnly && clientOrigin !== origin;
  if (production && env.PORTAL_CLIENT_ORIGIN && !clientOrigin.startsWith("https://"))
    throw new Error("The customer origin must use HTTPS.");
  if (clientOnly && (env.PORTAL_DEMO === "1" || env.OWNER_PASSWORD || env.OWNER_LOGIN_EMAIL ||
      env.GOOGLE_LOGIN_CLIENT_ID || env.GOOGLE_LOGIN_CLIENT_SECRET ||
      env.STRIPE_INVOICE_KEY || env.STRIPE_INVOICE_WEBHOOK_SECRET || env.GMAIL_CONNECTOR ||
      env.GMAIL_REFRESH_TOKEN || env.RESEND_API_KEY || env.RESEND_WEBHOOK_SECRET))
    throw new Error("Client deployments cannot use owner bootstrap, payment, or mail credentials.");
  const allowedClientAssets = new Set(["cortelis-mark.webp","login.js","login.css","client.js","client.css","print.js","print.css"]);
  const clientActions = new Set(["newTicket","reply","requestAppointment","decideReview"]);
  if (env.VERCEL === "1" && (!env.DATABASE_URL || env.PORTAL_DEMO === "1"))
    throw new Error("Vercel requires DATABASE_URL and demo mode off.");
  if (production && (!env.PORTAL_ORIGIN || !origin.startsWith("https://") || (!env.DATABASE_URL && !pool &&
      (!env.PORTAL_DB_PATH || env.PORTAL_DB_PATH === ":memory:")) || env.PORTAL_DEMO === "1"))
    throw new Error("Production requires PORTAL_ORIGIN with HTTPS, persistent storage, and demo mode off.");
  const store = await openPortalStorage(env,pool);
  const { db, get, list, put, transaction, next, limited } = store;
  const mailer = buildMailer(clientOnly ? {MAIL_TRANSPORT:"disabled"} : env,fetcher,connect);
  const stripeConfig = clientOnly ? null : buildStripe(env,fetcher);
  const stripe = ["live","sync"].includes(stripeConfig?.mode) ? stripeConfig : null;
  const issuer = { name:env.BUSINESS_NAME || "Flourish Web Studio", email:env.BUSINESS_EMAIL || "", address:env.BUSINESS_ADDRESS || "",
    instructions:env.PAYMENT_INSTRUCTIONS || "" };

  try {
    const existingOwner = (await db.get("SELECT email,password FROM users WHERE role='owner'"));
    // Any live mail settings require a private owner. In particular, adding
    // provider secrets to the hosted sample project must not enable its inbox.
    const liveMailRequested = production && Boolean(
      env.MAIL_TRANSPORT === "gmail" || env.MAIL_TRANSPORT === "gmail-connect" || env.MAIL_TRANSPORT === "resend" ||
      (env.RESEND_API_KEY && env.MAIL_FROM) || env.RESEND_WEBHOOK_SECRET
    );
    if (liveMailRequested || stripeConfig) {
      const ownerAddress = existingOwner?.email || env.OWNER_EMAIL;
      const sampleAddress = !ownerAddress || /@(?:[^@]+\.)?(?:example\.com|example\.net|example\.org)$|\.(?:test|invalid|example|localhost)$/i.test(ownerAddress.trim());
      const samplePassword = existingOwner
        ? await correctPassword(DEMO_PASSWORD,existingOwner.password)
        : env.OWNER_PASSWORD === DEMO_PASSWORD;
      if (sampleAddress || samplePassword) {
        throw new Error(stripeConfig ? "Live payments cannot be enabled with a demo owner." : "Real mail cannot be enabled with a demo owner.");
      }
    }
    if (!existingOwner && env.OWNER_EMAIL && env.OWNER_PASSWORD) {
      (await db.run("INSERT INTO users VALUES (?,?,?,'owner',NULL,?) ON CONFLICT DO NOTHING",randomUUID(),email(env.OWNER_EMAIL),
        env.OWNER_NAME || "Studio owner",await hashedPassword(password(env.OWNER_PASSWORD))));
    }
    // Explicit production-only account migration. Preserve the owner ID, password,
    // and sessions. Never overwrite a client account or create another owner.
    if (production && !clientOnly && env.OWNER_LOGIN_EMAIL) {
      const target = email(env.OWNER_LOGIN_EMAIL);
      await transaction(async () => {
        const current = await db.get("SELECT id,email FROM users WHERE role='owner'");
        if (!current || current.email === target) return;
        if (await db.get("SELECT id FROM users WHERE email=?",target))
          throw new Error("The requested owner login email already belongs to another user.");
        await db.run("UPDATE users SET email=? WHERE id=? AND role='owner'",target,current.id);
      });
    }
    if (production && !clientOnly && !(await db.get("SELECT id FROM users WHERE role='owner'"))) throw new Error("Set bootstrap owner credentials for the first start.");

    if (env.PORTAL_DEMO === "1") await seedDemo();
  } catch (error) {
    await store.close().catch(()=>{});
    throw error;
  }
  async function seedDemo() {
    if ((await db.get("SELECT id FROM users WHERE role='owner'")) || (await list("clients")).length) return;
    const pw = await hashedPassword(DEMO_PASSWORD);
    (await transaction(async () => {
      if (await db.get("SELECT id FROM users WHERE role='owner'")) return;
      (await db.run("INSERT INTO users VALUES (?,?,?,'owner',NULL,?)",randomUUID(),"owner@example.test","Flourish Web Studio",pw));
      const client = (await put("clients",{name:"Juniper & Gravel",email:"juniper@example.test",website:"https://example.test/",plan:"Monthly website care",status:"active"}));
      (await db.run("INSERT INTO users VALUES (?,?,?,'client',?,?)",randomUUID(),client.email,client.name,client.id,pw));
      (await put("clients",{name:"Red Rim Roofing",email:"redrim@example.test",website:"",plan:"Site launch",status:"active"}));
      const ticket = (await put("tickets",{clientId:client.id,subject:"Can we add a spring cleanup page?",body:"We’re getting more inquiries for spring cleanups. Could we give that service its own page before the season starts?",status:"open",source:"portal",from:client.email}));
      (await put("messages",{clientId:client.id,ticketId:ticket.id,body:"Yes. A short service description and two recent photos would get us started.",author:"Flourish Web Studio",internal:false}));
      (await put("tickets",{clientId:null,subject:"Website care pricing",body:"Hi! Do you offer monthly updates for an existing site?",status:"open",source:"email",from:"lead@example.test"}));
      (await put("tasks",{clientId:client.id,title:"Review homepage hero photos",due:"",status:"doing"}));
      (await put("tasks",{clientId:client.id,title:"Check broken links",due:"",status:"done"}));
      (await put("appointments",{clientId:client.id,title:"Spring content check-in",preferred:"Next Tuesday after 2 p.m. Mountain Time",notes:"Could we review spring cleanup photos?",status:"requested"}));
      const n = `INV-${String((await next("invoice"))).padStart(5,"0")}`;
      const invoice = (await put("documents",{clientId:client.id,kind:"invoice",number:n,status:"paid",lines:[{description:"Monthly website care",quantity:1,unitCents:12500}],totalCents:12500,due:"",issuedAt:now(),clientSnapshot:{name:client.name,email:client.email}}));
      (await put("documents",{...invoice,id:randomUUID(),kind:"receipt",number:`REC-${String((await next("receipt"))).padStart(5,"0")}`,invoiceId:invoice.id,invoiceNumber:n,method:"Bank transfer",status:"sent"}));
    }));
  }
  const cookieName = clientOnly ? "cortelis_client_session" : "cortelis_session";
  // An owner session uses the old namespace. Customer-facing deployments
  // never accept an owner session, even if sent a copied cookie.
  const sessionDigest = value => hash(clientOnly ? "client:" + value : value);
  const loginScope = clientOnly ? "client-" : "";
  const roleAllowed = user => !!user && (!clientOnly || user.role === "client") &&
    (!workspaceOnly || user.role === "owner");
  function sessionCookie(res, value, age) {
    const cookie = `${cookieName}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${production ? "; Secure" : ""}`;
    const previous = res.getHeader("Set-Cookie");
    res.setHeader("Set-Cookie",previous ? [...(Array.isArray(previous) ? previous : [previous]),cookie] : cookie);
  }
  function sessionToken(req) {
    return (req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + cookieName + "=([A-Za-z0-9_-]{43})(?:;|$)"))?.[1];
  }
  async function getUser(req) {
    const value = sessionToken(req);
    if (!value) return null;
    const user = (await db.get("SELECT u.* FROM sessions s JOIN users u ON u.id=s.userId WHERE s.token=? AND s.expires>?",sessionDigest(value), Date.now()));
    if (!roleAllowed(user)) return null;
    if (user.role === "client" && (await get("clients",user.clientId))?.status !== "active") return null;
    return user;
  }
  async function startSession(req,res,user) {
    const previous = sessionToken(req);
    if (previous) (await db.run("DELETE FROM sessions WHERE token=?",sessionDigest(previous)));
    (await db.run("DELETE FROM sessions WHERE expires<?",Date.now()));
    const value = token();
    (await db.run("INSERT INTO sessions VALUES (?,?,?)",sessionDigest(value),user.id,Date.now()+7*DAY));
    sessionCookie(res,value,7*DAY/1000);
    return { user:exposed(user) };
  }
  function owner(user) { if (user.role !== "owner") fail(403,"Only the studio owner can do that."); }
  function clientUser(user) { if (user.role !== "client") fail(403,"Use a client account for this action."); }
  async function requireRecord(kind,id,user) {
    if (typeof id !== "string" || id.length > 128) fail(404,"Not found.");
    const row = (await get(kind,id));
    if (!row || (user?.role === "client" && row.clientId !== user.clientId)) fail(404,"Not found.");
    return row;
  }
  async function scoped(user) {
    if (user.role === "owner") {
      // The owner sees access readiness, never invitation codes, hashes or passwords.
      const [clients,accessRows] = await Promise.all([list("clients"),db.all(`
        SELECT r.id, u.id IS NOT NULL AS has_login, i.expires
        FROM records r
        LEFT JOIN users u ON u.clientId=r.id AND u.role='client'
        LEFT JOIN invites i ON i.clientId=r.id
        WHERE r.kind='clients'`)]);
      const byId = new Map(accessRows.map(row=>[row.id,row]));
      const time=Date.now();
      const withAccess = clients.map(c=>{
        const row=byId.get(c.id);
        const expires=Number(row?.expires || 0);
        const signIn = c.status === "paused" ? "paused" : row?.has_login ? "ready" :
          expires>time ? "pending" : expires ? "expired" : "notSetup";
        return {...c,portalAccess:{signIn,expiresAt:expires>time && signIn!=="paused" ? new Date(expires).toISOString() : null}};
      });
      return Object.fromEntries([...(await Promise.all(["tickets","messages","tasks","appointments","documents","careReports","extraWork","agreements","careCloseouts"].map(async k=>[k,await list(k)]))),["clients",withAccess],["checklistOptions",checklistOptions(studioDate())],["mailMode",mailer.mode],["gmailConnectAvailable",Boolean(mailer.gmailAuthorization)],["stripeInvoicing",Boolean(stripe)],["stripeVerificationAvailable",Boolean(stripeConfig)],["stripeDashboardAccount",stripe ? env.STRIPE_INVOICE_ACCOUNT : null]]);
    }
    const docs = (await list("documents",user.clientId)).filter(d => ["sent","paid"].includes(d.status) || (d.kind === "receipt" && d.status === "ready")).map(({ mailId,clientSnapshot,deliveryHold,deliveryAttemptAt,stripeStartedAt,stripeCustomerId,stripeInvoiceId,voidRequest,voidedAt,voidedBy,replacementId,replacesInvoiceNumber,replacesInvoiceId,extraWorkId,agreementId,...doc })=>({...doc,paymentPaused:Boolean(voidRequest)}));
    const tickets = (await list("tickets",user.clientId));
    const {id,name,email,website,plan,status} = await get("clients",user.clientId) || {};
    return {
      clients: [{id,name,email,website,plan,status}],
      // Intake emails remain private, even if assigned for owner organization.
      tickets: tickets.filter(t=>t.source==="portal"),
      messages: (await list("messages",user.clientId)).filter(m=>!m.internal && tickets.some(t=>t.id===m.ticketId && t.source==="portal")),
      tasks:[], careReports:(await list("careReports",user.clientId)).filter(report=>report.publishedAt), appointments:(await list("appointments",user.clientId)), documents:docs
    };
  }
  // Called inside the client-create transaction so onboarding either saves
  // all selected pieces or leaves the workspace unchanged.
  async function makeInvite(c) {
    if (c.status !== "active") fail(409,"Activate the client before creating an invite.");
    const code = token();
    (await db.run("INSERT INTO invites VALUES (?,?,?) ON CONFLICT(clientId) DO UPDATE SET token=excluded.token,expires=excluded.expires",hash(code),c.id,Date.now()+3*DAY));
    return clientOrigin + "/activate#token=" + code;
  }
  async function addChecklist(clientId, template, expectedKeys) {
    if (template === undefined || template === "") return 0;
    const selected = checklistOptions(studioDate()).find(choice=>choice.key===template);
    if (!selected) fail(400,"Choose a valid starter checklist.");
    const present = new Set((await list("tasks",clientId)).map(task=>task.templateKey));
    const missing = selected.items.filter(item=>!present.has(item.templateKey));
    // Reject a stale reviewed preview (including month rollover or a removed
    // task). Older callers without a preview still use idempotent additions.
    if (expectedKeys !== undefined && (!Array.isArray(expectedKeys) ||
        JSON.stringify([...expectedKeys].sort())!==JSON.stringify(missing.map(item=>item.templateKey).sort())))
      fail(409,"The checklist preview changed. Review the refreshed tasks before adding them.");
    for (const item of missing) await put("tasks",{clientId,...item,due:"",status:"todo"});
    return missing.length;
  }
  async function publishReceipt(d) {
    if (d.kind !== "receipt" || d.status !== "draft") fail(409,"Only a receipt draft can be published.");
    return (await put("documents",{...d,status:"ready",issuedAt:now()}));
  }
  // Shared receipt workflow. Call inside a storage transaction so duplicate
  // payment notifications cannot create a second receipt.
  async function settleInvoice(d, paidOn, method, reference = "") {
    const invoice = await put("documents",{...d,status:"paid",paidOn,voidRequest:null,issuedAt:d.issuedAt || now()});
    const receipt = await put("documents",{clientId:d.clientId,kind:"receipt",
      number:`REC-${String((await next("receipt"))).padStart(5,"0")}`,status:"draft",
      lines:d.lines,totalCents:d.totalCents,issuedAt:null,paidOn,method,notes:"",reference,
      invoiceId:d.id,invoiceNumber:d.number,clientSnapshot:d.clientSnapshot});
    return {invoice,receipt};
  }

  // The webhook and the owner refresh share one atomic settlement check.
  async function applyStripePayment(docId,payment) {
    if (payment.metadata?.cortelis_document !== docId) return false;
    return transaction(async () => {
      const d = await get("documents",docId);
      if (!d || d.kind !== "invoice" || !d.stripeStartedAt) return;
      // Retry if the event beat the first write. Never use a browser
      // redirect or client-supplied status as evidence of payment.
      if (!d.stripeInvoiceId) fail(409,"Awaiting invoice registration.");
      if (payment.id !== d.stripeInvoiceId || payment.customer !== d.stripeCustomerId ||
          payment.livemode !== true || payment.status !== "paid" || payment.currency !== "usd" ||
          payment.amount_paid !== d.totalCents || payment.amount_remaining !== 0 || ["paid","void"].includes(d.status)) return;
      const paidAt = new Date(Number(payment.status_transitions?.paid_at) * 1000);
      if (!Number.isFinite(paidAt.getTime()) || paidAt.getTime() <= 0) fail(409,"Missing Stripe payment date.");
      const paidOn = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Denver",year:"numeric",month:"2-digit",day:"2-digit"}).format(paidAt);
      await settleInvoice(d,paidOn,"Recorded in Stripe",payment.id);
      return true;
    });
  }

  async function draftToSent(doc) {
    if (doc.kind !== "invoice" || doc.status !== "draft") fail(409,"Only draft invoices can be published.");
    return (await put("documents",{...doc,status:"sent",issuedAt:now()}));
  }
  async function act(body,user) {
    switch (body.action) {
      case "saveClient": {
        owner(user);
        // This is a deliberate owner handoff, not lead conversion on receipt.
        const source = body.sourceInquiryId === undefined ? null : await requireRecord("tickets",body.sourceInquiryId);
        if (source && (!source.manualInquiry || source.source!=="email" || source.clientId || body.id || body.createInvite===true))
          fail(409,"Use an unlinked website inquiry to create a client without portal access.");
        const old = body.id ? (await requireRecord("clients",body.id)) : {};
        const address = email(body.email);
        const account = (await db.get("SELECT * FROM users WHERE email=?",address));
        if ((account && (account.role === "owner" || account.clientId !== old.id)) || (await list("clients")).some(c=>c.email===address && c.id!==old.id))
          fail(409,"That email already belongs to another account.");
        const fields = {name:str(body.name,120,"Name"),email:address,website:website(body.website),
          plan:str(body.plan,160,"Plan",false),status:option(body.status,values.client)};
        return (await transaction(async () => {
          const saved = (await put("clients",{...old,...fields}));
          if (old.id) {
            const login = (await db.get("SELECT id FROM users WHERE clientId=?",old.id));
            if (old.email !== address || fields.status === "paused") {
              (await db.run("DELETE FROM invites WHERE clientId=?",old.id));
              if (login) (await db.run("DELETE FROM sessions WHERE userId=?",login.id));
            }
            if (login && old.email === address) (await db.run("UPDATE users SET name=? WHERE id=?",fields.name,login.id));
            if (login && old.email !== address) (await db.run("DELETE FROM users WHERE id=?",login.id));
          }
          if (source) await put("tickets",{...source,clientId:saved.id});
          const added = (await addChecklist(saved.id,body.template,body.expectedTemplateKeys));
          const url = body.createInvite === true ? (await makeInvite(saved)) : undefined;
          return { client:saved, added, ...(source ? {inquiryLinked:true} : {}), ...(url ? {url} : {}) };
        }));
      }
      case "invite": {
        owner(user);
        return {url:(await makeInvite((await requireRecord("clients",body.clientId))))};
      }
      case "applyChecklist": {
        owner(user);
        const c = (await requireRecord("clients",body.clientId));
        return (await transaction(async ()=>({added:(await addChecklist(c.id,body.template,body.expectedTemplateKeys))})));
      }
      case "taskFromTicket": {
        owner(user);
        const t = (await requireRecord("tickets",body.id));
        if (!t.clientId) fail(409,"Assign this request to a client first.");
        // Derive the client from the saved ticket, never from form input.
        // Copy only the title explicitly reviewed by the owner, not the thread.
        return (await transaction(async () => {
          const existing = (await list("tasks",t.clientId)).find(task=>task.sourceTicketId===t.id);
          if (existing) return {task:existing,created:false};
          return {task:(await put("tasks",{clientId:t.clientId,sourceTicketId:t.id,
            title:str(body.title,180,"Task"),due:date(body.due,"Due date"),status:"todo"})),created:true};
        }));
      }
      case "saveTask": {
        owner(user);
        const old = body.id ? (await requireRecord("tasks",body.id)) : {};
        const c = (await requireRecord("clients",body.clientId));
        if ((old.sourceTicketId || old.sourceCareCloseoutId) && old.clientId !== c.id) fail(409,"A linked task must stay with that client.");
        const provenance = old.clientId && old.clientId !== c.id ? {templateKey:null,checklist:null} : {};
        const status = option(body.status,values.task);
        const completedOn = status !== "done" ? null : old.status === "done" ? (old.clientId === c.id ? old.completedOn || null : null) : studioDate();
        return { task:(await put("tasks",{...old,...provenance,clientId:c.id,title:str(body.title,180,"Task"),due:date(body.due,"Due date"),status,completedOn})) };
      }
      case "taskStatus": {
        owner(user);
        const t = (await requireRecord("tasks",body.id));
        const status = option(body.status,values.task);
        const completedOn = status !== "done" ? null : t.status === "done" ? t.completedOn || null : studioDate();
        return {task:(await put("tasks",{...t,status,completedOn}))};
      }
      case "deleteTask": {
        owner(user);
        const t = (await requireRecord("tasks",body.id));
        (await db.run("DELETE FROM records WHERE kind='tasks' AND id=?",t.id));
        return {};
      }
      case "publishCareReport": {
        owner(user);
        const client = await requireRecord("clients",body.id);
        const month = str(body.month,7,"Reporting month");
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month > studioDate().slice(0,7))
          fail(400,"Choose a current or past reporting month.");
        const summary = str(body.summary,6000,"Work completed");
        const nextSteps = str(body.nextSteps,2500,"Next steps",false);
        return await transaction(async () => {
          const existing = (await list("careReports",client.id)).find(report=>report.month===month);
          // A new report must never silently overwrite a previously published month.
          // Legacy records have no revision; the first deliberate edit assigns one.
          if (existing && (body.reportId !== existing.id || String(body.reportRevision || "") !== String(existing.revision || "")))
            fail(409,"This month already has a summary or it changed since you opened it. Copy your draft, cancel and reopen Edit summary before publishing.");
          if (!existing && body.reportId) fail(409,"That summary is no longer current. Copy your draft and reopen the client’s summaries.");
          return {report:await put("careReports",{
            ...existing, clientId:client.id, month, summary, nextSteps,revision:randomUUID(),
            publishedAt:existing?.publishedAt || now()
          })};
        });
      }
      case "logInquiry": {
        owner(user);
        const from = email(body.from);
        const subject = str(body.subject,160,"Subject");
        const details = str(body.body,6000,"Inquiry details").replace(/\r\n/g,"\n");
        const nextStep = str(body.nextStep,160,"Next action",false);
        // Reuse the private email ticket path without connecting or sending mail.
        // A repeated paste reopens the existing record instead of overwriting it.
        return await transaction(async () => {
          const existing = (await list("tickets")).find(t=>t.manualInquiry && t.from===from &&
            t.subject===subject && t.body===details);
          if (existing) return {ticket:existing,created:false};
          return {ticket:await put("tickets",{clientId:null,from,subject,body:details,status:"open",
            source:"email",manualInquiry:true,nextStep}),created:true};
        });
      }
      case "saveInquiryNextStep": {
        owner(user);
        return await transaction(async () => {
          const t = await requireRecord("tickets",body.id);
          if (!t.manualInquiry) fail(409,"This is not a manually logged inquiry.");
          return {ticket:await put("tickets",{...t,nextStep:str(body.nextStep,160,"Next action",false)})};
        });
      }
      case "newTicket": {
        clientUser(user);
        // A care question belongs to an existing published report for the signed-in
        // client. Derive the subject and month from that record, not caller input.
        // The question is still a normal support conversation, never a report edit.
        if (body.careReportId !== undefined) {
          const report = await requireRecord("careReports",body.careReportId,user);
          if (!report.publishedAt) fail(404,"Not found.");
          const details = str(body.body,6000,"Your question or update");
          const questionId = str(body.careQuestionId,128,"Question reference");
          // The tab retains this reference across a failed response, so retrying
          // the exact same question can recover the original conversation.
          const existing = (await list("tickets",user.clientId)).find(t=>t.source==="portal" &&
            t.careReportId===report.id && t.careQuestionId===questionId);
          if (existing) {
            if (existing.body!==details) fail(409,"This question was already saved. Open its conversation to add new details.");
            return {ticket:existing,created:false};
          }
          return {ticket:await put("tickets",{
            clientId:user.clientId, careReportId:report.id,careReportMonth:report.month,careQuestionId:questionId,
            subject:"Care summary: "+report.month, body:details,category:"question",
            page:null, requestedBy:null,status:"open",source:"portal",from:user.email
          }),created:true};
        }
        const fields = {
          subject:str(body.subject,160,"Subject"), body:str(body.body,6000,"Details"),
          category:option(body.category ?? "question", ["content","broken","question"]),
          page:website(body.page), requestedBy:date(body.requestedBy,"Requested date")
        };
        // An optional per-tab reference makes an uncertain response safe to
        // retry. The dispatcher holds the storage transaction, and references
        // are scoped to the authenticated client, not supplied client IDs.
        const requestReference = body.requestReference === undefined ? "" : str(body.requestReference,128,"Request reference");
        if (requestReference) {
          const existing=(await list("tickets",user.clientId)).find(t=>t.source==="portal" && !t.careReportId && t.requestReference===requestReference);
          if (existing) {
            if (!Object.keys(fields).every(key=>existing[key]===fields[key]))
              fail(409,"This request reference already has different saved details. Review your requests before sending a separate one.");
            return {ticket:existing,created:false};
          }
        }
        return {ticket:await put("tickets",{
          clientId:user.clientId,...fields,...(requestReference?{requestReference}:{}),status:"open",source:"portal",from:user.email
        }),created:true};
      }
      case "sendReview":
      case "publishChange":
      case "ticketStatus": {
        owner(user);
        return await transaction(async () => {
          const t = await requireRecord("tickets",body.id);
          if (body.action === "ticketStatus") {
            const status = option(body.status,values.ticket);
            if (t.manualInquiry && ["review","published"].includes(status))
              fail(409,"Use Open, In progress, Waiting, or Closed for a logged inquiry.");
            if (t.source === "portal" && ["review","published"].includes(status))
              fail(409,"Use Send preview or Record publication.");
            return {ticket:await put("tickets",{...t,status,statusChangedAt:now()})};
          }
          if (t.source !== "portal" || ["closed","published"].includes(t.status))
            fail(409,"Use an active portal request.");
          const url = website(body.url);
          if (!url) fail(400,"Enter the website URL.");
          const summary = str(body.summary,2500,"Summary");
          if (body.action === "sendReview") {
            const review = {id:randomUUID(),version:(t.review?.version || 0)+1,url,summary};
            const message = {clientId:t.clientId,ticketId:t.id,author:user.name,authorRole:"owner",internal:false,
              body:summary,preview:{...review}};
            await put("messages",message);
            return {ticket:await put("tickets",{...t,review,status:"review",statusChangedAt:now()})};
          }
          if ((t.review?.id || "") !== (body.reviewId ?? ""))
            fail(409,"The preview changed. Refresh the request before recording publication.");
          if (t.review) {
            const approved = (await list("messages",t.clientId)).some(m=>m.ticketId===t.id &&
              m.reviewId===t.review.id && m.reviewDecision==="approved" && m.authorRole==="client" && !m.internal);
            if (!approved) fail(409,"The client must approve the current preview before publication.");
          }
          return {ticket:await put("tickets",{...t,publication:{url,summary},status:"published",statusChangedAt:now()})};
        });
      }
      case "decideReview": {
        clientUser(user);
        return await transaction(async () => {
          const t = await requireRecord("tickets",body.id,user);
          if (t.source !== "portal" || t.status !== "review" || !t.review || t.review.id !== body.reviewId)
            fail(409,"This preview is no longer awaiting review. Refresh to see the current request.");
          const decision = option(body.reviewDecision,["approved","changes"]);
          const previous = (await list("messages",user.clientId)).find(m=>m.ticketId===t.id &&
            m.reviewId===t.review.id && m.reviewDecision && m.authorRole==="client" && !m.internal);
          if (previous) {
            if (previous.reviewDecision===decision) return {message:previous};
            fail(409,"A decision has already been recorded for this preview.");
          }
          const feedback = str(body.feedback,2500,"Feedback",decision==="changes");
          return {message:await put("messages",{clientId:t.clientId,ticketId:t.id,author:user.name,authorRole:"client",
            internal:false,reviewId:t.review.id,reviewDecision:decision,reviewVersion:t.review.version,
            body:feedback || "Approved this preview."})};
        });
      }
      case "assignTicket": {
        owner(user);
        const t = (await requireRecord("tickets",body.id));
        if (t.source !== "email") fail(409,"A portal request cannot be moved between client accounts.");
        const clientId = body.clientId ? (await requireRecord("clients",body.clientId)).id : null;
        if (clientId !== t.clientId && t.clientId &&
            (await list("tasks",t.clientId)).some(task=>task.sourceTicketId===t.id))
          fail(409,"Remove the linked checklist task before reassigning this request.");
        return {ticket:(await put("tickets",{...t,clientId}))};
      }
      case "reply": {
        const t = (await requireRecord("tickets",body.id,user));
        if (user.role === "client" && t.source !== "portal") fail(404,"Not found.");
        const internal = user.role === "owner" && (body.internal === true || t.source === "email");
        const messageBody = str(body.body,6000,"Reply");
        return (await transaction(async () => {
          const current = await requireRecord("tickets",t.id,user);
          if (user.role === "client") {
            if (["closed","published"].includes(current.status)) fail(409,"This request is complete. Start a new request if you need more help.");
            if (current.status === "waiting") await put("tickets",{...current,status:"open",statusChangedAt:now()});
          }
          return {message:(await put("messages",{clientId:t.clientId,ticketId:t.id,body:messageBody,author:user.name,authorRole:user.role,internal}))};
        }));
      }
      case "emailReply": {
        owner(user);
        const text = str(body.body,6000,"Reply");
        const claim = await transaction(async () => {
          const t = await requireRecord("tickets",body.id);
          if (t.source !== "email") fail(409,"Use a portal reply for this ticket.");
          if (t.manualInquiry) fail(409,"Reply in the original email thread.");
          const address = email(t.from.match(/<([^<>]+)>\s*$/)?.[1] || t.from);
          const key = "cortelis-reply/" + hash(t.id + "\0" + text);
          if ((await list("messages")).some(m=>m.deliveryKey===key)) return null;
          if (await get("mailHolds",key)) fail(409,"There is already a send attempt. Check the sender’s sent mail before replying again.");
          await put("mailHolds",{id:key});
          return {t,address,key};
        });
        if (!claim) return {mailMode:mailer.mode};
        const {t,address,key}=claim;
        try { await mailer.reply(address,t,text,key); }
        catch (err) {
          if (err.uncertain) fail(502,"The sender did not confirm acceptance. Check sent mail before replying again.");
          await db.run("DELETE FROM records WHERE kind='mailHolds' AND id=?",key);
          fail(502,err instanceof GmailSetupError ? err.message : "The email provider did not accept the reply. Check mail setup and retry.");
        }
        await transaction(async () => {
          await put("messages",{clientId:t.clientId,ticketId:t.id,body:text,author:user.name,internal:true,deliveryKey:key});
          await db.run("DELETE FROM records WHERE kind='mailHolds' AND id=?",key);
        });
        return {mailMode:mailer.mode};
      }
      case "requestAppointment": {
        clientUser(user);
        const fields={title:str(body.title,160,"Appointment"),
          preferred:str(body.preferred,180,"Preferred date and time"),notes:str(body.notes,2000,"Notes",false)};
        // Like support intake, a client-scoped reference recovers an existing
        // appointment request even if the owner confirmed or declined it.
        // Retrying never changes its current time, status or joining details.
        const appointmentReference=body.appointmentReference===undefined ? "" : str(body.appointmentReference,128,"Appointment reference");
        if (appointmentReference) {
          const existing=(await list("appointments",user.clientId)).find(a=>a.appointmentReference===appointmentReference);
          if (existing) {
            if (!Object.keys(fields).every(key=>existing[key]===fields[key]))
              fail(409,"This appointment reference already has different saved details. Check your meetings before sending another request.");
            return {appointment:existing,created:false};
          }
        }
        return {appointment:await put("appointments",{clientId:user.clientId,...fields,
          ...(appointmentReference?{appointmentReference}:{}),status:"requested"}),created:true};
      }
      case "rescheduleAppointment":
      case "appointmentStatus": {
        owner(user);
        const a = await requireRecord("appointments",body.id);
        const rescheduling = body.action === "rescheduleAppointment";
        const status = rescheduling ? "confirmed" : option(body.status,values.appointment);
        if (status === "confirmed") {
          // A preference can be a range; it is never the confirmed time.
          if (rescheduling) {
            // Reject a stale form rather than replacing a time changed in another tab.
            if (a.status !== "confirmed" || !a.meetingDate ||
                body.previousDate !== a.meetingDate || body.previousTime !== a.meetingTime ||
                (body.previousRevision || "") !== (a.rescheduledAt || ""))
              fail(409,"The confirmed time changed. Refresh and review the meeting.");
          } else if (a.status !== "requested" && !(a.status==="confirmed" && !a.meetingDate))
            fail(409,"This request is no longer waiting for confirmation.");
          const meetingDate = date(body.meetingDate,"Meeting date",true);
          const meetingTime = str(body.meetingTime,5,"Mountain Time");
          if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(meetingTime)) fail(400,"Enter a valid Mountain Time.");
          const localNow = new Intl.DateTimeFormat("sv-SE",{timeZone:"America/Denver",dateStyle:"short",timeStyle:"short"}).format(new Date());
          if (meetingDate+" "+meetingTime <= localNow) fail(400,"Choose a future date and time in Mountain Time.");
          if (rescheduling && meetingDate === a.meetingDate && meetingTime === a.meetingTime)
            fail(400,"Choose a different meeting date or time.");
          const meetingDetails = str(body.meetingDetails,500,"Joining instructions");
          return {appointment:await put("appointments",{...a,status,meetingDate,meetingTime,meetingDetails,
            ...(rescheduling ? {rescheduledAt:now()} : {})})};
        }
        if ((status === "declined" && a.status !== "requested") || (status === "canceled" && a.status !== "confirmed"))
          fail(409,"The status changed. Refresh and review the meeting.");
        return {appointment:await put("appointments",{...a,status})};
      }
      case "quoteExtraWork":
      case "recordExtraApproval":
      case "draftExtraInvoice": {
        owner(user);
        // Store commercial approvals separately from tickets and previews. The
        // client-facing API and the restricted DB role do not read this kind.
        // These local changes run under the action dispatcher's write lock.
        const t = await requireRecord("tickets",body.id);
        if (t.source !== "portal" || !t.clientId) fail(409,"Use a client portal request.");
        const c = await requireRecord("clients",t.clientId);
        if (c.status !== "active") fail(409,"Resume this client before recording or billing extra work.");
        const quote = (await list("extraWork",t.clientId)).find(q=>q.ticketId===t.id);
        if (body.action === "quoteExtraWork") {
          if (["closed","published"].includes(t.status)) fail(409,"Start from an active request.");
          if (quote?.approvedOn) fail(409,"This quote is already approved. Use a new request for a different fee or scope.");
          const description = str(body.description,200,"Extra work");
          const feeCents = body.feeCents;
          if (!Number.isSafeInteger(feeCents) || feeCents<1 || feeCents>10000000)
            fail(400,"Enter a fee between $0.01 and $100,000.");
          if (quote?.description===description && quote.feeCents===feeCents) return {quote};
          if ((quote?.version || "") !== (body.version || "")) fail(409,"This quote changed. Reopen it before revising.");
          return {quote:await put("extraWork",{...quote,ticketId:t.id,clientId:t.clientId,
            description,feeCents,version:randomUUID()})};
        }
        if (!quote || quote.version !== body.version) fail(409,"Reopen the request to use the current quote.");
        if (body.action === "recordExtraApproval") {
          const approvedOn = date(body.approvedOn,"Date approved",true);
          const reference = str(body.reference,200,"Private approval reference");
          if (approvedOn > studioDate()) fail(400,"The approval date cannot be in the future.");
          if (quote.approvedOn) {
            if (quote.approvedOn === approvedOn && quote.reference === reference) return {quote};
            fail(409,"Written approval is already recorded for this quote.");
          }
          return {quote:await put("extraWork",{...quote,approvedOn,reference,recordedBy:user.id,recordedAt:now()})};
        }
        if (!quote.approvedOn) fail(409,"Record the client’s written approval of the fee before preparing an invoice.");
        const invoices = (await list("documents",t.clientId)).filter(d=>d.kind==="invoice" && d.extraWorkId===quote.id);
        const prior = invoices.find(d=>!d.replacementId);
        if (prior) return {document:prior,created:false};
        const due = date(body.due,"Due date",true);
        if (due<studioDate()) fail(400,"Choose a due date that is today or later.");
        return {created:true,document:await put("documents",{
          clientId:t.clientId,extraWorkId:quote.id,kind:"invoice",status:"draft",due,
          number:`INV-${String((await next("invoice"))).padStart(5,"0")}`,
          lines:[{description:quote.description,quantity:1,unitCents:quote.feeCents}],
          totalCents:quote.feeCents,issuedAt:null,clientSnapshot:{name:c.name,email:c.email},
        })};
      }
      case "recordCareNotice":
      case "confirmCareRenewal":
      case "createCareHandoff": {
        owner(user);
        const c = await requireRecord("clients",body.id);
        const closeout = (await list("careCloseouts",c.id))[0];
        // A closeout is a private record, not a client status or Stripe update.
        // Billing and access are intentionally unchanged through these actions.
        if (body.action === "recordCareNotice") {
          if (c.status !== "active") fail(409,"Use an active care account.");
          const noticeOn = date(body.noticeOn,"Notice date",true);
          const paidThrough = date(body.paidThrough,"Paid-through date",true);
          if (noticeOn > studioDate()) fail(400,"The notice date cannot be in the future.");
          if (paidThrough < noticeOn) fail(400,"The paid-through date must be on or after the notice date.");
          if (closeout?.noticeOn === noticeOn && closeout.paidThrough === paidThrough) return {closeout};
          if (closeout?.renewal || (closeout && (await list("tasks",c.id)).some(t=>t.sourceCareCloseoutId===closeout.id)))
            fail(409,"These dates are already linked to a renewal confirmation or handoff.");
          return {closeout:await put("careCloseouts",{...closeout,clientId:c.id,noticeOn,paidThrough,revision:randomUUID()})};
        }
        if (!closeout || body.revision !== closeout.revision) fail(409,"Refresh the client and review the current dates.");
        if (body.action === "confirmCareRenewal") {
          const method = option(body.method,["providerScheduled","manualDisabled","noRecurringBilling"]);
          const reference = str(body.reference,160,"Private confirmation reference");
          if (closeout.renewal) {
            if (closeout.renewal.method===method && closeout.renewal.reference===reference) return {closeout};
            fail(409,"Renewal was already checked for these dates.");
          }
          return {closeout:await put("careCloseouts",{...closeout,renewal:{method,reference,by:user.id,at:now()}})};
        }
        const task = (await list("tasks",c.id)).find(t=>t.sourceCareCloseoutId===closeout.id);
        if (task) return {task,created:false};
        return {task:await put("tasks",{clientId:c.id,sourceCareCloseoutId:closeout.id,
          title:"Prepare website export and access handoff",due:closeout.paidThrough,status:"todo"}),created:true};
      }
      case "recordAgreement": {
        owner(user);
        const c = await requireRecord("clients",body.id);
        const version = str(body.version,100,"Agreement version");
        const signedOn = date(body.signedOn,"Date signed",true);
        const reference = str(body.reference,200,"Private file reference");
        if (/https?:\/\//i.test(reference)) fail(400,"Enter a file name or short reference, not a link.");
        const depositCents = body.depositCents;
        if (signedOn > studioDate()) fail(400,"The signature date cannot be in the future.");
        if (!Number.isSafeInteger(depositCents) || depositCents < 0 || depositCents > 10000000)
          fail(400,"Enter the agreed deposit between $0 and $100,000.");
        // Only a private reference is recorded. No file or signature is collected.
        const existing = (await list("agreements",c.id)).find(a=>a.version.toLowerCase()===version.toLowerCase());
        if (existing) {
          if (existing.signedOn!==signedOn || existing.reference!==reference || existing.depositCents!==depositCents)
            fail(409,"This version already exists. Record a new version for revised terms.");
          return {agreement:existing};
        }
        return {agreement:await put("agreements",{clientId:c.id,version,signedOn,reference,depositCents})};
      }
      case "draftAgreementDeposit": {
        owner(user);
        const agreement = await requireRecord("agreements",body.id);
        if (!agreement.depositCents) fail(409,"This agreement does not require a deposit.");
        const c = await requireRecord("clients",agreement.clientId);
        if (c.status!=="active") fail(409,"Resume the client before preparing a new deposit.");
        // The action dispatcher wraps database-only writes in a transaction.
        // Concurrent retries return the existing draft, not a second invoice.
        const invoices = (await list("documents",c.id)).filter(d=>d.kind==="invoice" && d.agreementId===agreement.id);
        const existing = invoices.find(d=>!d.replacementId);
        if (existing) return {document:existing,created:false};
        const due = date(body.due,"Due date",true);
        if (due < studioDate()) fail(400,"Choose a due date that is today or later.");
        return {created:true,document:await put("documents",{
          clientId:c.id,agreementId:agreement.id,kind:"invoice",status:"draft",due,
          number:`INV-${String((await next("invoice"))).padStart(5,"0")}`,
          lines:[{description:"Website project deposit",quantity:1,unitCents:agreement.depositCents}],
          totalCents:agreement.depositCents,issuedAt:null,clientSnapshot:{name:c.name,email:c.email},
        })};
      }
      case "draftInvoice": {
        owner(user);
        const c = (await requireRecord("clients",body.clientId));
        if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 30) fail(400,"Enter 1 to 30 line items.");
        const lines = body.lines.map(l => {
          if (!l || !Number.isSafeInteger(l.quantity) || !Number.isSafeInteger(l.unitCents) || l.quantity < 1 || l.quantity > 1000 || l.unitCents < 0 || l.unitCents > 10000000)
            fail(400,"Use a whole-number quantity and a valid price.");
          return {description:str(l.description,200,"Item description"),quantity:l.quantity,unitCents:l.unitCents};
        });
        const totalCents = lines.reduce((sum,l)=>sum+l.quantity*l.unitCents,0);
        if (totalCents < 1 || totalCents > 100000000) fail(400,"Enter a total between $0.01 and $1,000,000.");
        const due = date(body.due,"Due date");
        return (await transaction(async () => {
          const old = body.id ? await requireRecord("documents",body.id) : null;
          if (old && (old.kind !== "invoice" || old.status !== "draft" || old.deliveryHold || old.stripeStartedAt)) fail(409,"Only an unsent draft can be edited.");
          if ((old?.extraWorkId || old?.agreementId) && (old.clientId!==c.id || lines.length!==1 || lines[0].quantity!==1 ||
              lines[0].unitCents!==old.totalCents || lines[0].description!==old.lines[0].description))
            fail(409,"This invoice must match the client, amount and purpose in the written terms. You can edit its due date.");
          const number = old?.number || `INV-${String((await next("invoice"))).padStart(5,"0")}`;
          return {document:(await put("documents",{...old,clientId:c.id,kind:"invoice",number,status:"draft",lines,totalCents,due,issuedAt:null,
            clientSnapshot:{name:c.name,email:c.email}}))};
        }));
      }
      case "cancelInvoice":
      case "replaceInvoice": {
        owner(user);
        const replaceInvoice = body.action === "replaceInvoice";
        const finalize = async d => {
          const replacement = replaceInvoice ? await put("documents",{
            clientId:d.clientId,kind:"invoice",status:"draft",
            number:`INV-${String((await next("invoice"))).padStart(5,"0")}`,
            lines:d.lines,totalCents:d.totalCents,due:d.due >= studioDate() ? d.due : "",
            issuedAt:null,clientSnapshot:d.clientSnapshot,
            replacesInvoiceId:d.id,replacesInvoiceNumber:d.number,
            ...(d.extraWorkId ? {extraWorkId:d.extraWorkId} : {}),
            ...(d.agreementId ? {agreementId:d.agreementId} : {}),
          }) : null;
          const document = await put("documents",{...d,status:"void",voidedAt:now(),voidedBy:user.id,
            voidRequest:null,stripeInvoiceUrl:null,...(replacement ? {replacementId:replacement.id} : {})});
          return {document,...(replacement ? {replacement} : {})};
        };
        const claim = await transaction(async () => {
          const d = await requireRecord("documents",body.id);
          if (d.kind === "invoice" && d.status === "void" && replaceInvoice && d.replacementId)
            return {done:{document:d,replacement:await requireRecord("documents",d.replacementId)}};
          if (d.kind !== "invoice" || !["draft","sent"].includes(d.status) || (replaceInvoice && d.status !== "sent"))
            fail(409,"Only an unpaid invoice can be canceled or replaced.");
          if (d.deliveryHold) fail(409,"Resolve the email attempt first.");
          if (!d.stripeStartedAt && !d.stripeInvoiceId) return {done:await finalize(d)};
          if (!d.stripeInvoiceId || !stripe) fail(409,"Review the unfinished invoice in Stripe before changing it.");
          // Freeze local writes until Stripe confirms. On a timeout the same
          // action can be retried; it checks Stripe before submitting again.
          if (d.voidRequest && d.voidRequest !== body.action)
            fail(409,"Retry the original cancellation or replacement request.");
          return {claim:await put("documents",{...d,voidRequest:body.action})};
        });
        if (claim.done) return claim.done;
        let result;
        try { result = await stripe.voidInvoice(claim.claim); }
        catch { fail(502,"Stripe did not confirm cancellation. Retry the same action or review the invoice in Stripe. No replacement was created."); }
        return transaction(async () => {
          const d = await requireRecord("documents",body.id);
          if (d.status === "void" && replaceInvoice && d.replacementId)
            return {document:d,replacement:await requireRecord("documents",d.replacementId)};
          if (d.status === "void" && !replaceInvoice) return {document:d};
          if (result === "blocked" || d.status === "paid") {
            // Return a conflict outside the transaction so the claim is cleared.
            await put("documents",{...d,voidRequest:null});
            return {conflict:true};
          }
          if (d.voidRequest !== body.action) fail(409,"The invoice changed. Refresh Billing.");
          return finalize(d);
        }).then(result => {
          if (result.conflict) fail(409,"Stripe reports a payment or a status that prevents cancellation. Review the invoice in Stripe.");
          return result;
        });
      }
      case "recordRefund": {
        owner(user);
        const cents = body.amountCents;
        if (!Number.isSafeInteger(cents) || cents < 1) fail(400,"Enter a valid refund amount.");
        const reference = str(body.reference,120,"Refund reference");
        const refundedOn = date(body.refundedOn,"Refund date",true);
        if (refundedOn > studioDate()) fail(400,"Enter a refund date that is not in the future.");
        return transaction(async () => {
          const d = await requireRecord("documents",body.id);
          if (d.kind !== "invoice" || d.status !== "paid" || d.stripeInvoiceId || d.stripeStartedAt)
            fail(409,"Record only refunds for paid invoices handled outside Stripe.");
          if (d.paidOn && refundedOn < d.paidOn) fail(400,"The refund cannot precede payment.");
          const refunds = (await list("invoiceRefunds",d.clientId)).filter(r=>r.invoiceId===d.id);
          const existing = refunds.find(r=>r.reference === reference);
          if (existing) {
            if (existing.amountCents !== cents || existing.refundedOn !== refundedOn) fail(409,"That refund reference was already used.");
            return {document:d};
          }
          const refundedCents = (d.refundedCents || 0) + cents;
          if (refunds.length >= 100 || refundedCents > d.totalCents)
            fail(409,"The refund exceeds the remaining refundable amount, or the record limit was reached.");
          // Refund references and actor IDs are private bookkeeping records.
          await put("invoiceRefunds",{clientId:d.clientId,invoiceId:d.id,
            reference,refundedOn,amountCents:cents,recordedAt:now(),recordedBy:user.id});
          return {document:await put("documents",{...d,refundedCents})};
        });
      }
      case "publishInvoice": {
        owner(user);
        return transaction(async () => {
          const d = await requireRecord("documents",body.id);
          if (d.deliveryHold || d.voidRequest) fail(409,"Resolve the pending invoice action before publishing.");
          if (d.stripeStartedAt) fail(409,"Use Email invoice to finish this Stripe invoice.");
          return {document:await draftToSent(d)};
        });
      }
      case "saveReceipt": {
        owner(user);
        const d = (await requireRecord("documents",body.id));
        if (d.kind !== "receipt" || d.status !== "draft" || d.deliveryHold)
          fail(409,"Only an unsent receipt draft can be edited.");
        const paidOn = date(body.paidOn,"Payment date",true);
        if (paidOn > studioDate()) fail(400,"Enter a payment date that is not in the future.");
        return {document:(await put("documents",{...d,paidOn,
          notes:str(body.notes,1200,"Notes",false),reference:str(body.reference,120,"Payment reference",false),
          method:str(body.method,100,"Payment method")}))};
      }
      case "publishReceipt": {
        owner(user);
        const d = (await requireRecord("documents",body.id));
        if (d.deliveryHold) fail(409,"Resolve the email attempt before publishing.");
        return {document:(await publishReceipt(d))};
      }
      case "resolveDocumentDelivery": {
        owner(user);
        const d = (await requireRecord("documents",body.id));
        if (!d.deliveryHold) fail(409,"There is no paused send to review.");
        if (d.deliveryAttemptAt && Date.now() - d.deliveryAttemptAt < 60_000)
          fail(409,"This send may still be running. Wait one minute and then check sent mail.");
        const outcome = option(body.outcome,["sent","notSent"]);
        return {document:(await put("documents",{...d,deliveryHold:false,deliveryAttemptAt:null,...(outcome==="sent" ? {
          mailId:"confirmed-in-sent-folder",status:d.status==="paid" ? "paid" : "sent",issuedAt:d.issuedAt || now()
        } : {})}))};
      }
      case "syncInvoice": {
        owner(user);
        if (!stripe) fail(503,"Stripe invoicing is disabled.");
        const doc = await requireRecord("documents",body.id);
        if (doc.kind !== "invoice" || !doc.stripeInvoiceId || !doc.stripeStartedAt || doc.status === "void")
          fail(409,"Choose a Stripe invoice.");
        if (doc.status === "paid") return {paid:true};
        let payment;
        try { payment = await stripe.readInvoice(doc.stripeInvoiceId); }
        catch { fail(502,"Could not check this invoice in the connected Stripe account. This check made no payment changes. Verify the invoice in Stripe before retrying."); }
        await applyStripePayment(doc.id,payment);
        return {paid:(await requireRecord("documents",doc.id)).status === "paid"};
      }
      case "checkStripe": {
        owner(user);
        if (!stripeConfig) fail(503,"Stripe verification is not configured.");
        if (await limited("stripe-check:"+user.id,12,60_000)) fail(429,"Try again in a minute.");
        try {
          const status = await stripeConfig.check();
          return {...status,paymentsEnabled:Boolean(stripe),ready:status.chargesReady && status.payoutsReady};
        } catch {
          fail(502,"Could not check the live Stripe account. Check the key’s account access and the configured Stripe account ID.");
        }
      }
      case "sendDocument": {
        owner(user);
        if (mailer.mode === "disabled") fail(503,"Connect a verified email sender first, or publish without emailing.");
        // Claim before calling the mail provider. A second server instance
        // sees this row and cannot send the same document at the same time.
        const {doc,client} = await transaction(async () => {
          const doc = await requireRecord("documents",body.id);
          if (doc.status === "void" || doc.voidRequest) fail(409,"A canceled or pending-cancellation document cannot be sent.");
          if (doc.mailId) fail(409,"This document has already been accepted by the mail provider.");
          if (doc.deliveryHold) fail(409,"An email attempt is in progress or needs review.");
          const client = await requireRecord("clients",doc.clientId);
          if (client.email !== doc.clientSnapshot?.email) fail(409,"The billing email changed. Review the document before sending it.");
          const starting = stripe && doc.kind === "invoice" && doc.status !== "paid" && !doc.stripeInvoiceId;
          if (doc.stripeStartedAt && !doc.stripeInvoiceId && !stripe) fail(503,"Reconnect Stripe before retrying this invoice.");
          if (starting && (doc.totalCents < 50 || (!doc.stripeStartedAt && doc.due && doc.due <= studioDate())))
            fail(400,"Stripe invoices must be at least $0.50 with a future due date or none.");
          if (starting && doc.stripeStartedAt && Date.now() - doc.stripeStartedAt > 23 * 60 * 60_000)
            fail(409,"Review the unfinished draft in Stripe before retrying. No duplicate invoice was created.");
          const claimed = await put("documents",{...doc,deliveryHold:true,deliveryAttemptAt:Date.now(),
            ...(starting ? {stripeStartedAt:doc.stripeStartedAt || Date.now()} : {})});
          return {doc:claimed,client};
        });
        let ready = doc;
        let result;
        if (doc.stripeStartedAt && !doc.stripeInvoiceId) {
          try {
            const payment = await stripe.prepare(doc);
            ready = await transaction(async () => {
              const latest = await requireRecord("documents",doc.id);
              if (!latest.deliveryHold || latest.deliveryAttemptAt !== doc.deliveryAttemptAt) return null;
              return put("documents",{...latest,...payment});
            });
          } catch {
            await transaction(async () => {
              const latest = await requireRecord("documents",doc.id);
              if (latest.deliveryAttemptAt === doc.deliveryAttemptAt)
                await put("documents",{...latest,deliveryHold:false,deliveryAttemptAt:null});
            });
            fail(502,"Stripe could not prepare the payment link. No email was sent. Check Stripe setup and retry.");
          }
          if (!ready) fail(409,"The send was already resolved. No email was sent from this attempt.");
        }
        try { result = await mailer.send(ready,client,clientOrigin,issuer.instructions); }
        catch (err) {
          await transaction(async () => {
            const latest = await requireRecord("documents",doc.id);
            await put("documents",{...latest,deliveryHold:Boolean(err.uncertain),deliveryAttemptAt:null});
          });
          if (err.uncertain) fail(502,"Gmail did not confirm the result. Check Gmail Sent before retrying.");
          fail(502,err instanceof GmailSetupError ? err.message : "The email provider did not accept this send. Check mail setup and retry.");
        }
        return transaction(async () => {
          const latest = await requireRecord("documents",doc.id);
          return {document:await put("documents",{...latest,deliveryHold:false,deliveryAttemptAt:null,mailId:result.id,
            status:latest.status === "paid" ? "paid" : "sent",issuedAt:latest.issuedAt || now()}),mailMode:mailer.mode};
        });
      }
      case "recordPayment": {
        owner(user);
        const method = str(body.method,100,"Payment method");
        const paidOn = date(body.paidOn,"Payment date") || studioDate();
        if (paidOn > studioDate()) fail(400,"Enter a payment date that is not in the future.");
        return (await transaction(async () => {
          const d = (await requireRecord("documents",body.id));
          if (d.kind !== "invoice" || d.status !== "sent") fail(409,"Only a published, unpaid invoice can be marked paid.");
          if (d.stripeStartedAt || d.voidRequest || d.deliveryHold) fail(409,"Resolve the pending invoice action, or record the outside payment on Stripe for a Stripe invoice.");
          return settleInvoice(d,paidOn,method);
        }));
      }
      default: fail(400,"Unknown action.");
    }
  }

  function headers(res) {
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("X-Frame-Options","DENY");
    res.setHeader("X-Robots-Tag","noindex, nofollow");
    res.setHeader("Content-Security-Policy","default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    if (production) res.setHeader("Strict-Transport-Security","max-age=31536000");
  }
  const json = (res,status,data) => {
    res.writeHead(status,{"Content-Type":"application/json; charset=utf-8"});
    res.end(JSON.stringify(data));
  };
  const redirect = (res,to) => { res.writeHead(303,{Location:to});res.end(); };
  const serve = (res,name) => { const body = asset(name);res.writeHead(200,{"Content-Type":assetTypes[extname(name)]});res.end(body); };

  async function handler(req,res) {
    headers(res);
    try {
      const requestUrl = new URL(req.url,origin);
      const path = requestUrl.pathname;
      // Preserve existing bookmarks, invitations and document links during the
      // Flourish domain cutover. Only the exact former hosts may redirect.
      const legacyHosts = clientOnly
        ? ["portal.cortelisstudio.com","cortelis-client.vercel.app","cortelis-client-cortelis.vercel.app"]
        : ["cortelis-workspace.vercel.app","cortelis-workspace-cortelis.vercel.app"];
      const expectedOrigin = clientOnly ? "https://portal.flourishwebstudio.com" : "https://workspace.flourishwebstudio.com";
      if (production && origin === expectedOrigin && (req.method === "GET" || req.method === "HEAD") &&
          legacyHosts.includes(String(req.headers.host || "").toLowerCase())) {
        res.writeHead(302,{Location:origin + requestUrl.pathname + requestUrl.search});
        return res.end();
      }
      // Public client mode is allowlisted before any authentication or
      // handler dispatch. Owner assets, setup and provider endpoints stay private.
      if (clientOnly) {
        const getAllowed = ["/","/health","/login","/activate","/client","/api/me","/api/data"].includes(path)
          || allowedClientAssets.has(path.slice(1)) || /^\/document\/[\w-]+$/.test(path);
        const postAllowed = ["/api/auth/login","/api/auth/activate","/api/auth/logout","/api/action"].includes(path);
        if ((req.method === "GET" && !getAllowed) || (req.method === "POST" && !postAllowed)) fail(404,"Not found.");
      }
      if (workspaceOnly && (path === "/activate" || path === "/api/auth/activate"))
        fail(404,"Use the branded client portal for client invitations.");
      const user = (await getUser(req));
      if (req.method === "GET") {
        if (path === "/health") return json(res,200,{ok:true});
        if (path === "/") return redirect(res,user ? (user.role==="owner"?"/owner":"/client") : "/login");
        if (path === "/login" && clientOnly) {
          // This is a navigation shortcut, not a shared sign-in. The protected
          // owner project still receives and checks the owner's credentials.
          const html = asset("login.html").toString("utf8").replace(
            "<!-- Owner sign-in link: shown only on the public client sign-in page. -->",
            '<p class="field-note"><a href="https://workspace.flourishwebstudio.com/login" rel="noreferrer">Owner sign-in</a></p>',
          );
          res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
          return res.end(html);
        }
        if (path === "/api/auth/google/start" || path === "/api/auth/google/callback") {
          if (!google) fail(404,"Google sign-in is not configured.");
          if (path.endsWith("/start")) {
            if (await limited("google-login-start",120,60_000)) fail(429,"Too many attempts. Try again shortly.");
            const attempt = google.start();
            res.setHeader("Set-Cookie",attempt.cookie);
            return redirect(res,attempt.url);
          }
          res.setHeader("Set-Cookie",google.clearCookie());
          if (await limited("google-login-callback",120,60_000)) fail(429,"Too many attempts. Try again shortly.");
          let address;
          try { address = await google.complete(requestUrl,req.headers.cookie); }
          catch { return redirect(res,"/login?google=failed"); }
          if (!address) return redirect(res,"/login?google=failed");
          const signedIn = await transaction(async () => {
            const current = await db.get("SELECT * FROM users WHERE role='owner' AND email=?",address);
            if (!roleAllowed(current) || current.role !== "owner") return false;
            await startSession(req,res,current);
            return true;
          });
          return redirect(res,signedIn ? "/owner" : "/login?google=failed");
        }
        if (path === "/login" && google) {
          const html = asset("login.html").toString("utf8").replace("<!-- Google sign-in: owner deployment only. -->",
            '<div class="login-divider"><span>or</span></div><a class="google-sign-in" href="/api/auth/google/start">Sign in with Google</a>');
          res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
          return res.end(html);
        }
        if (path === "/login" || path === "/activate") return serve(res,"login.html");
        if (path === "/owner" || path === "/client")
          return !user ? redirect(res,"/login") : path !== "/" + user.role ? redirect(res,"/" + user.role) : serve(res,user.role + ".html");
        if (assets.has(path.slice(1)) && !path.endsWith(".html")) return serve(res,path.slice(1));
        if (path === "/api/me" || path === "/api/data") {
          if (!user) fail(401,"Sign in first.");
          return json(res,200,path === "/api/me" ? {user:exposed(user)} : (await scoped(user)));
        }
        if (/^\/document\/[\w-]+$/.test(path)) {
          if (!user) return redirect(res,"/login?next=" + encodeURIComponent(path));
          const d = (await requireRecord("documents",path.split("/").at(-1),user));
          if (user.role === "client" && d.status === "draft") fail(404,"Not found.");
          const client = d.clientSnapshot || (await requireRecord("clients",d.clientId));
          res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
          const isOwner = user.role === "owner";
          const manualRefunds = isOwner && d.kind === "invoice" && d.refundedCents
            ? (await list("invoiceRefunds",d.clientId)).filter(refund=>refund.invoiceId===d.id) : [];
          return res.end(documentHtml(d,client,issuer,isOwner,manualRefunds));
        }
        fail(404,"Not found.");
      }
      if (req.method !== "POST") fail(405,"Method not allowed.");

      // Webhooks use their provider signature instead of browser cookies.
      if (path === "/api/webhook/stripe") {
        if (stripe?.mode !== "live") fail(404,"Stripe invoicing is not configured.");
        const raw = await rawBody(req);
        let event;
        try { event = stripe.verify(raw,req.headers["stripe-signature"]); }
        catch { fail(400,"Invalid Stripe signature."); }
        if (event.type !== "invoice.paid" || event.livemode !== true) return json(res,200,{ok:true});
        const payment = event.data?.object;
        const docId = payment?.metadata?.cortelis_document;
        if (!docId || typeof docId !== "string") return json(res,200,{ok:true});
        await applyStripePayment(docId,payment);
        return json(res,200,{ok:true});
      }

      if (path === "/api/webhook/resend") {
        const raw = await rawBody(req);
        let event;
        try { event = mailer.verify(raw,req.headers); } catch { fail(400,"Invalid webhook signature."); }
        if (!event) fail(404,"Inbound email is not configured.");
        if (event.type !== "email.received") return json(res,200,{ok:true});
        const id = str(event.data?.email_id,128,"Email ID");
        if ((await db.get("SELECT id FROM records WHERE emailId=?",id))) return json(res,200,{ok:true});
        let message;
        try { message = await mailer.receive(id); }
        catch { fail(502,"Could not retrieve email. The provider may retry."); }
        // Never expose HTML email or auto-link by sender: the From field alone
        // does not prove who owns a client account.
        (await transaction(async () => {
          if (!(await db.get("SELECT id FROM records WHERE emailId=?",id)))
            (await put("tickets",{clientId:null,subject:String(message.subject || "(No subject)").slice(0,160),
              body:String(message.text || "This email has no plain-text body. Read the original in your email provider.").slice(0,12000),
              status:"open",source:"email",from:String(message.from || "").slice(0,254),
              emailMessageId:String(message.message_id || "").slice(0,254)},id));
        }));
        return json(res,200,{ok:true});
      }

      if (req.headers.origin && req.headers.origin !== origin) fail(403,"Request origin does not match the portal.");
      if (req.headers["sec-fetch-site"] === "cross-site") fail(403,"Cross-site requests are not allowed.");
      const body = await jsonBody(req);
      if (path === "/api/auth/login") {
        const address = email(body.email);
        if ((await limited(loginScope+"global-login",120,60_000)) || (await limited(loginScope+"login:"+hash(address),12,15*60_000))) fail(429,"Too many attempts. Try again shortly.");
        const candidate = (await db.get("SELECT * FROM users WHERE email=?",address));
        const pw = typeof body.password === "string" && body.password.length <= 128 ? body.password : "";
        if (!await correctPassword(pw,roleAllowed(candidate) ? candidate.password : null)) fail(401,"Email or password is incorrect, or access is paused.");
        const session = await transaction(async () => {
          const current = await db.get("SELECT * FROM users WHERE id=?",candidate.id);
          if (!roleAllowed(current) || current.email !== address || current.password !== candidate.password ||
              (current.role === "client" && (await get("clients",current.clientId))?.status !== "active"))
            fail(401,"Email or password is incorrect, or access is paused.");
          await db.run("DELETE FROM limits WHERE key=?",loginScope+"login:"+hash(address));
          return startSession(req,res,current);
        });
        return json(res,200,session);
      }
      if (path === "/api/auth/activate") {
        if ((await limited(loginScope+"global-activate",60,60_000))) fail(429,"Too many attempts. Try again shortly.");
        const code = str(body.token,100,"Invite");
        const current = async () => (await db.get("SELECT clientId FROM invites WHERE token=? AND expires>?",hash(code),Date.now()));
        if (!(await current())) fail(410,"That invite is expired or already used. Ask the studio for a new one.");
        const pass = await hashedPassword(password(body.password));
        const u = (await transaction(async () => {
          const invite = (await current());
          if (!invite) fail(410,"That invite is expired or already used.");
          const c = (await requireRecord("clients",invite.clientId));
          if (c.status !== "active") fail(403,"Your portal access is paused.");
          const existing = (await db.get("SELECT * FROM users WHERE email=?",c.email));
          if (existing && existing.clientId !== c.id) fail(409,"This email already belongs to a different account.");
          const id = existing?.id || randomUUID();
          if (existing) {
            (await db.run("UPDATE users SET password=?,name=? WHERE id=?",pass,c.name,id));
            (await db.run("DELETE FROM sessions WHERE userId=?",id));
          } else (await db.run("INSERT INTO users VALUES (?,?,?,'client',?,?)",id,c.email,c.name,c.id,pass));
          (await db.run("DELETE FROM invites WHERE token=?",hash(code)));
          return startSession(req,res,{id,email:c.email,name:c.name,role:"client"});
        }));
        return json(res,200,u);
      }
      if (path === "/api/auth/logout") {
        const value = sessionToken(req);
        if (value) (await db.run("DELETE FROM sessions WHERE token=?",sessionDigest(value)));
        sessionCookie(res,"",0);
        return json(res,200,{ok:true});
      }
      if (path === "/api/email/gmail-connect") {
        if (!user) fail(401,"Sign in first.");
        owner(user);
        if (!mailer.gmailAuthorization) fail(404,"Gmail Connect is not configured.");
        if (await limited("gmail-connect:"+user.id,10,600_000)) fail(429,"Too many connection attempts. Try again later.");
        let status;
        try { status = await mailer.gmailAuthorization(origin); }
        catch (error) { fail(502,error instanceof GmailSetupError ? error.message : "Could not check the Gmail connection. Verify the connector settings in Vercel and try again."); }
        return json(res,200,status);
      }
      if (path === "/api/action") {
        if (!user) fail(401,"Sign in first.");
        if (clientOnly && !clientActions.has(body.action)) fail(403,"This action is not available in the client portal.");
        if ((await limited(loginScope+"actions:"+user.id,100,60_000))) fail(429,"Too many actions. Try again in a minute.");
        const routesWithProvider = ["syncInvoice","sendDocument","emailReply","cancelInvoice","replaceInvoice"];
        const perform = async () => {
          const currentUser = await getUser(req);
          if (!currentUser) fail(401,"Sign in first.");
          return act(body,currentUser);
        };
        const result = routesWithProvider.includes(body.action) ? await perform() : await transaction(perform);
        return json(res,200,{ok:true,...result});
      }
      fail(404,"Not found.");
    } catch (error) {
      if (!error.status) console.error(error.name, error.code || "unexpected server error");
      if (!res.headersSent) json(res,error.status || 500,{error:error.status ? error.message : "The portal could not complete this request."});
      else res.end();
    }
  }
  return {handler,close:store.close};
}

export async function makePortal(env = process.env, fetcher = fetch, options = {}) {
  const {handler,close} = await makePortalHandler(env,fetcher,options);
  const http = createServer(handler);
  http.requestTimeout = 20_000;
  http.headersTimeout = 12_000;
  http.on("close",()=>close().catch(()=>console.error("Could not close portal storage.")));
  return http;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await makePortal();
  const port = Number(process.env.PORT || 4317);
  server.listen(port,process.env.HOST || (process.env.NODE_ENV==="production" ? "0.0.0.0" : "127.0.0.1"),
    () => console.log(`Flourish portal listening on port ${port}`));
}
