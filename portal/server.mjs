import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { extname } from "node:path";
import { readFileSync } from "node:fs";
import { storage } from "./db.mjs";
import { buildMailer } from "./mail.mjs";
import { documentHtml } from "./documents.mjs";
import { checklistTemplates } from "./checklists.mjs";

const derive = promisify(scrypt);
const DAY = 86400000;
const now = () => new Date().toISOString();
const studioDate = () => new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Denver",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const hash = value => createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const values = {
  ticket: ["open","waiting","closed"], task: ["todo","doing","done"],
  appointment:["requested","confirmed","declined"], client:["active","paused"]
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
const assets = [
  "owner.html","owner.js","owner.css","client.html","client.js","client.css",
  "login.html","login.js","login.css","print.js","print.css",
];
const assetTypes = { ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8" };
const asset = name => readFileSync(new URL("./public/" + name, import.meta.url));

export async function makePortal(env = process.env, fetcher = fetch) {
  const production = env.NODE_ENV === "production";
  const port = Number(env.PORT || 4317);
  const origin = new URL(env.PORTAL_ORIGIN || `http://localhost:${port}`).origin;
  if (production && (!env.PORTAL_ORIGIN || !origin.startsWith("https://") || !env.PORTAL_DB_PATH || env.PORTAL_DB_PATH === ":memory:" || env.PORTAL_DEMO === "1"))
    throw new Error("Production requires PORTAL_ORIGIN with HTTPS, a persistent PORTAL_DB_PATH, and demo mode off.");
  const store = storage(env.PORTAL_DB_PATH || "data/portal.sqlite");
  const { db, get, list, put, transaction, next, limited } = store;
  const mailer = buildMailer(env,fetcher);
  const activeSends = new Set();
  const issuer = { name:env.BUSINESS_NAME || "Cortelis Studio", email:env.BUSINESS_EMAIL || "", address:env.BUSINESS_ADDRESS || "",
    instructions:env.PAYMENT_INSTRUCTIONS || "" };

  const existingOwner = db.prepare("SELECT id FROM users WHERE role='owner'").get();
  if (!existingOwner && env.OWNER_EMAIL && env.OWNER_PASSWORD) {
    db.prepare("INSERT INTO users VALUES (?,?,?,'owner',NULL,?)").run(randomUUID(),email(env.OWNER_EMAIL),
      env.OWNER_NAME || "Studio owner",await hashedPassword(password(env.OWNER_PASSWORD)));
  }
  if (production && !db.prepare("SELECT id FROM users WHERE role='owner'").get()) throw new Error("Set bootstrap owner credentials for the first start.");

  if (env.PORTAL_DEMO === "1") await seedDemo();
  async function seedDemo() {
    if (db.prepare("SELECT id FROM users WHERE role='owner'").get() || list("clients").length) return;
    const pw = await hashedPassword("Cortelis-sample-2026");
    transaction(() => {
      db.prepare("INSERT INTO users VALUES (?,?,?,'owner',NULL,?)")
        .run(randomUUID(),"owner@example.test","Cortelis Studio",pw);
      const client = put("clients",{name:"Juniper & Gravel",email:"juniper@example.test",website:"https://example.test/",plan:"Monthly website care",status:"active"});
      db.prepare("INSERT INTO users VALUES (?,?,?,'client',?,?)")
        .run(randomUUID(),client.email,client.name,client.id,pw);
      put("clients",{name:"Red Rim Roofing",email:"redrim@example.test",website:"",plan:"Site launch",status:"active"});
      const ticket = put("tickets",{clientId:client.id,subject:"Can we add a spring cleanup page?",body:"We’re getting more inquiries for spring cleanups. Could we give that service its own page before the season starts?",status:"open",source:"portal",from:client.email});
      put("messages",{clientId:client.id,ticketId:ticket.id,body:"Yes. A short service description and two recent photos would get us started.",author:"Cortelis Studio",internal:false});
      put("tickets",{clientId:null,subject:"Website care pricing",body:"Hi! Do you offer monthly updates for an existing site?",status:"open",source:"email",from:"lead@example.test"});
      put("tasks",{clientId:client.id,title:"Review homepage hero photos",due:"",status:"doing"});
      put("tasks",{clientId:client.id,title:"Check broken links",due:"",status:"done"});
      put("appointments",{clientId:client.id,title:"Spring content check-in",preferred:"Next Tuesday after 2 p.m. Mountain Time",notes:"Could we review spring cleanup photos?",status:"requested"});
      const n = `INV-${String(next("invoice")).padStart(5,"0")}`;
      const invoice = put("documents",{clientId:client.id,kind:"invoice",number:n,status:"paid",lines:[{description:"Monthly website care",quantity:1,unitCents:12500}],totalCents:12500,due:"",issuedAt:now(),clientSnapshot:{name:client.name,email:client.email}});
      put("documents",{...invoice,id:randomUUID(),kind:"receipt",number:`REC-${String(next("receipt")).padStart(5,"0")}`,invoiceId:invoice.id,invoiceNumber:n,method:"Bank transfer",status:"sent"});
    });
  }
  function sessionCookie(res, value, age) {
    res.setHeader("Set-Cookie",`cortelis_session=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${production ? "; Secure" : ""}`);
  }
  function sessionToken(req) {
    return (req.headers.cookie || "").match(/(?:^|;\s*)cortelis_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
  }
  function getUser(req) {
    const value = sessionToken(req);
    if (!value) return null;
    const user = db.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id=s.userId WHERE s.token=? AND s.expires>?").get(hash(value), Date.now());
    if (user?.role === "client" && get("clients",user.clientId)?.status !== "active") return null;
    return user;
  }
  function startSession(req,res,user) {
    const previous = sessionToken(req);
    if (previous) db.prepare("DELETE FROM sessions WHERE token=?").run(hash(previous));
    db.prepare("DELETE FROM sessions WHERE expires<?").run(Date.now());
    const value = token();
    db.prepare("INSERT INTO sessions VALUES (?,?,?)").run(hash(value),user.id,Date.now()+7*DAY);
    sessionCookie(res,value,7*DAY/1000);
    return { user:exposed(user) };
  }
  function owner(user) { if (user.role !== "owner") fail(403,"Only the studio owner can do that."); }
  function clientUser(user) { if (user.role !== "client") fail(403,"Use a client account for this action."); }
  function requireRecord(kind,id,user) {
    if (typeof id !== "string" || id.length > 128) fail(404,"Not found.");
    const row = get(kind,id);
    if (!row || (user?.role === "client" && row.clientId !== user.clientId)) fail(404,"Not found.");
    return row;
  }
  function scoped(user) {
    if (user.role === "owner")
      return Object.fromEntries([...["clients","tickets","messages","tasks","appointments","documents"].map(k=>[k,list(k)]),["mailMode",mailer.mode]]);
    const docs = list("documents",user.clientId).filter(d => ["sent","paid"].includes(d.status) || (d.kind === "receipt" && d.status === "ready")).map(({ mailId,clientSnapshot,deliveryHold,...doc })=>doc);
    const tickets = list("tickets",user.clientId);
    return {
      clients: [get("clients",user.clientId)],
      // Intake emails remain private, even if assigned for owner organization.
      tickets: tickets.filter(t=>t.source==="portal"),
      messages: list("messages",user.clientId).filter(m=>!m.internal && tickets.some(t=>t.id===m.ticketId && t.source==="portal")),
      tasks:[], appointments:list("appointments",user.clientId), documents:docs
    };
  }
  // Called inside the client-create transaction so onboarding either saves
  // all selected pieces or leaves the workspace unchanged.
  function makeInvite(c) {
    if (c.status !== "active") fail(409,"Activate the client before creating an invite.");
    const code = token();
    db.prepare("INSERT INTO invites VALUES (?,?,?) ON CONFLICT(clientId) DO UPDATE SET token=excluded.token,expires=excluded.expires")
      .run(hash(code),c.id,Date.now()+3*DAY);
    return origin + "/activate#token=" + code;
  }
  function addChecklist(clientId, template) {
    if (template === undefined || template === "") return 0;
    if (!["launch","care","both"].includes(template)) fail(400,"Choose a valid starter checklist.");
    const today = studioDate();
    const groups = template === "both" ? ["launch","care"] : [template];
    const present = new Set(list("tasks",clientId).map(task=>task.templateKey));
    let added = 0;
    for (const group of groups) {
      for (const [key,title] of checklistTemplates[group]) {
        const templateKey = group === "care" ? group + ":" + today.slice(0,7) + ":" + key : group + ":" + key;
        if (!present.has(templateKey)) {
          put("tasks",{clientId,title,due:"",status:"todo",templateKey,checklist:group});
          added++;
        }
      }
    }
    return added;
  }
  function publishReceipt(d) {
    if (d.kind !== "receipt" || d.status !== "draft") fail(409,"Only a receipt draft can be published.");
    return put("documents",{...d,status:"ready",issuedAt:now()});
  }
  function draftToSent(doc) {
    if (doc.kind !== "invoice" || doc.status !== "draft") fail(409,"Only draft invoices can be published.");
    return put("documents",{...doc,status:"sent",issuedAt:now()});
  }
  async function act(body,user) {
    switch (body.action) {
      case "saveClient": {
        owner(user);
        const old = body.id ? requireRecord("clients",body.id) : {};
        const address = email(body.email);
        const account = db.prepare("SELECT * FROM users WHERE email=?").get(address);
        if ((account && (account.role === "owner" || account.clientId !== old.id)) || list("clients").some(c=>c.email===address && c.id!==old.id))
          fail(409,"That email already belongs to another account.");
        const fields = {name:str(body.name,120,"Name"),email:address,website:website(body.website),
          plan:str(body.plan,160,"Plan",false),status:option(body.status,values.client)};
        return transaction(() => {
          const saved = put("clients",{...old,...fields});
          if (old.id) {
            const login = db.prepare("SELECT id FROM users WHERE clientId=?").get(old.id);
            if (old.email !== address || fields.status === "paused") {
              db.prepare("DELETE FROM invites WHERE clientId=?").run(old.id);
              if (login) db.prepare("DELETE FROM sessions WHERE userId=?").run(login.id);
            }
            if (login && old.email === address) db.prepare("UPDATE users SET name=? WHERE id=?").run(fields.name,login.id);
            if (login && old.email !== address) db.prepare("DELETE FROM users WHERE id=?").run(login.id);
          }
          const added = addChecklist(saved.id,body.template);
          const url = body.createInvite === true ? makeInvite(saved) : undefined;
          return { client:saved, added, ...(url ? {url} : {}) };
        });
      }
      case "invite": {
        owner(user);
        return {url:makeInvite(requireRecord("clients",body.clientId))};
      }
      case "applyChecklist": {
        owner(user);
        const c = requireRecord("clients",body.clientId);
        return transaction(()=>({added:addChecklist(c.id,body.template)}));
      }
      case "taskFromTicket": {
        owner(user);
        const t = requireRecord("tickets",body.id);
        if (!t.clientId) fail(409,"Assign this request to a client first.");
        // Derive the client from the saved ticket, never from form input.
        // Copy only the title explicitly reviewed by the owner, not the thread.
        return transaction(() => {
          const existing = list("tasks",t.clientId).find(task=>task.sourceTicketId===t.id);
          if (existing) return {task:existing,created:false};
          return {task:put("tasks",{clientId:t.clientId,sourceTicketId:t.id,
            title:str(body.title,180,"Task"),due:date(body.due,"Due date"),status:"todo"}),created:true};
        });
      }
      case "saveTask": {
        owner(user);
        const old = body.id ? requireRecord("tasks",body.id) : {};
        const c = requireRecord("clients",body.clientId);
        if (old.sourceTicketId && old.clientId !== c.id) fail(409,"A task linked to a request must stay with that client.");
        const provenance = old.clientId && old.clientId !== c.id ? {templateKey:null,checklist:null} : {};
        return { task:put("tasks",{...old,...provenance,clientId:c.id,title:str(body.title,180,"Task"),due:date(body.due,"Due date"),status:option(body.status,values.task)}) };
      }
      case "taskStatus": {
        owner(user);
        const t = requireRecord("tasks",body.id);
        return {task:put("tasks",{...t,status:option(body.status,values.task)})};
      }
      case "deleteTask": {
        owner(user);
        const t = requireRecord("tasks",body.id);
        db.prepare("DELETE FROM records WHERE kind='tasks' AND id=?").run(t.id);
        return {};
      }
      case "newTicket": {
        clientUser(user);
        return { ticket:put("tickets",{clientId:user.clientId,subject:str(body.subject,160,"Subject"),body:str(body.body,6000,"Question"),status:"open",source:"portal",from:user.email}) };
      }
      case "ticketStatus": {
        owner(user);
        const t = requireRecord("tickets",body.id);
        return {ticket:put("tickets",{...t,status:option(body.status,values.ticket)})};
      }
      case "assignTicket": {
        owner(user);
        const t = requireRecord("tickets",body.id);
        if (t.source !== "email") fail(409,"A portal request cannot be moved between client accounts.");
        const clientId = body.clientId ? requireRecord("clients",body.clientId).id : null;
        if (clientId !== t.clientId && t.clientId &&
            list("tasks",t.clientId).some(task=>task.sourceTicketId===t.id))
          fail(409,"Remove the linked checklist task before reassigning this request.");
        return {ticket:put("tickets",{...t,clientId})};
      }
      case "reply": {
        const t = requireRecord("tickets",body.id,user);
        if (user.role === "client" && t.source !== "portal") fail(404,"Not found.");
        const internal = user.role === "owner" && (body.internal === true || t.source === "email");
        const messageBody = str(body.body,6000,"Reply");
        return transaction(() => {
          if (user.role === "client" && t.status !== "open") put("tickets",{...t,status:"open"});
          return {message:put("messages",{clientId:t.clientId,ticketId:t.id,body:messageBody,author:user.name,internal})};
        });
      }
      case "emailReply": {
        owner(user);
        const t = requireRecord("tickets",body.id);
        if (t.source !== "email") fail(409,"Use a portal reply for this ticket.");
        const text = str(body.body,6000,"Reply");
        const address = email(t.from.match(/<([^<>]+)>\s*$/)?.[1] || t.from);
        const key = "cortelis-reply/" + hash(t.id + "\0" + text);
        if (!list("messages").some(m=>m.deliveryKey===key)) {
          if (activeSends.has(key)) fail(409,"This reply is already sending.");
          const needsHold = mailer.transport === "gmail";
          if (needsHold && get("mailHolds",key)) fail(409,"Check Gmail Sent before re-sending this reply. If needed, finish it from Gmail.");
          activeSends.add(key);
          try {
            if (needsHold) put("mailHolds",{id:key});
            try { await mailer.reply(address,t,text,key); }
            catch (err) {
              if (needsHold && err.uncertain) fail(502,"Gmail did not confirm delivery. Check Gmail Sent before re-sending.");
              if (needsHold) db.prepare("DELETE FROM records WHERE kind='mailHolds' AND id=?").run(key);
              fail(502,"The email provider did not accept the reply. Check mail setup and retry.");
            }
            transaction(() => {
              put("messages",{clientId:t.clientId,ticketId:t.id,body:text,author:user.name,internal:true,deliveryKey:key});
              if (needsHold) db.prepare("DELETE FROM records WHERE kind='mailHolds' AND id=?").run(key);
            });
          } finally { activeSends.delete(key); }
        }
        return { mailMode:mailer.mode };
      }
      case "requestAppointment": {
        clientUser(user);
        return { appointment:put("appointments",{clientId:user.clientId,title:str(body.title,160,"Appointment"),preferred:str(body.preferred,180,"Preferred date and time"),notes:str(body.notes,2000,"Notes",false),status:"requested"}) };
      }
      case "appointmentStatus": {
        owner(user);
        const a = requireRecord("appointments",body.id);
        return { appointment:put("appointments",{...a,status:option(body.status,values.appointment)}) };
      }
      case "draftInvoice": {
        owner(user);
        const c = requireRecord("clients",body.clientId);
        if (!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 30) fail(400,"Enter 1 to 30 line items.");
        const lines = body.lines.map(l => {
          if (!l || !Number.isSafeInteger(l.quantity) || !Number.isSafeInteger(l.unitCents) || l.quantity < 1 || l.quantity > 1000 || l.unitCents < 0 || l.unitCents > 10000000)
            fail(400,"Use a whole-number quantity and a valid price.");
          return {description:str(l.description,200,"Item description"),quantity:l.quantity,unitCents:l.unitCents};
        });
        const totalCents = lines.reduce((sum,l)=>sum+l.quantity*l.unitCents,0);
        if (totalCents < 1 || totalCents > 100000000) fail(400,"Enter a total between $0.01 and $1,000,000.");
        const due = date(body.due,"Due date");
        const old = body.id ? requireRecord("documents",body.id) : null;
        if (old && (old.kind !== "invoice" || old.status !== "draft" || old.deliveryHold || activeSends.has(old.id))) fail(409,"Only an unsent draft can be edited.");
        return transaction(() => {
          const number = old?.number || `INV-${String(next("invoice")).padStart(5,"0")}`;
          return {document:put("documents",{...old,clientId:c.id,kind:"invoice",number,status:"draft",lines,totalCents,due,issuedAt:null,
            clientSnapshot:{name:c.name,email:c.email}})};
        });
      }
      case "publishInvoice": {
        owner(user);
        const d = requireRecord("documents",body.id);
        if (activeSends.has(d.id) || d.deliveryHold) fail(409,"Resolve the email attempt before publishing.");
        return {document:draftToSent(d)};
      }
      case "saveReceipt": {
        owner(user);
        const d = requireRecord("documents",body.id);
        if (d.kind !== "receipt" || d.status !== "draft" || d.deliveryHold || activeSends.has(d.id))
          fail(409,"Only an unsent receipt draft can be edited.");
        const paidOn = date(body.paidOn,"Payment date",true);
        if (paidOn > studioDate()) fail(400,"Enter a payment date that is not in the future.");
        return {document:put("documents",{...d,paidOn,
          notes:str(body.notes,1200,"Notes",false),reference:str(body.reference,120,"Payment reference",false),
          method:str(body.method,100,"Payment method")})};
      }
      case "publishReceipt": {
        owner(user);
        const d = requireRecord("documents",body.id);
        if (d.deliveryHold || activeSends.has(d.id)) fail(409,"Resolve the email attempt before publishing.");
        return {document:publishReceipt(d)};
      }
      case "resolveDocumentDelivery": {
        owner(user);
        const d = requireRecord("documents",body.id);
        if (!d.deliveryHold || activeSends.has(d.id)) fail(409,"There is no paused send to review.");
        const outcome = option(body.outcome,["sent","notSent"]);
        return {document:put("documents",{...d,deliveryHold:false,...(outcome==="sent" ? {
          mailId:"confirmed-in-sent-folder",status:d.status==="paid" ? "paid" : "sent",issuedAt:d.issuedAt || now()
        } : {})})};
      }
      case "sendDocument": {
        owner(user);
        const d = requireRecord("documents",body.id);
        if (d.mailId) fail(409,"This document has already been accepted by the mail provider.");
        if (activeSends.has(d.id)) fail(409,"This document is already being sent.");
        if (d.deliveryHold) fail(409,"Check Gmail Sent and resolve the previous attempt before sending again.");
        if (mailer.mode === "disabled") fail(503,"Connect a verified email sender first, or publish the invoice without emailing it.");
        const c = requireRecord("clients",d.clientId);
        if (c.email !== d.clientSnapshot?.email) fail(409,"The billing email changed. Review the document before sending it.");
        activeSends.add(d.id);
        // Gmail does not guarantee deduplication. Persist this hold before the
        // network call so a restart cannot turn an uncertain send into a retry.
        const needsHold = mailer.transport === "gmail";
        try {
          if (needsHold) put("documents",{...d,deliveryHold:true});
          let result;
          try { result = await mailer.send(d,c,origin,issuer.instructions); }
          catch (err) {
            if (needsHold && err.uncertain) fail(502,"Gmail did not confirm the result. Check Gmail Sent before retrying.");
            if (needsHold) put("documents",{...requireRecord("documents",d.id),deliveryHold:false});
            fail(502,"The email provider did not accept this send. Check mail setup and retry.");
          }
          const latest = requireRecord("documents",d.id);
          return {document:put("documents",{...latest,deliveryHold:false,mailId:result.id,status:latest.status === "paid" ? "paid" : "sent",issuedAt:latest.issuedAt || now()}),mailMode:mailer.mode};
        } finally { activeSends.delete(d.id); }
      }
      case "recordPayment": {
        owner(user);
        const method = str(body.method,100,"Payment method");
        const paidOn = date(body.paidOn,"Payment date") || studioDate();
        if (paidOn > studioDate()) fail(400,"Enter a payment date that is not in the future.");
        return transaction(() => {
          const d = requireRecord("documents",body.id);
          if (d.kind !== "invoice" || d.status !== "sent") fail(409,"Only a published, unpaid invoice can be marked paid.");
          const invoice = put("documents",{...d,status:"paid"});
          const receipt = put("documents",{clientId:d.clientId,kind:"receipt",number:`REC-${String(next("receipt")).padStart(5,"0")}`,status:"draft",
            lines:d.lines,totalCents:d.totalCents,issuedAt:null,paidOn,method,notes:"",reference:"",
            invoiceId:d.id,invoiceNumber:d.number,clientSnapshot:d.clientSnapshot});
          return {invoice,receipt};
        });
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
      const path = new URL(req.url,origin).pathname;
      const user = getUser(req);
      if (req.method === "GET") {
        if (path === "/health") return json(res,200,{ok:true});
        if (path === "/") return redirect(res,user ? (user.role==="owner"?"/owner":"/client") : "/login");
        if (path === "/login" || path === "/activate") return serve(res,"login.html");
        if (path === "/owner" || path === "/client")
          return !user ? redirect(res,"/login") : path !== "/" + user.role ? redirect(res,"/" + user.role) : serve(res,user.role + ".html");
        if (assets.includes(path.slice(1)) && !path.endsWith(".html")) return serve(res,path.slice(1));
        if (path === "/api/me" || path === "/api/data") {
          if (!user) fail(401,"Sign in first.");
          return json(res,200,path === "/api/me" ? {user:exposed(user)} : scoped(user));
        }
        if (/^\/document\/[\w-]+$/.test(path)) {
          if (!user) return redirect(res,"/login?next=" + encodeURIComponent(path));
          const d = requireRecord("documents",path.split("/").at(-1),user);
          if (user.role === "client" && d.status === "draft") fail(404,"Not found.");
          const client = d.clientSnapshot || requireRecord("clients",d.clientId);
          res.writeHead(200,{"Content-Type":"text/html; charset=utf-8"});
          return res.end(documentHtml(d,client,issuer,user.role === "owner"));
        }
        fail(404,"Not found.");
      }
      if (req.method !== "POST") fail(405,"Method not allowed.");

      // Webhooks use their provider signature instead of browser cookies.
      if (path === "/api/webhook/resend") {
        const raw = await rawBody(req);
        let event;
        try { event = mailer.verify(raw,req.headers); } catch { fail(400,"Invalid webhook signature."); }
        if (!event) fail(404,"Inbound email is not configured.");
        if (event.type !== "email.received") return json(res,200,{ok:true});
        const id = str(event.data?.email_id,128,"Email ID");
        if (db.prepare("SELECT id FROM records WHERE emailId=?").get(id)) return json(res,200,{ok:true});
        let message;
        try { message = await mailer.receive(id); }
        catch { fail(502,"Could not retrieve email. The provider may retry."); }
        // Never expose HTML email or auto-link by sender: the From field alone
        // does not prove who owns a client account.
        transaction(() => {
          if (!db.prepare("SELECT id FROM records WHERE emailId=?").get(id))
            put("tickets",{clientId:null,subject:String(message.subject || "(No subject)").slice(0,160),
              body:String(message.text || "This email has no plain-text body. Read the original in your email provider.").slice(0,12000),
              status:"open",source:"email",from:String(message.from || "").slice(0,254),
              emailMessageId:String(message.message_id || "").slice(0,254)},id);
        });
        return json(res,200,{ok:true});
      }

      if (req.headers.origin && req.headers.origin !== origin) fail(403,"Request origin does not match the portal.");
      if (req.headers["sec-fetch-site"] === "cross-site") fail(403,"Cross-site requests are not allowed.");
      const body = await jsonBody(req);
      if (path === "/api/auth/login") {
        const address = email(body.email);
        if (limited("login:"+hash(address),12,15*60_000) || limited("global-login",120,60_000)) fail(429,"Too many attempts. Try again shortly.");
        const candidate = db.prepare("SELECT * FROM users WHERE email=?").get(address);
        const pw = typeof body.password === "string" && body.password.length <= 128 ? body.password : "";
        if (!await correctPassword(pw,candidate?.password) ||
            db.prepare("SELECT password FROM users WHERE id=?").get(candidate?.id || "")?.password !== candidate?.password ||
            (candidate?.role === "client" && get("clients",candidate.clientId)?.status !== "active"))
          fail(401,"Email or password is incorrect, or access is paused.");
        db.prepare("DELETE FROM limits WHERE key=?").run("login:"+hash(address));
        return json(res,200,startSession(req,res,candidate));
      }
      if (path === "/api/auth/activate") {
        if (limited("global-activate",60,60_000)) fail(429,"Too many attempts. Try again shortly.");
        const code = str(body.token,100,"Invite");
        const current = () => db.prepare("SELECT clientId FROM invites WHERE token=? AND expires>?").get(hash(code),Date.now());
        if (!current()) fail(410,"That invite is expired or already used. Ask the studio for a new one.");
        const pass = await hashedPassword(password(body.password));
        const u = transaction(() => {
          const invite = current();
          if (!invite) fail(410,"That invite is expired or already used.");
          const c = requireRecord("clients",invite.clientId);
          if (c.status !== "active") fail(403,"Your portal access is paused.");
          const existing = db.prepare("SELECT * FROM users WHERE email=?").get(c.email);
          if (existing && existing.clientId !== c.id) fail(409,"This email already belongs to a different account.");
          const id = existing?.id || randomUUID();
          if (existing) {
            db.prepare("UPDATE users SET password=?,name=? WHERE id=?").run(pass,c.name,id);
            db.prepare("DELETE FROM sessions WHERE userId=?").run(id);
          } else db.prepare("INSERT INTO users VALUES (?,?,?,'client',?,?)").run(id,c.email,c.name,c.id,pass);
          db.prepare("DELETE FROM invites WHERE token=?").run(hash(code));
          return {id,email:c.email,name:c.name,role:"client"};
        });
        return json(res,200,startSession(req,res,u));
      }
      if (path === "/api/auth/logout") {
        const value = sessionToken(req);
        if (value) db.prepare("DELETE FROM sessions WHERE token=?").run(hash(value));
        sessionCookie(res,"",0);
        return json(res,200,{ok:true});
      }
      if (path === "/api/action") {
        if (!user) fail(401,"Sign in first.");
        if (limited("actions:"+user.id,100,60_000)) fail(429,"Too many actions. Try again in a minute.");
        return json(res,200,{ok:true,...await act(body,user)});
      }
      fail(404,"Not found.");
    } catch (error) {
      if (!error.status) console.error(error.name, error.code || "unexpected server error");
      if (!res.headersSent) json(res,error.status || 500,{error:error.status ? error.message : "The portal could not complete this request."});
      else res.end();
    }
  }
  const http = createServer(handler);
  http.requestTimeout = 20_000;
  http.headersTimeout = 12_000;
  http.on("close",()=>db.close());
  return http;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await makePortal();
  const port = Number(process.env.PORT || 4317);
  server.listen(port,process.env.HOST || (process.env.NODE_ENV==="production" ? "0.0.0.0" : "127.0.0.1"),
    () => console.log(`Cortelis portal listening on port ${port}`));
}
