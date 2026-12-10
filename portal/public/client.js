'use strict';

const view = document.querySelector('#view');
const announcement = document.querySelector('#announcement');
const pages = ['overview', 'requests', 'appointments', 'billing'];
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Denver' });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const statusLabels = {
  active: 'Active', paused: 'Paused', open: 'Open', waiting: 'Waiting', closed: 'Closed',
  requested: 'Requested', confirmed: 'Confirmed', declined: 'Declined', sent: 'Sent', paid: 'Paid',
  published: 'Issued', issued: 'Issued', ready: 'Available', overdue: 'Overdue', void: 'Void',
};
let user;
let data;
let pending = false;
let expanded = null;
let loadingError = false;

// Only server-returned, escaped text goes into the templates. Links are separately checked.
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const amount = (cents) => usd.format((Number(cents) || 0) / 100);
const name = () => data.clients[0]?.name || user.name || 'Client workspace';
const pill = (status) => '<span class="pill" data-status="' + escape(status) + '">' +
  escape(Object.hasOwn(statusLabels, status) ? statusLabels[status] : 'Pending') + '</span>';
const empty = (text) => '<p class="empty">' + escape(text) + '</p>';
const date = (value) => {
  if (!value) return '';
  const asDate = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T19:00:00Z' : value);
  return Number.isNaN(asDate.getTime()) ? String(value) : dateFormat.format(asDate);
};
function publicWebsite(value) {
  if (!value) return '';
  try {
    const url = new URL(value);
    return /^(https?):$/.test(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
function current() {
  const key = location.hash.slice(1);
  return pages.includes(key) ? key : 'overview';
}
function pageTitle(index, title, summary) {
  return '<header class="page-title"><p class="eyebrow">' + index + '</p><h1>' + title +
    '</h1><p>' + summary + '</p></header>';
}
function metric(url, n, label) {
  return '<a class="card metric" href="#' + url + '"><strong>' + n + '</strong><span>' + label + ' ↗</span></a>';
}
function appointmentRow(item) {
  return '<li><div class="row-head"><span class="row-heading">' + escape(item.title) +
    '</span>' + pill(item.status) + '</div><p class="meta">Preferred: ' + escape(item.preferred) +
    '</p>' + (item.notes ? '<p class="muted">' + escape(item.notes) + '</p>' : '') + '</li>';
}
function newest(items) {
  return [...items].sort((a, b) => String(b.createdAt || b.issuedAt || '').localeCompare(String(a.createdAt || a.issuedAt || '')));
}
function overview() {
  const client = data.clients[0];
  const activeRequests = data.tickets.filter((item) => item.status !== 'closed');
  const pendingAppointments = data.appointments.filter((item) => item.status === 'requested');
  const outstanding = data.documents.filter((item) => item.kind === 'invoice' && ['sent', 'issued', 'published', 'overdue', 'open'].includes(item.status));
  const site = publicWebsite(client?.website);
  const recent = newest(data.tickets).slice(0, 3);
  return '<header class="hero"><p class="eyebrow">Your website workspace</p><h1>Welcome, ' + escape(name()) +
    '.</h1><p>Send a website request, ask for a time to talk, or find the paperwork for your account.</p></header>' +
    '<section class="metrics" aria-label="Your activity">' + metric('requests', activeRequests.length, 'Open requests') +
    metric('appointments', pendingAppointments.length, 'Pending appointments') + metric('billing', outstanding.length, 'Open invoices') + '</section>' +
    '<div class="two-columns"><section class="card"><p class="eyebrow">01 / Website care</p><h2>Your website</h2>' +
    (client ? '<p class="card-intro">' + escape(client.plan || 'Website care') + '</p><div class="inline">' +
      (site ? '<a class="text-link" href="' + escape(site) + '" target="_blank" rel="noopener noreferrer">Visit site<span class="field-note"> (new tab)</span> ↗</a>' :
        '<span class="muted">No website link added yet.</span>') + pill(client.status) + '</div>' :
      empty('Your website details will appear here once they’re added.')) +
    '</section><section class="card"><p class="eyebrow">02 / Support</p><h2>Recent requests</h2>' +
    (recent.length ? '<ul class="rows">' + recent.map((item) => '<li><div class="row-head"><span class="row-heading">' +
      escape(item.subject) + '</span>' + pill(item.status) + '</div></li>').join('') + '</ul>' : empty('You haven’t sent a request yet.')) +
    '<p><a class="text-link" href="#requests">Open support requests</a></p></section></div>';
}
function thread(ticket) {
  const replies = newest(data.messages.filter((m) => m.ticketId === ticket.id && !m.internal)).reverse();
  return '<li><details class="thread" data-ticket="' + escape(ticket.id) + '"' + (expanded === ticket.id ? ' open' : '') +
    '><summary><span class="row-heading">' + escape(ticket.subject) + '</span> ' + pill(ticket.status) +
    '</summary><p class="meta">Opened ' + escape(date(ticket.createdAt)) + '</p><p class="prose">' + escape(ticket.body) + '</p>' +
    replies.map((m) => '<div class="entry"><span class="row-heading">' + escape(m.author || 'Update') + '</span><p class="meta">' +
      escape(date(m.createdAt)) + '</p><p class="prose">' + escape(m.body) + '</p></div>').join('') +
    (ticket.status === 'closed' ? '<p class="field-note">This request is closed. Use the new request form if you need more help.</p>' :
      '<form class="stack" data-action="reply" data-id="' + escape(ticket.id) +
      '"><label>Add a reply to ' + escape(ticket.subject) + '<textarea name="body" required maxlength="6000" rows="3"></textarea></label>' +
      '<div><button class="button" type="submit">Send reply</button></div></form>') + '</details></li>';
}
function requests() {
  return pageTitle('01 / Support', 'Support requests', 'Send a question or request a change to your website.') +
    '<div class="two-columns"><section class="card"><h2>Start a request</h2><p class="card-intro">Include the page or link and what you’d like to change.</p>' +
    '<form class="stack" data-action="newTicket"><label>Subject<input name="subject" required maxlength="160" placeholder="Example: Update my business hours"></label>' +
    '<label>Details<textarea name="body" required maxlength="6000" rows="5" placeholder="What can we help with?"></textarea></label>' +
    '<div><button class="button primary" type="submit">Submit request</button></div></form></section>' +
    '<section class="card"><h2>Your requests</h2><p class="card-intro">Open a request to see replies and status.</p>' +
    (data.tickets.length ? '<ul class="rows">' + newest(data.tickets).map(thread).join('') + '</ul>' :
      empty('Your support conversations will appear here.')) + '</section></div>';
}
function appointments() {
  return pageTitle('02 / Scheduling', 'Appointments', 'Ask for a time to talk through work on your site.') +
    '<div class="two-columns"><section class="card"><h2>Request a meeting</h2><p class="card-intro">This is a request, not a booking. Check here for confirmation from Cortelis.</p>' +
    '<form class="stack" data-action="requestAppointment"><label>What would you like to discuss?<input name="title" required maxlength="160" placeholder="Example: Plans for my new services page"></label>' +
    '<label>Preferred date, time, and time zone<input name="preferred" required maxlength="180" placeholder="Example: Dec 17, 2–4 p.m. Mountain"></label>' +
    '<label>Notes (optional)<textarea name="notes" maxlength="2000" rows="4" placeholder="Share another time that works or what you’d like to cover."></textarea></label>' +
    '<div><button class="button primary" type="submit">Request appointment</button></div></form></section>' +
    '<section class="card"><h2>Your appointments</h2><p class="card-intro">View requested, confirmed, and declined meetings.</p>' +
    (data.appointments.length ? '<ul class="rows">' + newest(data.appointments).map(appointmentRow).join('') + '</ul>' :
      empty('No appointments requested yet.')) + '</section></div>';
}
// Show the payment action only for issued, unpaid invoices with a Stripe-hosted URL.
function invoicePaymentUrl(item, kind) {
  if (kind !== 'invoice' || item.kind !== 'invoice' || item.status !== 'sent' ||
      typeof item.stripeInvoiceUrl !== 'string') return '';
  try {
    const url = new URL(item.stripeInvoiceUrl);
    return url.origin === 'https://invoice.stripe.com' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
function documentList(items, kind) {
  return items.length ? '<ul class="rows">' + newest(items).map((item) => {
    const pay = invoicePaymentUrl(item, kind);
    const invoiceNumber = escape(item.number);
    return '<li><div class="row-head"><span class="row-heading">' + escape(item.number || kind) +
      '</span><strong>' + amount(item.totalCents) + '</strong></div><div class="inline"><p class="meta">' +
      escape(item.due && kind === 'invoice' && item.status !== 'paid' ? 'Due ' + date(item.due) : date(item.issuedAt)) +
      '</p>' + pill(item.status) + '</div>' +
      (kind === 'invoice' && item.refundedCents > 0 ? '<p class="meta">Refund recorded: ' + amount(item.refundedCents) + '</p>' : '') +
      '<div class="inline">' +
      (pay ? '<a class="button primary" href="' + escape(pay) + '" rel="noreferrer" aria-label="Pay invoice ' +
        invoiceNumber + ' on Stripe">Pay invoice</a>' : '') +
      '<a class="text-link" href="/document/' + escape(encodeURIComponent(item.id)) +
      '">View ' + kind + ' ' + invoiceNumber + '</a></div></li>';
  }).join('') + '</ul>' : empty('No ' + kind + 's yet.');
}
function billing() {
  const invoices = data.documents.filter((item) => item.kind === 'invoice' && item.status !== 'draft');
  const receipts = data.documents.filter((item) => item.kind === 'receipt' && item.status !== 'draft');
  return pageTitle('03 / Billing', 'Invoices &amp; receipts', 'Pay eligible invoices securely on Stripe or open a printable copy of your records.') +
    '<div class="bill-grid"><section class="card"><p class="eyebrow">Payment requests</p><h2>Invoices</h2>' + documentList(invoices, 'invoice') +
    '</section><section class="card"><p class="eyebrow">Payment records</p><h2>Receipts</h2>' + documentList(receipts, 'receipt') + '</section></div>';
}

function showNotice(message, isError = false) {
  announcement.classList.toggle('error', isError);
  announcement.setAttribute('role', isError ? 'alert' : 'status');
  announcement.textContent = message;
  announcement.hidden = !message;
}
function render(focus = false) {
  if (!data) return;
  const key = current();
  for (const link of document.querySelectorAll('.nav a')) {
    if (link.dataset.view === key) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  view.innerHTML = {overview, requests, appointments, billing}[key]();
  view.setAttribute('aria-busy', 'false');
  const heading = view.querySelector('h1');
  if (heading && focus) {
    heading.tabIndex = -1;
    heading.focus();
  }
}
async function request(url, body) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json', Accept: 'application/json' } : { Accept: 'application/json' },
    ...(body ? {method: 'POST', body: JSON.stringify(body)} : {}),
  });
  if (response.status === 401) {
    location.replace('/login');
    return null;
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The request did not go through. Please try again.');
  return result;
}
async function refresh() {
  const raw = await request('/api/data');
  if (!raw) return;
  const {clients = [], tickets = [], messages = [], appointments = [], documents = []} = raw;
  data = {clients, tickets, messages, appointments, documents};
  document.querySelector('#workspace-name').textContent = name();
  document.querySelector('#initials').textContent = name().trim().split(/\s+/).slice(0, 2).map((word) => word[0] || '').join('').toUpperCase();
  document.querySelector('.account').hidden = false;
}
async function start() {
  try {
    const result = await request('/api/me');
    if (!result) return;
    user = result.user;
    if (user.role !== 'client') {
      location.replace(user.role === 'owner' ? '/owner' : '/login');
      return;
    }
    await refresh();
    render();
  } catch {
    loadingError = true;
    view.innerHTML = empty('Your workspace could not be loaded.') + '<p><button class="button" type="button" id="try-again">Try again</button></p>';
    view.setAttribute('aria-busy', 'false');
  }
}
view.addEventListener('click', (event) => {
  if (loadingError && event.target.id === 'try-again') {
    loadingError = false;
    view.innerHTML = empty('Loading your workspace…');
    view.setAttribute('aria-busy', 'true');
    start();
  }
});
view.addEventListener('toggle', (event) => {
  const details = event.target;
  if (!details.matches('details[data-ticket]')) return;
  if (details.open) expanded = details.dataset.ticket;
  else if (expanded === details.dataset.ticket) expanded = null;
}, true);
document.querySelector('.skip').addEventListener('click', (event) => {
  // Keep the active view hash while letting keyboard users jump into the content.
  event.preventDefault();
  document.querySelector('#main').focus();
});
window.addEventListener('hashchange', () => {
  showNotice('');
  render(true);
});
view.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.matches('form[data-action]')) return;
  event.preventDefault();
  if (pending) return;
  const action = form.dataset.action;
  const payload = Object.fromEntries([...new FormData(form)].map(([key, val]) => [key, String(val).trim()]));
  const button = form.querySelector('button[type="submit"]');
  if ((('title' in payload) && !payload.title) || (('subject' in payload) && !payload.subject) ||
      (('body' in payload) && !payload.body) || (('preferred' in payload) && !payload.preferred)) {
    showNotice('Please fill in the required fields before sending.', true);
    return;
  }
  if (form.dataset.id) payload.id = form.dataset.id;
  showNotice('');
  pending = true;
  button.disabled = true;
  let saved = false;
  try {
    const result = await request('/api/action', { action, ...payload });
    if (!result) return;
    saved = true;
    // Clear the form only once the server accepts the action, even if the refresh fails.
    form.reset();
    if (action === 'reply') expanded = payload.id;
    if (action === 'newTicket' && result.ticket?.id) expanded = result.ticket.id;
    await refresh();
    render();
    if (action === 'reply') {
      const selector = '[data-ticket="' + CSS.escape(payload.id) + '"] summary';
      view.querySelector(selector)?.focus();
    } else {
      view.querySelector('.page-title h1')?.setAttribute('tabindex', '-1');
      view.querySelector('.page-title h1')?.focus();
    }
    showNotice({ newTicket: 'Your support request was submitted.', reply: 'Your reply was sent.', requestAppointment: 'Appointment requested. Check here for confirmation.' }[action]);
  } catch (err) {
    showNotice(saved ? 'Saved, but the workspace could not refresh. Reload to see the update.' :
      err instanceof SyntaxError || err instanceof TypeError ? 'Could not reach the portal. Please try again.' : err.message, true);
  } finally {
    pending = false;
    button.disabled = false;
  }
});
document.querySelector('#sign-out').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await request('/api/auth/logout', {});
    location.replace('/login');
  } catch {
    showNotice('Could not sign out. Please try again.', true);
  }
});
start();
