import Stripe from "stripe";

// Stripe hosts checkout. This server never receives card or bank details.
export function buildStripe(env, fetcher) {
  const key = env.STRIPE_INVOICE_KEY || "";
  const secret = env.STRIPE_INVOICE_WEBHOOK_SECRET || "";
  const account = env.STRIPE_INVOICE_ACCOUNT || "";
  const mode = env.STRIPE_INVOICING;
  if (!["verify","live","sync"].includes(mode) || env.PORTAL_DEMO === "1" || !/^(rk|sk)_live_/.test(key)) return null;
  if (mode === "live" && !secret.startsWith("whsec_")) return null;
  if (mode !== "verify" && !/^acct_[A-Za-z0-9]+$/.test(account)) return null;
  const stripe = new Stripe(key, {httpClient:Stripe.createFetchHttpClient(fetcher), timeout:5000, maxNetworkRetries:1});

  // Stripe retains idempotency keys for at least 24 hours. The portal freezes
  // the invoice and refuses to start an older unfinished attempt automatically.
  async function check() {
    const connected = await stripe.accounts.retrieve();
    if (!/^acct_[A-Za-z0-9]+$/.test(connected.id) || (account && connected.id !== account))
      throw new Error("Stripe account did not match");
    return {account:connected.id,chargesReady:connected.charges_enabled === true,payoutsReady:connected.payouts_enabled === true};
  }
  // Verify mode returns no write capability and cannot authorize a webhook.
  if (mode === "verify") return {mode,check};
  return {
    mode,check,
    async readInvoice(id) {
      await check();
      return stripe.invoices.retrieve(id);
    },
    async prepare(doc) {
      const request = suffix => ({idempotencyKey:"cortelis/" + doc.id + "/" + suffix});
      const verified = await check();
      if (!verified.chargesReady || !verified.payoutsReady) throw new Error("Stripe account not ready");
      const customer = await stripe.customers.create({name:doc.clientSnapshot.name, email:doc.clientSnapshot.email},request("customer"));
      const started = Math.floor(doc.stripeStartedAt / 1000);
      const due = doc.due ? Math.floor(Date.parse(doc.due + "T18:00:00Z") / 1000) : started + 30 * 86400;
      const invoice = await stripe.invoices.create({
        customer:customer.id, collection_method:"send_invoice", auto_advance:false, due_date:due, currency:"usd",
        pending_invoice_items_behavior:"exclude", automatic_tax:{enabled:false},
        metadata:{cortelis_document:doc.id}, description:"Flourish Web Studio invoice " + doc.number,
      },request("invoice"));
      for (const [i,line] of doc.lines.entries()) {
        await stripe.invoiceItems.create({customer:customer.id,invoice:invoice.id,currency:"usd",
          amount:line.unitCents * line.quantity, description:line.quantity + " × " + line.description},request("item-" + i));
      }
      const saved = await stripe.invoices.finalizeInvoice(invoice.id,{auto_advance:false},request("finalize"));
      const url = new URL(saved.hosted_invoice_url);
      if (saved.livemode !== true || saved.total !== doc.totalCents || saved.currency !== "usd" ||
          saved.customer !== customer.id || saved.status !== "open" ||
          url.origin !== "https://invoice.stripe.com" || url.username || url.password)
        throw new Error("Stripe invoice did not match the draft");
      return {stripeInvoiceId:saved.id,stripeCustomerId:customer.id,stripeInvoiceUrl:url.href};
    },
    async voidInvoice(doc) {
      await check();
      const matches = invoice => invoice.id === doc.stripeInvoiceId &&
        invoice.customer === doc.stripeCustomerId && invoice.livemode === true &&
        invoice.currency === "usd" && invoice.metadata?.cortelis_document === doc.id;
      const current = await stripe.invoices.retrieve(doc.stripeInvoiceId);
      if (!matches(current)) throw new Error("Stripe invoice did not match");
      if (current.status === "paid" || current.amount_paid > 0 || current.status === "uncollectible" ||
          (current.status === "open" && current.amount_remaining !== doc.totalCents)) return "blocked";
      if (current.status === "void") return "void";
      if (current.status !== "open") return "blocked";
      const result = await stripe.invoices.voidInvoice(current.id,{},{
        idempotencyKey:"cortelis/" + doc.id + "/void",
      });
      if (!matches(result) || result.status !== "void") throw new Error("Stripe did not confirm void");
      return "void";
    },
    verify(raw,signature) {
      return stripe.webhooks.constructEvent(raw,signature,secret);
    },
  };
}
