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

1. **Clients:** Create a client with their website, maintenance plan and active/paused status. Generate a private, single-use invite, expiring in 72 hours. Share it yourself with the right client. The client uses the invite to set a password. A new invite can reset a client password; completing it signs out existing sessions. Pausing a client revokes access without deleting their records.
2. **Inbox and Work:** A client submits a request and follows the thread from their portal. An owner can mark it open, waiting or closed, reply, or leave a private note. Owner-only tasks are grouped by website/client and can have dates and statuses. A client reply reopens a closed/waiting request.
3. **Appointments:** Clients propose a time with timezone and describe what they want to discuss. The owner confirms or declines in the workspace. This is a request queue, not live calendar availability or an automatic calendar event.
4. **Billing:** Draft an itemized invoice, preview its print layout, then publish it to the portal or send it by email. Once issued, the line items and billing details are locked. After you separately receive the full payment, record the method to create a uniquely numbered receipt. The client can already see the receipt; you can email it separately. Invoice/receipt pages can be saved as PDF using the browser's print dialog. No card processing, automatic subscription billing, partial payment accounting, refunds or tax calculations are connected.
5. **Email:** The portal has a scoped email inbox, not a mirror of your personal Gmail. Messages received by a configured Resend address are loaded as plain-text, owner-only tickets. You can associate a ticket with a client internally and explicitly send a reply. Inbound emails remain private even when associated. Email attachments and automatic incoming-thread matching are not included. A mail API acceptance is not proof of delivery.

## Deployment checklist (before real clients)

- Deploy the Dockerfile from `portal/` to a **single Node 24 instance with a persistent disk**, such as a managed container/VM service. Mount durable storage at `/data` (writable by the container's `node` user). Do not deploy this database onto an ephemeral Vercel function filesystem or use multiple replicas with SQLite. The public marketing site's Vercel project can keep serving as it does now. Use a separate HTTPS subdomain, e.g. `portal.cortelisstudio.com`, and keep existing mail DNS records.
- Set `NODE_ENV=production`, the exact HTTPS `PORTAL_ORIGIN`, and `PORTAL_DB_PATH`. Never carry the demo DB to production. Create the first owner via `OWNER_EMAIL` and a long unique `OWNER_PASSWORD` supplied as host secrets. These settings initialize a new database only; changing them later does not change the existing owner’s password. Remove the bootstrap password setting after successful setup. Before real onboarding, set up owner MFA/recovery at the access layer or use a managed identity provider; this build uses password-based accounts.
- Configure issuer email, address and trusted payment instructions in the application settings. Use actual payment method labels, never card numbers or banking credentials, on receipts.
- For mail, verify a dedicated sending identity with Resend. Use a provider-generated inbound address or a dedicated support subdomain, not a change to your main mailbox MX. Configure the receiving webhook URL `/api/webhook/resend` for `email.received`, set `RESEND_WEBHOOK_SECRET`, and give the server an API key with permissions for the operations you enable. There are no mail provider credentials in this repo. For email and DNS changes, test against your own addresses first, then verify inbound, outbound, reply, and failure behavior before inviting customers.
- Configure recurring encrypted backups using a SQLite-aware backup process (or a consistent snapshot) and perform a restore test. Limit access to production logs and do not log invite URLs or request bodies. Keep the app and dependencies updated, and add uptime/error monitoring. Do not put these pages in a public site preview with demo credentials against a real database.

## File map and checks

- `public/owner.*`: owner views and dialogs. `public/client.*`: client views. `public/login.*`: sign in and invite activation. Front-end files use plain HTML, CSS, and JavaScript and call the same JSON API.
- `server.mjs`: routes, sessions and roles, validation, ticket/billing actions. Server code is the authority for who can read or mutate a record; hiding a button is not authorization.
- `db.mjs`: durable records, hashed session and invitation tokens, transactional counters. `mail.mjs`: Resend send/intake adapter and Svix signature checks. `documents.mjs` and `public/print.*`: printable billing views.
- `npm test`: uses an isolated SQLite database, sample clients and a fake provider. It checks a full ticket, appointment and billing flow, multiple-account isolation, private notes, one-time invitations, failed sends, duplicate receipts, signed inbound mail and persistence across restart.

## What informed the design

- [Zendesk customer portal](https://support.zendesk.com/hc/en-us/articles/4408846805530-Submitting-and-tracking-requests-in-the-help-center-Customer-Portal): customers can submit, revisit and track requests.
- [HoneyBook client portal](https://help.honeybook.com/en/articles/6428603-what-clients-can-see-and-do-in-the-client-portal): the client can see records relevant to them, not the owner's internal workspace.
- [Stripe invoice lifecycle](https://docs.stripe.com/invoicing/overview): drafting, issuing and payment are separate events; a receipt should follow a recorded payment rather than replace the invoice.
