import { Webhook } from "svix";
import { money } from "./documents.mjs";

export function buildMailer(env, fetcher = fetch) {
  const mode = env.RESEND_API_KEY && env.MAIL_FROM ? "live" : env.NODE_ENV === "production" ? "disabled" : "sandbox";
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
  return {
    mode,
    async send(doc, client, origin, instructions) {
      if (mode === "disabled") throw new Error("Connect a verified sender before sending documents.");
      if (mode === "sandbox") return { id: "sandbox-" + doc.id };
      const title = doc.kind === "receipt" ? "Receipt" : "Invoice";
      const lines = doc.lines.map(l => `${l.quantity} × ${l.description} at ${money(l.unitCents)}`).join("\n");
      const text = [
        `Hi ${client.name},`, "", `Your Cortelis Studio ${title.toLowerCase()} ${doc.number}:`, "",
        lines, `Total: ${money(doc.totalCents)} USD`,
        doc.kind === "receipt" ? `Payment method: ${doc.method}` : (doc.due ? `Due: ${doc.due}` : ""),
        doc.kind === "invoice" ? instructions : "",
        "", `View or save a copy after signing in: ${origin}/document/${doc.id}`
      ].filter(Boolean).join("\n");
      const result = await provider("/emails", { method:"POST", key:"cortelis-document/" + doc.id,
        body: { from:env.MAIL_FROM, to:[client.email], subject:`Cortelis Studio | ${title} ${doc.number}`, text } });
      if (!result.id) throw new Error("Mail provider did not confirm acceptance.");
      return result;
    },
    async reply(to, ticket, text, key) {
      if (mode === "disabled") throw new Error("Mail is disabled.");
      if (mode === "sandbox") return {id:"sandbox-reply"};
      const reference = /^<[^<>\s]+>$/.test(ticket.emailMessageId || "") ? ticket.emailMessageId : null;
      const result = await provider("/emails",{method:"POST",key,body:{
        from:env.MAIL_FROM,to:[to],subject:"Re: " + ticket.subject.replace(/[\r\n]+/g," "),text,
        ...(reference ? {headers:{"In-Reply-To":reference,References:reference}} : {})
      }});
      if (!result.id) throw new Error("Mail provider did not confirm acceptance.");
      return result;
    },
    verify(raw, headers) {
      if (!env.RESEND_WEBHOOK_SECRET) return null;
      const selected = Object.fromEntries(["svix-id","svix-timestamp","svix-signature"].map(k => [k, headers[k] || ""]));
      return new Webhook(env.RESEND_WEBHOOK_SECRET).verify(raw, selected);
    },
    receive(emailId) {
      if (!env.RESEND_API_KEY) throw new Error("Incoming mail API key is not configured.");
      return provider("/emails/receiving/" + encodeURIComponent(emailId));
    }
  };
}
