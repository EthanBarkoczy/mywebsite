# First-client launch checklist

## Rehearsed locally

Run `npm test` from `portal/`. The first-client test uses disposable Postgres,
two separate app surfaces, two fictional clients, and mocked Gmail and Stripe
responses. It never contacts those providers. The public example-to-inquiry
path has its own site checks; this portal rehearsal starts with an owner
creating a client from an inquiry, not an inbound Gmail message.

- Create the account, redeem a single-use invite, and confirm the other
  client and the owner workspace remain out of reach.
- Open the client workspace, then **Agreements & deposits**. Record the
  externally signed version, date, private filename and agreed deposit
  (enter zero if none). Prepare one matching private invoice draft and
  review the selected invoice in Billing. Nothing is sent or charged.
  Only the due date may be edited; use separately agreed terms for a
  new amount. The signed document stays outside the portal.
- Submit a website request, create a private owner task, and run the review
  and publication steps. The client sees the published outcome, not the task.
- In Inbox → Request details and actions → Extra work, save a private
  fixed-price quote, record the client’s written fee approval, then prepare
  a matching invoice draft. Design sign-off cannot unlock billing. Only the
  invoice can be shared; the approval reference stays private. Nothing is
  sent and no payment is taken when the draft is created.
- Email an invoice after a deliberate mail rejection. The retry reuses the
  same checkout, and only the intended client can open the invoice.
- Reject an invalid payment signature. Ignore a signed amount mismatch.
  Accept a matching payment, remove the payment button, and make exactly
  one private receipt draft even when deliveries are duplicated.
- In the owner client workspace, record a website care cancellation notice
  and paid-through date. Record renewal confirmation only after checking
  billing separately, review the unsent client confirmation, and add the
  private handoff task. Access and billing remain unchanged by these controls.
- Publish the receipt explicitly, then pause the client. Existing access
  and logins stop, while the owner's invoice and receipt history remains.

## Production checks when the first client is ready

1. Confirm hosting terms for commercial use before taking paying clients.
   Keep the owner workspace protected with MFA and a recovery method.
   Confirm the customer project still uses its restricted database role,
   with no Stripe or outbound Gmail credentials on the client project.
2. Verify the public **Client Login** link, the branded invite and invoice
   URLs, the studio sender, and the owner’s first-client contact address.
   Incoming mailbox forwarding is separate and isn't exercised here.
3. In owner **Billing**, check that the configured Stripe account is correct
   and ready. Keep signing secrets private. On the first real paid invoice,
   check [Stripe Event deliveries](https://docs.stripe.com/webhooks) for a
   successful response **and** check that Cortelis shows Paid and exactly
   one draft receipt. A successful response alone isn't proof of a match.
   Review and publish or email the receipt separately.
4. Before relying on customer records, verify backup retention and restore
   a backup into an isolated database. Confirm client separation and
   billing history there without using live mail or payment credentials.
   The local rehearsal does not prove hosted backup recovery.

## If something goes wrong

- **Gmail uncertainty:** Check Gmail Sent before retrying a held send.
- **Incorrect invoice:** Edit before sending. On an issued unpaid invoice,
  close the original checkout with **Edit via replacement**, then review
  and send the replacement draft separately. If Stripe can't confirm the
  cancellation, retry the original action, not a second invoice.
- **Refund:** **Refund in Stripe** opens the paid invoice in Stripe. The
  button itself does not return money. Finish the full or partial refund
  using [Stripe's credit-note flow](https://docs.stripe.com/invoicing/dashboard/credit-notes)
  and check its status there. Stripe refunds don't automatically sync
  into Cortelis. Don't generate a live payment just to check the button.
