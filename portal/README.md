# Cortelis Studio workspace and client portal

The existing public website lives in `Littlestarter/`. Its Vercel deployment is unchanged. This self-contained Node application lives in `portal/` so the marketing site, auth system, and storage can release independently. No public page links to the portal until a production host is connected.

## Run it on Windows (PowerShell)

Install **Node.js 24**, then run these commands from the cloned repository:

```powershell
cd portal
npm ci
Copy-Item .env.example .env
npm start
```

Open [http://localhost:4317/](http://localhost:4317/) in a browser.

| View | Example email | Example password |
| --- | --- | --- |
| Owner workspace | owner@example.test | Cortelis-sample-2026 |
| Juniper & Gravel client | juniper@example.test | Cortelis-sample-2026 |

Use a second browser profile or a private window to sign in as a client while the owner is still signed in. Demo data stays on your computer in the ignored `data/` directory. No mail is sent in the default setup. Do not add real people to the demo database. To start over, stop the server and remove only the demo database files; restarting without removing them preserves all the data. You can also point `PORTAL_DB_PATH` to a new file.

## Walk through it

Once a prospect becomes a client, use **Add client from inquiry** in a manually logged Inbox item. Review their details, then save the record. The inquiry stays private and linked in both directions. This does not create a sign-in link, send email, or close the inquiry.

The owner **Clients** list separates the client record’s status from **Portal access**. Creating a record does not give the client a login. Open the record to create a private setup link, see whether setup is pending or expired, or create a password reset link for a client who can already sign in. Share any generated link privately yourself; the portal does not email it.

An appointment request can list a time range, but it does not book that range. From the owner **Appointments** queue, choose **Set time and confirm**, enter one exact Mountain Time and tell the client how to join. The portal shows the confirmation or cancellation; send any email or calendar invitation separately.

In the owner **Inbox**, use **Log website inquiry** for a message that arrived in the studio mailbox. Paste the subject and relevant message, and optionally add your next action. It stays private even if you organize it under a client. Open requests appear on **Today**; reply in the original email thread and update the status here. This does not sync the mailbox, send a message, or create client access.

1. **Clients:** Create a client with their website, plan and access status. Add a launch checklist, monthly care checklist, both or neither, and optionally generate a private invite, all when you save the client. Copy the invite to share it yourself. It is single-use and expires in 72 hours. Pausing a client revokes access without deleting their records.
2. **Checklists and inbox:** Open a client to see their private checklist and progress. Add, edit, check off, reopen or remove individual tasks. Monthly care can be added again in a new calendar month; applying an existing template in the same month adds only missing tasks. A client submits a request and follows the thread from their portal. The owner can set its status, reply, or leave a private note. Use **Create checklist task** on a client-linked request to capture private follow-up work. The task and request link back to each other; checking off the task does not close or message the customer. Assign incoming email to a client first.
3. **Appointments:** Clients propose a time with timezone and describe what they want to discuss. The owner confirms or declines. This is a request queue, not live calendar availability or an automatic calendar event.
4. **Billing:** Draft an itemized invoice, preview it, then publish it to the portal or email it. After receiving the full payment separately, record the payment to create a numbered **private receipt draft**. Review or edit the date, method, reference and note, then publish it or email it. The amount and source invoice stay locked. The browser's print dialog can save a PDF. There is no card processing or automatic subscription billing.
5. **Email:** Billing and support email can send via the authorized studio Gmail account or a verified Resend sender. The optional incoming inbox is separate: it receives owner-only, plain-text support tickets from a configured Resend address. It does not sync Gmail. Attachments and automatic incoming-thread matching are not included. Provider acceptance is not proof of delivery.

## Production checklist (before real clients)

- **Persistent-disk alternative:** Deploy the Dockerfile from `portal/` to a **single Node 24 instance with a persistent disk**, such as a managed container/VM service. Mount durable storage at `/data` (writable by the container's `node` user). Do not deploy this database onto an ephemeral Vercel function filesystem or use multiple replicas with SQLite. The public marketing site's Vercel project can keep serving as it does now. Use a separate HTTPS subdomain, e.g. `portal.cortelisstudio.com`, and keep existing mail DNS records.
- Set `NODE_ENV=production`, the exact HTTPS `PORTAL_ORIGIN`, and either `DATABASE_URL` (Postgres) or `PORTAL_DB_PATH` (persistent-disk alternative). Never carry the demo DB to production. Create the first owner via `OWNER_EMAIL` and a long unique `OWNER_PASSWORD` supplied as host secrets. These settings initialize a new database only; changing them later does not change the existing owner’s password. Remove the bootstrap password setting after successful setup. Before real onboarding, set up owner MFA/recovery at the access layer or use a managed identity provider; this build uses password-based accounts.
- Configure issuer email, address and trusted payment instructions in the application settings. Use actual payment method labels, never card numbers or banking credentials, on receipts.
- Configure outbound mail using one of the two paths below. No mail provider credentials are in this repo. Verify behavior with your own addresses first, including what happens on failure, before inviting customers.
- Configure recurring encrypted backups appropriate to the chosen database and perform a restore test. Limit access to production logs and do not log invite URLs or request bodies. Keep the app and dependencies updated, and add uptime/error monitoring. Do not put these pages in a public site preview with demo credentials against a real database.

## Connect the studio's sending email

- **Vercel Connect (hosted option):** In the private workspace project, link the Google connector to the production environment only. Enable Google's Gmail API and register the Vercel callback in your Google OAuth app. Set `MAIL_TRANSPORT=gmail-connect`, `GMAIL_CONNECTOR=google/<connector-uid>` and `GMAIL_FROM=<studio Gmail>`. The authenticated owner uses **Connect or check Gmail sending** in the Inbox to authorize only `gmail.send`. Vercel Connect manages Google tokens; do not store Google client secrets in the source or app database. This does not enable receiving or send a test message automatically.

- **Exact Gmail From address:** enable the Gmail API in a Google Cloud project and authorize the studio mailbox using Google's OAuth consent flow. Request only [`https://www.googleapis.com/auth/gmail.send`](https://developers.google.com/workspace/gmail/api/auth/scopes) with offline access. This does not give the portal permission to read Gmail. Set `MAIL_TRANSPORT=gmail`, `GMAIL_FROM=your-studio@gmail.com`, and provide `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, and `GMAIL_REFRESH_TOKEN` through the host's secrets settings. Never paste credentials into chat or commit them. See Google's [offline authorization guidance](https://developers.google.com/identity/protocols/oauth2/web-server#offline) and [scope/consent requirements](https://developers.google.com/workspace/gmail/api/auth/scopes). Set `BUSINESS_EMAIL=your-studio@gmail.com` if that email should also be printed on the documents.
- **Resend alternative:** set `MAIL_TRANSPORT=resend`, `MAIL_FROM` to an address at a domain you verified in Resend, and `RESEND_API_KEY`. Set `MAIL_REPLY_TO=your-studio@gmail.com` to route replies there. The From address is still the verified domain, not Gmail.
- **Incoming support email (optional, independent):** use a provider-generated Resend address or a dedicated receiving subdomain, not changes to your main mailbox MX. Set `RESEND_API_KEY` with receiving access and `RESEND_WEBHOOK_SECRET`, then subscribe to `email.received` at `/api/webhook/resend`. No Gmail forwarding or mailbox access is enabled by default.
- **Before forwarding an inbox:** With the live, owner-only inbox and a separate production database in place, verify delivery using one harmless test message. If Gmail forwarding is enabled, choose to keep Gmail's copy; forwarding copies future non-spam messages, not mailbox history. Forwarding all new mail also copies sensitive messages such as sign-in links or password resets to the receiving provider. The portal imports plain-text tickets, not attachments or a synchronized mailbox. Never set up forwarding into the sample portal: the hosted application rejects live mail settings against the sample owner.
- If Gmail times out after a send attempt, the billing action pauses to prevent duplicate email. Search Gmail **Sent** for the document number, then mark it as found or not found in the workspace. Only retry after confirming it was not sent.

## File map and checks

- `public/owner.*`: owner views and dialogs. `public/client.*`: client views. `public/login.*`: sign in and invite activation. Front-end files use plain HTML, CSS, and JavaScript and call the same JSON API.
- `server.mjs`: routes, sessions and roles, validation, ticket/billing actions. Server code is the authority for who can read or mutate a record; hiding a button is not authorization.
- `db.mjs`: durable records, hashed session and invitation tokens, transactional counters. `checklists.mjs`: launch and care starter tasks. `mail.mjs`: Gmail/Resend outbound adapters and signed Resend intake. `documents.mjs` and `public/print.*`: printable billing views.
- `npm test`: uses an isolated SQLite database, sample clients and a fake provider. It checks a full ticket, appointment and billing flow, multiple-account isolation, private notes, one-time invitations, failed sends, duplicate receipts, signed inbound mail and persistence across restart.

## What informed the design

- [Zendesk customer portal](https://support.zendesk.com/hc/en-us/articles/4408846805530-Submitting-and-tracking-requests-in-the-help-center-Customer-Portal): customers can submit, revisit and track requests.
- [HoneyBook client portal](https://help.honeybook.com/en/articles/6428603-what-clients-can-see-and-do-in-the-client-portal): the client can see records relevant to them, not the owner's internal workspace.
- [Stripe invoice lifecycle](https://docs.stripe.com/invoicing/overview): drafting, issuing and payment are separate events; a receipt should follow a recorded payment rather than replace the invoice.

## Vercel/Postgres review build

The portal now supports **Postgres** via `DATABASE_URL`; the Windows demo above
still uses SQLite by default. Vercel uses the Express entry point in
`index.mjs` and refuses to start without Postgres. It never uses a local
database in production on Vercel. No external database or project is required
to run the test suite.

- The separate portal project will use `portal/` as its root. Keep the
  existing marketing project unchanged. Use a fresh database for each
  environment, not a copy of production data for preview. The first startup
  applies the numbered migrations, initializes the owner when configured, and
  rejects demo mode. After verifying the real owner sign-in, remove the
  one-time bootstrap password and redeploy.
- Configure `DATABASE_URL` and the exact HTTPS `PORTAL_ORIGIN` as environment
  variables scoped to the correct project and deployment environment. Keep
  runtime database credentials and mailbox credentials out of Git.
- The test suite covers the full portal HTTP workflows using an isolated
  PGlite Postgres engine, plus a local launch through the hosted Express
  entry point. It exercises role separation, records across app restart,
  and competing sends or payment entries from two app instances. PGlite
  multiplexes a single database connection; hosted Neon connections and
  Vercel packaging still need a protected preview test before launch.
- Database writes that depend on an earlier read use a short Postgres
  transaction. Mail sends reserve a durable attempt before contacting the
  provider; no network mail call holds the database lock. If a send dies
  without a result, wait a minute, check the sending mailbox, and resolve
  the held document before retrying.

No Vercel project, hosted database, email changes, or DNS are part of this
review build. Before inviting clients, validate the protected preview,
owner MFA/recovery, backup/restore, and the actual Gmail send separately.

### Live Stripe invoice links (optional)

This is for the private owner workspace on a hosting plan that permits
commercial use. Leave all Stripe variables unset in the demo, Preview and
Development. Never place values in Git, browser JavaScript, chat, or the
marketing site's settings.

For non-commercial preparation, a private owner can set
`STRIPE_INVOICING=verify` with the existing production secret key. **Check
live Stripe** then makes only an account-read request; invoice creation and
the Stripe webhook stay disabled. Check the displayed account ID and
charges/payouts status in Billing. This does not verify webhook delivery.

For protected workspaces without a public callback, set `STRIPE_INVOICING=sync` after steps 1 and 2 and skip steps 3 and 4. Redeploy and use **Check live Stripe**. Email an invoice to generate its checkout link. Use **Check payment** on that invoice to retrieve its status from Stripe and create one receipt draft on full payment. This mode has no background updates.

1. The owner activates their Stripe account and enters identity and payout
   information directly in Stripe. Copy the live account ID (`acct_…`) into
   `STRIPE_INVOICE_ACCOUNT` for the private workspace.
2. Create a restricted **live** API key for this app. It needs to read the
   authenticated account and write Customers, Invoices and Invoice Items.
   Put it in Vercel as a **sensitive, Production-only** variable named
   `STRIPE_INVOICE_KEY`. Do not enable unrelated permissions.
3. Deliver **live account** `invoice.paid` events to
   `POST /api/webhook/stripe`. Keep the owner workspace behind its sign-in
   protection. Use an isolated webhook ingress, or Vercel's documented
   Protection Bypass for Automation where appropriate. A bypass secret in a
   webhook URL is a credential; never share that URL or log its query string.
   Save the event destination's signing secret as a separate sensitive
   Production-only variable named `STRIPE_INVOICE_WEBHOOK_SECRET`.
4. Set `STRIPE_INVOICING=live` and redeploy the reviewed portal. Confirm the
   live account is ready using **Check live Stripe** on Billing and confirm
   Stripe events can reach the signed endpoint.
   Do not send a real invoice solely to verify access.

The owner drafts in the portal. **Email invoice** finalizes the Stripe invoice
without asking Stripe to send a second invoice email, then sends the hosted
payment link through the existing studio mail connection. The portal sends
USD amounts as entered; it does not calculate sales tax. If no due date is
entered, Stripe uses 30 days. Once a Stripe attempt starts the invoice is
locked, so a retry cannot change the amount or payee. If a Stripe attempt is
older than 23 hours and never produced a saved link, reconcile the draft in
Stripe before using a new portal invoice. A bounced or retried email should
use the same existing link.

The webhook checks the signed live event and matches the invoice, customer,
currency and amount before marking the invoice paid and creating one editable
receipt draft. Stripe-linked invoices paid by check or another method should
be marked paid in Stripe to close the payment link. Existing manual invoices
still support **Record payment** in the portal. This integration does not
automatically handle refunds, disputes or recurring invoices.

### Branded client entrance

Use two Vercel projects. Keep Deployment Protection on for the real owner
workspace. Deploy a separate client project from the same `portal/` source
with `PORTAL_SURFACE=client` and `PORTAL_ORIGIN` set to the verified HTTPS
client hostname. It uses the portal database but must not receive owner
bootstrap, Stripe, or mail secrets. Deploy only the environment that needs
customer access; keep previews protected and away from the live database.

Client mode exposes the Cortelis login, invitation acceptance and client
features, but not owner sign-in, staff assets, provider configuration or
webhook endpoints. Its cookie and stored session tokens cannot be used to
sign into the owner workspace. Creation and delivery of Stripe invoices still
happen only in the owner workspace. Customer Billing reads the saved Stripe
link and opens Stripe-hosted checkout. Recovery and offboarding stay with
the studio owner.

Once the customer project and branded hostname are verified, add its HTTPS
origin as `PORTAL_CLIENT_ORIGIN` on the owner workspace only and redeploy the
owner workspace. New invitation and invoice-document links then use the
branded host, while old owner links are unaffected. Test with two disposable
client accounts before adding the public navigation link. Do not copy an
owner database password to a customer device or put provider secrets in
either site's source. Use the database provider's server-only project
connection and review database scope and backups before storing real
customer data.

### Website change approval

From an active portal request, use **Send preview** to share a version-specific staging URL and a summary. The client can approve the current version or request changes with feedback. A revised preview requires a fresh decision. Review decisions stay in the request conversation and appear in the owner's **Today** queue.

After deploying the change through the website's normal workflow, use **Record publication** to share the live page and completion summary. If a preview was shared, the current version must have client approval. For a small edit that does not need review, record publication directly. Preview links use the access settings of the staging host.

### Website care summaries

In the owner workspace, open **Clients**, select a client, and choose **Write summary**. Enter the reporting month, completed work, and optional next steps. Publishing makes the summary visible under **Website care** for that client. Publishing again for the same month updates that record. The summary is shared in the portal and can be reviewed there by the client.

For an existing split deployment, reapply `db-admin/limited-client-role.sql` as the schema owner so the limited client role can read published reports. The client role cannot write care summaries.

#### Limit the customer database connection before deploying

The database owner must first install the existing schema and then apply
`db-admin/limited-client-role.sql` using an administrative connection. It is
transactional and creates a **NOLOGIN** role with no admin memberships.
Provision that role's credential through a secret-safe PostgreSQL
administrative session (for example, `psql`'s `\\password`), then enable
`LOGIN` for it. Do not create a privileged Neon console role and reuse it.
Never put a database password in the SQL file, command history or chat.

Store only the resulting restricted role's connection string as the
Production-only sensitive `DATABASE_URL` in **cortelis-client**. Do not copy
the owner's connection string, and do not connect the owner's storage
integration to this project. The client deployment refuses to start as an
administrator or without the table policies. The owner app keeps using the
existing database owner role, which remains able to read or modify its tables.

The restricted role cannot read staff accounts, staff sessions, internal
messages, email intake, or drafts, and cannot edit invoices. The client
server provides the per-client checks on top of those database limits. The
integration test applies the real policy SQL to disposable Postgres and
checks both database and HTTP access. It does not touch hosted records.
Before opening the branded address, verify which deployment is active, HTTPS,
owner route denial, and the portal flow with test accounts.

### Correcting invoices and handling refunds

In the private workspace, open **Billing**. **Edit draft** changes an
unissued invoice in place. **Cancel invoice** preserves the original record.
For an issued, unpaid invoice use **Edit via replacement**: Cortelis cancels
the original, then opens a new editable draft. Review and email it separately.
For Stripe invoices, the old checkout must be void in Stripe before a
replacement is created. If confirmation is interrupted, retry the same
action; do not create a second invoice while verifying the first.

Use **Refund in Stripe** on a paid Stripe invoice to open the exact invoice
in the connected Stripe account. Issue the credit note and choose a full or
partial refund in Stripe. Stripe handles the payout and its history; Cortelis
does not automatically sync that refund back to the original invoice.
For payments handled outside Stripe, use **Record external refund** only
after returning the money. It records the date, amount, and reference without
transferring funds, sending email, or rewriting the original receipt.

Before onboarding a real client, see the [first-client rehearsal and launch checklist](FIRST-CLIENT-CHECKLIST.md).

### Owner email changes and Google sign-in

On the production owner workspace only, set `OWNER_LOGIN_EMAIL` to the
new owner email. This explicitly migrates the existing owner row on startup,
preserving the account ID, password, and active sessions. It refuses a
collision with an existing user. Keep `OWNER_EMAIL` in sync for bootstrap.
Remove the migration variable after confirming the new email if desired.

To enable Google sign-in, create a dedicated Google OAuth web client with
the exact workspace callback
`https://workspace.flourishwebstudio.com/api/auth/google/callback`.
Use the owner Gmail address as a test user if the Google consent app is in
testing. Set `GOOGLE_LOGIN_CLIENT_ID` and the sensitive
`GOOGLE_LOGIN_CLIENT_SECRET` in the owner workspace Production environment
only. Keep all secrets out of the repository. The button is shown only when
both credentials and an owner Gmail are configured. The flow requests
openid and email only, uses a signed short-lived state cookie and PKCE,
and admits only the verified Gmail that matches the existing owner record.
No Google account can create an owner or client account through this flow.
Password sign-in remains available. Do not set these variables on the client
project or reuse the Gmail sending authorization.
