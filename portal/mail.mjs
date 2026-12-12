import { Webhook } from "svix";
import * as vercelConnect from "@vercel/connect";
import { money } from "./documents.mjs";

const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/";

// These fields are single addresses, never display names or recipient lists.
function mailbox(input, field) {
  if (typeof input !== "string" || /[\u0000-\u001f\u007f]/.test(input) ||
      input.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(input.trim())) {
    throw new Error(field + " must be one email address.");
  }
  return input.trim();
}
const headerText = value => String(value || "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
const gmailUnknown = () => Object.assign(new Error("Gmail acceptance is unknown. Check Sent before retrying."), {uncertain:true});
export class GmailSetupError extends Error {}

// Only provider enums influence the message. Never show or log raw Google
// responses: they can contain account details and request metadata.
async function gmailRejected(response, details) {
  const payload = details ?? await response.json().catch(() => null);
  const reasons = [payload?.error?.errors,payload?.error?.details].flatMap(value => Array.isArray(value) ? value : []).map(item => item?.reason);
  if (reasons.some(reason => ["SERVICE_DISABLED","accessNotConfigured"].includes(reason)))
    return new GmailSetupError("Enable Gmail API in the Google Cloud project that created this connector’s Client ID, then retry.");
  if (response.status === 401 || reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT"))
    return new GmailSetupError("Google rejected the current permission. Reconnect Gmail under Inbox with the send-only permission.");
  if (response.status === 429 || reasons.some(reason => ["rateLimitExceeded","userRateLimitExceeded"].includes(reason)))
    return new GmailSetupError("Gmail is limiting sends. Wait before trying again.");
  if (response.status === 403 || response.status === 404)
    return new GmailSetupError("Gmail denied access to the studio mailbox. Confirm you authorized the studio Gmail account and enabled Gmail API in its connector project.");
  return new GmailSetupError("Gmail rejected the email (HTTP " + response.status + "). Check the recipient address and mail setup before retrying.");
}

// Encode UTF-8 mail subjects in RFC 2047 words: a character never straddles
// encoded words, and continuation lines start with a folding space.
function mimeSubject(value) {
  let group = "";
  const words = [];
  const word = text => "=?UTF-8?B?" + Buffer.from(text).toString("base64") + "?=";
  for (const character of headerText(value)) {
    if (Buffer.byteLength(group + character) > 42) {
      words.push(word(group));
      group = "";
    }
    group += character;
  }
  if (group) words.push(word(group));
  return words.join("\r\n ");
}

function gmailMime(message, from, replyTo) {
  const messageText = String(message.text).replace(/\r\n|\r|\n/g,"\r\n");
  const body = Buffer.from(messageText, "utf8").toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
  const headers = [
    "From: Flourish Web Studio <" + from + ">",
    "To: " + mailbox(message.to[0], "Recipient"),
    ...(replyTo ? ["Reply-To: " + replyTo] : []),
    "Subject: " + mimeSubject(message.subject),
    ...(message.headers ? [
      "In-Reply-To: " + message.headers["In-Reply-To"],
      "References: " + message.headers.References
    ] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  return Buffer.from(headers.join("\r\n") + "\r\n\r\n" + body + "\r\n").toString("base64url");
}

function makeGmailSender(env, fetcher, from, replyTo, connectAccess) {
  let accessToken;
  let expiresAt = 0;
  let refreshing;
  async function refreshToken() {
    // The owner grants offline access with the gmail.send scope during setup.
    // The refresh request does not request additional scopes or mailbox access.
    let response, result;
    try {
      response = await fetcher(GOOGLE_TOKEN, {
        method:"POST", redirect:"error",
        headers:{"Content-Type":"application/x-www-form-urlencoded"},
        body:new URLSearchParams({
          grant_type:"refresh_token",
          client_id:env.GMAIL_CLIENT_ID,
          client_secret:env.GMAIL_CLIENT_SECRET,
          refresh_token:env.GMAIL_REFRESH_TOKEN,
        }),
        signal:AbortSignal.timeout(8000),
      });
      if (response.ok) result = await response.json();
    } catch {
      throw new Error("Could not refresh Gmail authorization. No message was submitted.");
    }
    if (!response.ok || typeof result?.access_token !== "string" || !result.access_token) {
      throw new Error("Gmail authorization was rejected. Reconnect the sender before trying again.");
    }
    if (typeof result.scope === "string" &&
        (result.scope.trim().split(/\s+/).length !== 1 || result.scope.trim() !== GMAIL_SEND_SCOPE)) {
      throw new Error("Authorize the Gmail sender with only the gmail.send scope.");
    }
    accessToken = result.access_token;
    const lifetime = Number(result.expires_in);
    expiresAt = Date.now() + Math.max(0, (Number.isFinite(lifetime) ? lifetime : 0) - 60) * 1000;
    return accessToken;
  }
  async function getToken() {
    if (connectAccess) return connectAccess();
    if (accessToken && Date.now() < expiresAt) return accessToken;
    if (!refreshing) refreshing = refreshToken().finally(() => { refreshing = undefined; });
    return refreshing;
  }
  return async function sendGmail(message) {
    // Validate and encode before requesting authorization or submitting an email.
    const raw = gmailMime(message, from, replyTo);
    const access = await getToken();
    let response;
    try {
      // Address the authorized user directly rather than silently sending from
      // whichever Google account happens to own a configured refresh token.
      response = await fetcher(GMAIL_API + encodeURIComponent(from) + "/messages/send", {
        method:"POST", redirect:"error",
        headers:{Authorization:"Bearer " + access,"Content-Type":"application/json"},
        body:JSON.stringify({raw}),
        signal:AbortSignal.timeout(8000),
      });
    } catch {
      throw gmailUnknown();
    }
    if (response.status >= 500 || (response.status < 400 && !response.ok)) throw gmailUnknown();
    if (!response.ok) {
      if (response.status === 401) { accessToken = undefined; expiresAt = 0; }
      throw await gmailRejected(response);
    }
    let result;
    try { result = await response.json(); } catch { throw gmailUnknown(); }
    if (typeof result?.id !== "string" || !result.id.trim()) throw gmailUnknown();
    return { id:result.id };
  };
}

export function buildMailer(env, fetcher = fetch, connect = vercelConnect) {
  const selected = env.MAIL_TRANSPORT || (env.RESEND_API_KEY && env.MAIL_FROM ? "resend" : "");
  let transport = "none";
  let gmail;
  let gmailAuthorization;
  const replyTo = env.MAIL_REPLY_TO ? mailbox(env.MAIL_REPLY_TO, "MAIL_REPLY_TO") : "";
  if (selected === "gmail-connect" && env.GMAIL_FROM && /^google\/[\w-]+$/.test(env.GMAIL_CONNECTOR || "")) {
    const from = mailbox(env.GMAIL_FROM, "GMAIL_FROM");
    const connector = env.GMAIL_CONNECTOR;
    // One configured studio mailbox. Neither the account nor the OAuth scope
    // can be chosen by client requests, ticket content, or UI parameters.
    const params = () => ({subject:{type:"user",id:"studio-gmail:"+from.toLowerCase()},scopes:[GMAIL_SEND_SCOPE]});
    const getResponse = async () => {
      const data = await connect.getTokenResponse(connector,params());
      const declared = data.metadata?.scope;
      if (typeof declared === "string" && declared.trim() !== GMAIL_SEND_SCOPE)
        throw new Error("Reconnect Gmail with only the send permission.");
      if (typeof data.token !== "string" || !data.token) throw new Error("Gmail authorization did not return a token.");
      return data.token;
    };
    gmailAuthorization = async (origin) => {
      let access;
      try { access = await getResponse(); }
      catch (error) { if (!(error instanceof connect.UserAuthorizationRequiredError) && !(error instanceof connect.NoValidTokenError)) throw error; }
      if (access) {
        // Google requires a Message with recipient(s) to send anything.
        // An empty object has no message, draft ID, or recipient. This
        // lets the owner check for setup failures without issuing an invoice.
        let probe;
        try {
          probe = await fetcher(GMAIL_API + encodeURIComponent(from) + "/messages/send", {
            method:"POST",redirect:"error",headers:{Authorization:"Bearer "+access,"Content-Type":"application/json"},
            body:"{}",signal:AbortSignal.timeout(8000)
          });
        } catch { throw new GmailSetupError("Gmail did not respond to the setup check. No email was submitted."); }
        const details = await probe.json().catch(() => null);
        if (probe.status === 400 && details?.error?.status === "INVALID_ARGUMENT") return {connected:true};
        if (!probe.ok) throw await gmailRejected(probe,details || {});
        throw new GmailSetupError("Gmail returned an unexpected response to the setup check.");
      }
      const consent = await connect.startAuthorization(connector,params(),{callbackUrl:origin+"/owner#inbox",expiresInMs:15*60_000});
      const target = new URL(consent.url);
      if (target.protocol !== "https:" || !["connect.vercel.com","vercel.com"].includes(target.hostname) || target.username || target.password)
        throw new Error("Unexpected Gmail consent destination.");
      return { connected:false, authorizationUrl:target.href };
    };
    gmail = makeGmailSender(env,fetcher,from,replyTo,async () => {
      try { return await getResponse(); }
      catch { throw new GmailSetupError("Gmail is not ready to send. Use Connect Gmail in your inbox before retrying."); }
    });
    transport = "gmail";
  } else if (selected === "gmail" && env.GMAIL_FROM && env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN) {
    const from = mailbox(env.GMAIL_FROM, "GMAIL_FROM");
    gmail = makeGmailSender(env, fetcher, from, replyTo);
    transport = "gmail";
  } else if (selected === "resend" && env.RESEND_API_KEY && env.MAIL_FROM) {
    transport = "resend";
  }
  const mode = transport !== "none" ? "live" : selected || env.NODE_ENV === "production" ? "disabled" : "sandbox";
  async function provider(path, action = {}) {
    const response = await fetcher("https://api.resend.com" + path, {
      method: action.method || "GET",
      headers: {
        Authorization: "Bearer " + env.RESEND_API_KEY,
        ...(action.body ? {"Content-Type":"application/json"} : {}),
        ...(action.key ? {"Idempotency-Key":action.key} : {}),
      },
      ...(action.body ? { body: JSON.stringify(action.body) } : {}),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error("Mail provider returned HTTP " + response.status);
    return response.json();
  }
  async function deliver(message, key) {
    if (transport === "gmail") return gmail(message);
    const result = await provider("/emails", {method:"POST",key,body:{
      from:env.MAIL_FROM,...message,...(replyTo ? {reply_to:replyTo} : {}),
    }});
    if (typeof result?.id !== "string" || !result.id.trim()) throw new Error("Mail provider did not confirm acceptance.");
    return result;
  }
  return {
    mode,
    transport,
    gmailAuthorization,
    async send(doc, client, origin, instructions) {
      if (mode === "disabled") throw new Error("Connect a verified sender before sending documents.");
      if (mode === "sandbox") return { id: "sandbox-" + doc.id };
      const receipt = doc.kind === "receipt";
      const title = receipt ? "Receipt" : "Invoice";
      const lines = doc.lines.map(l => l.quantity + " × " + l.description + " at " + money(l.unitCents)).join("\n");
      const details = receipt ? [
        doc.invoiceNumber && "Original invoice: " + doc.invoiceNumber,
        doc.paidOn && "Paid on: " + doc.paidOn,
        doc.method && "Payment method: " + doc.method,
        doc.reference && "Payment reference: " + doc.reference,
        doc.notes && "Notes: " + doc.notes,
      ] : [doc.due && "Due: " + doc.due, doc.status !== "paid" && (doc.stripeInvoiceUrl
        ? "Pay securely online: " + doc.stripeInvoiceUrl : instructions)];
      const text = [
        "Hi " + client.name + ",", "", "Your Flourish Web Studio " + title.toLowerCase() + " " + doc.number + ":", "",
        lines, "Total: " + money(doc.totalCents) + " USD",
        ...details.filter(Boolean), "", "View or save a copy after signing in: " + origin + "/document/" + encodeURIComponent(doc.id),
      ].join("\n");
      return deliver({to:[client.email],subject:"Flourish Web Studio | " + title + " " + headerText(doc.number),text},
        "cortelis-document/" + doc.id);
    },
    async reply(to, ticket, text, key) {
      if (mode === "disabled") throw new Error("Mail is disabled.");
      if (mode === "sandbox") return {id:"sandbox-reply"};
      const sourceId = ticket.emailMessageId || "";
      const reference = sourceId === sourceId.trim() && /^<[^<>\s\u0000-\u001f\u007f]+>$/.test(sourceId) ? sourceId : null;
      return deliver({
        to:[to],subject:"Re: " + headerText(ticket.subject),text,
        ...(reference ? {headers:{"In-Reply-To":reference,References:reference}} : {})
      },key);
    },
    verify(raw, headers) {
      if (!env.RESEND_WEBHOOK_SECRET) return null;
      const selectedHeaders = Object.fromEntries(["svix-id","svix-timestamp","svix-signature"].map(k => [k, headers[k] || ""]));
      return new Webhook(env.RESEND_WEBHOOK_SECRET).verify(raw, selectedHeaders);
    },
    receive(emailId) {
      if (!env.RESEND_API_KEY) throw new Error("Incoming mail API key is not configured.");
      return provider("/emails/receiving/" + encodeURIComponent(emailId));
    }
  };
}
