// Render a printable invoice or receipt. All customer-provided strings are
// escaped, and the server checks authorization before calling this function.
export const money = cents => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const esc = val => String(val ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const date = val => val ? new Date(val.length === 10 ? val + "T12:00:00Z" : val).toLocaleDateString("en-US", { timeZone:"America/Denver", dateStyle:"medium" }) : "—";

// Same allowlist as the client Billing view. Review is not a payment action.
function stripeInvoiceLink(doc) {
  if (doc.kind !== "invoice" || doc.status !== "sent" || doc.voidRequest || !doc.stripeInvoiceUrl) return "";
  try {
    const url = new URL(doc.stripeInvoiceUrl);
    return url.origin === "https://invoice.stripe.com" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}
function paymentSummary(doc, issuer) {
  if (doc.kind !== "invoice" || doc.status !== "sent") return "";
  if (doc.voidRequest) return '<section class="payment-summary"><h2>Payment paused</h2><p>Flourish is reviewing this invoice. Do not pay while this is being reviewed.</p></section>';
  const stripe = stripeInvoiceLink(doc);
  const due = doc.due ? "Due " + esc(date(doc.due)) : stripe ? "See Stripe for the due date" : "No due date listed";
  return `<section class="payment-summary"><h2>Payment summary</h2><p><strong>${stripe ? "Balance shown in Flourish" : "Amount due"}: ${money(doc.totalCents)}</strong></p>
  <p>${due}</p>${stripe ? `<p><a href="${esc(stripe)}" rel="noreferrer">Review this invoice on Stripe</a></p><p>Stripe shows the current amount before you pay. This link is for this invoice only, not recurring billing.</p>` :
    issuer.instructions ? `<h2>Payment instructions</h2><p>${esc(issuer.instructions)}</p>` :
      '<p>No online payment link. Contact Flourish for payment instructions.</p>'}</section>`;
}
export function documentHtml(doc, client, issuer, isOwner, manualRefunds = []) {
  const title = doc.kind === "receipt" ? "Receipt" : "Invoice";
  const status = doc.status === "void" ? "Canceled" : doc.kind === "receipt" && doc.status !== "draft" ? "Paid" : doc.status;
  const heading = title + " " + doc.number;
  const open = doc.kind === "invoice" && doc.status === "sent";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(heading)} | Flourish Web Studio</title><link rel="stylesheet" href="/print.css"><script src="/print.js" defer></script></head>
<body><div class="toolbar"><a href="${isOwner ? "/owner" : "/client"}">← Back to ${isOwner ? "workspace" : "portal"}</a><button type="button" id="print">Print or save PDF</button></div>
<main><header><div><p class="eyebrow">FLOURISH WEB STUDIO</p><h1>${esc(title)}</h1><p>${esc(doc.number)}</p></div><span class="badge">${esc(status)}</span></header>
<div class="summary"><div><h2>From</h2><p>${esc(issuer.name)}<br>${esc(issuer.email)}<br>${esc(issuer.address)}</p></div>
<div><h2>${doc.kind === "receipt" ? "Received from" : "Bill to"}</h2><p>${esc(client.name)}<br>${esc(client.email)}</p></div>
<div><h2>Issued</h2><p>${doc.issuedAt ? esc(date(doc.issuedAt)) : "Not issued yet"}</p>${doc.kind === "receipt" && doc.paidOn ? "<h2>Payment received</h2><p>" + esc(date(doc.paidOn)) + "</p>" : ""}</div></div>
${paymentSummary(doc,issuer)}
<table><caption>Itemized services (USD)</caption><thead><tr><th scope="col">Service</th><th scope="col">Qty</th><th scope="col">Rate</th><th scope="col">Amount</th></tr></thead><tbody>
${doc.lines.map(line => `<tr><td>${esc(line.description)}</td><td>${line.quantity}</td><td>${money(line.unitCents)}</td><td>${money(line.quantity * line.unitCents)}</td></tr>`).join("")}</tbody></table>
<p class="total">${doc.kind === "receipt" ? "Amount paid" : "Invoice total"} <strong>${money(doc.totalCents)}</strong></p>
${doc.kind === "receipt" ? `<p class="fine">Invoice: ${esc(doc.invoiceNumber)} · Payment method: ${esc(doc.method)}</p>${doc.reference ? `<p class="fine">Reference: ${esc(doc.reference)}</p>` : ""}${doc.notes ? `<section><h2>Notes</h2><p>${esc(doc.notes)}</p></section>` : ""}` : !open && doc.status==="paid" ? '<p class="fine">Paid. No further payment is due on this invoice.</p>' : ""}
${doc.kind === "invoice" && doc.refundedCents > 0 ? `<p class="total">Refund recorded <strong>${money(doc.refundedCents)}</strong></p>` : ""}
${isOwner && manualRefunds.length ? `<section><h2>External refunds recorded</h2><ul>${manualRefunds.map(refund => `<li>${money(refund.amountCents)} · ${esc(date(refund.refundedOn))} · ${esc(refund.reference)}</li>`).join("")}</ul></section>` : ""}
</main></body></html>`;
}
