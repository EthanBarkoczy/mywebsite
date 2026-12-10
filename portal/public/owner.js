'use strict';

// Read-only state comes from the backend. The browser holds only which view,
// filter, and ticket are selected; reloading is safe.
const $ = (selector, root = document) => root.querySelector(selector);
const view = $('#view');
const dialog = $('#modal');
const dialogBody = $('#dialog-body');
const notice = $('#notice');
const labels = {overview:'Today', inbox:'Inbox', clients:'Clients', work:'Website work', billing:'Billing', appointments:'Appointments'};
const pretty = {
  todo:'To do', doing:'In progress', done:'Done', open:'Open', waiting:'Waiting on client', inProgress:'In progress', review:'Ready for review', published:'Published', approved:'Approved', changes:'Changes requested',
  closed:'Closed', active:'Active', paused:'Paused', requested:'Requested',
  confirmed:'Confirmed', declined:'Declined', draft:'Draft', sent:'Sent',
  paid:'Paid', ready:'Ready', issued:'Issued', received:'Received', portal:'Client portal',
  email:'Email', invoice:'Invoice', receipt:'Receipt', queued:'Queued',
};
const state = {
  tab:'overview', ticketId:null, inboxFilter:'active', clientFilter:'', documentsFilter:'', checklistFilter:'all', workClient:'',
  user:null, data:{clients:[], tickets:[], messages:[], tasks:[], appointments:[], documents:[], mailMode:'',gmailConnectAvailable:false,stripeInvoicing:false,stripeVerificationAvailable:false,stripeDashboardAccount:''},
};
let noticeTimer;
const html = (value = '') => String(value ?? '').replace(/[&<>"']/g, a => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[a]);
const ticketStatuses = ['open','inProgress','waiting','review','published','closed'];
const requestCategories = {content:'Content change', broken:'Something broken', question:'Question'};
const reviewResult = ticket => state.data.messages.find(message => message.ticketId === ticket.id &&
  message.reviewId === ticket.review?.id && message.reviewDecision);
const isActiveTicket = ticket => !['published','closed'].includes(ticket.status);
const inSet = (value, options) => options.includes(value) ? value : '';
const label = value => pretty[value] || value || 'Not set';
const pill = value => `<span class="pill" data-state="${html(value)}">${html(label(value))}</span>`;
const money = value => new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format((Number(value) || 0) / 100);
const client = id => state.data.clients.find(item => String(item.id) === String(id));
const cname = id => client(id)?.name || 'Unassigned';
const record = (key,id) => state.data[key].find(x => String(x.id) === String(id));
const getArray = a => Array.isArray(a) ? a : [];
const fmtDate = (value, options) => {
  if (!value) return 'Not set';
  const text = String(value);
  const fixed = /^\d{4}-\d\d-\d\d$/.test(text) ? text + 'T12:00:00' : text;
  const date = new Date(fixed);
  return Number.isNaN(date.valueOf()) ? text : new Intl.DateTimeFormat('en-US', options || {month:'short',day:'numeric',year:'numeric'}).format(date);
};
const dateValue = value => /^\d{4}-\d\d-\d\d(?:$|T)/.test(value || '') ? value.slice(0,10) : '';
const sortedNewest = arr => [...arr].sort((x,y) => String(y.updatedAt || y.createdAt || y.issuedAt || '').localeCompare(String(x.updatedAt || x.createdAt || x.issuedAt || '')));
const empty = (title,body) => `<div class="empty"><strong>${html(title)}</strong>${html(body)}</div>`;
function option(value,name,selected) { return `<option value="${html(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${html(name)}</option>`; }
function options(values,selected) { return values.map(x => option(x,label(x),selected)).join(''); }
function clientsOptions(selected,placeholder='Choose a client') {
  return option('',placeholder,selected) + state.data.clients.map(x => option(x.id,x.name,selected)).join('');
}
function actionButton(verb, caption, id = '', className = 'secondary small') {
  return `<button type="button" class="button ${className}" data-command="${verb}" data-id="${html(id)}">${html(caption)}</button>`;
}
function head(title,subtitle,button = '',eyebrow = 'Cortelis Studio') {
  return `<header class="page-head"><div><span class="eyebrow">${html(eyebrow)}</span><h1 id="page-title">${html(title)}</h1><p class="description">${html(subtitle)}</p></div>${button}</header>`;
}
function section(title, content, link = '') {
  return `<section class="panel"><div class="panel-heading"><h2>${html(title)}</h2>${link}</div>${content}</section>`;
}
function row(title,sub,tail,href) {
  const heading = href ? `<a href="${html(href)}"><strong>${html(title)}</strong></a>` : `<strong>${html(title)}</strong>`;
  return `<li class="row"><div class="row-main">${heading}<span class="meta">${html(sub)}</span></div>${tail}</li>`;
}
function table(columns,rows) {
  return `<div class="table-scroll"><table><thead><tr>${columns.map(x => `<th scope="col">${html(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(x => '<tr>'+x.map(c => `<td>${c}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
}
function paragraph(text) { return `<p class="preserve">${html(text)}</p>`; }
function setNotice(text,isError=false) {
  clearTimeout(noticeTimer);
  notice.hidden = false;
  notice.classList.toggle('error',isError);
  notice.textContent = text;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, isError ? 10500 : 5500);
}
async function api(path,body) {
  const response = await fetch(path,{
    credentials:'same-origin', cache:'no-store',
    ...(body === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401) { location.replace('/login'); throw new Error('Your session expired. Sign in to continue.'); }
  if (!response.ok || result.ok === false) throw new Error(typeof result.error === 'string' ? result.error : 'The request did not complete. Try again.');
  return result;
}
// Client details get their own hash route, so refresh and Back work naturally.
function currentHash() { return inSet(location.hash.slice(1).split('/')[0],Object.keys(labels)) || 'overview'; }
function clientDetailId() {
  const raw = location.hash.match(/^#clients\/([^/]+)$/)?.[1];
  try { return raw ? decodeURIComponent(raw) : ''; } catch { return ''; }
}
function clientHref(id) { return '#clients/'+encodeURIComponent(id); }
function clientBillingHref(id) { return '#billing/client/'+encodeURIComponent(id); }
function billingClientId() {
  const raw = location.hash.match(/^#billing\/client\/([^/]+)$/)?.[1];
  try { return raw ? decodeURIComponent(raw) : ''; } catch { return ''; }
}
function billingDocHref(id) { return '#billing/'+encodeURIComponent(id); }
function ticketHref(id) { return '#inbox/'+encodeURIComponent(id); }
function ticketRouteId() {
  const raw = location.hash.match(/^#inbox\/([^/]+)$/)?.[1];
  try { return raw ? decodeURIComponent(raw) : ''; } catch { return ''; }
}
function selectedRecordId(tab) {
  const [section, id] = location.hash.slice(1).split('/');
  try { return section === tab && id ? decodeURIComponent(id) : ''; } catch { return ''; }
}
function linkedTicketLink(task) {
  return task.sourceTicketId ? `<a class="meta" href="${ticketHref(task.sourceTicketId)}">View source request</a>` : '';
}
async function load() {
  const response = await api('/api/data');
  // The records are lists, but provider availability switches are booleans.
  for (const key of ['clients','tickets','messages','tasks','appointments','documents','careReports'])
    state.data[key] = getArray(response[key]);
  state.data.mailMode = typeof response.mailMode === 'string' ? response.mailMode : '';
  state.data.stripeDashboardAccount = /^acct_[a-z0-9]+$/i.test(response.stripeDashboardAccount || '') ? response.stripeDashboardAccount : '';
  for (const key of ['gmailConnectAvailable','stripeInvoicing','stripeVerificationAvailable'])
    state.data[key] = response[key] === true;
}
function currentTab() {
  state.tab = currentHash();
  return state.tab;
}
function render() {
  const tab = currentTab();
  const detail = tab === 'clients' && client(clientDetailId());
  const directTicket = tab === 'inbox' && record('tickets',ticketRouteId());
  if (directTicket && state.ticketId !== directTicket.id) {
    state.ticketId = directTicket.id;
    state.inboxFilter = 'all';
  }
  $('#crumb').textContent = detail ? 'Clients / '+detail.name : labels[tab];
  document.title = labels[tab] + ' | Cortelis Studio';
  for (const a of document.querySelectorAll('nav [data-tab]')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  const renderers = {overview,inbox,clients,work,billing,appointments};
  view.innerHTML = detail ? clientDetail(detail) : renderers[tab]();
  view.setAttribute('aria-busy','false');
}
// Each view builds a page from the latest data and delegates actions to the handlers below.
function requestNextStep(ticket, linked) {
  const decision = reviewResult(ticket)?.reviewDecision;
  if (ticket.status === 'published') return {label:'Change delivered', text:'The client can see the live page and completion summary.'};
  if (ticket.status === 'closed') return {label:'Request closed'};
  if (ticket.status === 'waiting') return {label:'Waiting on client', text:'Their reply will bring this back into your queue.'};
  if (ticket.status === 'review') {
    if (decision === 'approved') return {label:'Publish the approved change', text:'Deploy the approved version, then share the live page.', command:'publishChange'};
    if (decision === 'changes') return {label:'Make the requested revisions', text:'Read the client’s feedback, then share an updated preview.', command:'sendReview', action:'Send revised preview'};
    return {label:'Waiting for approval', text:'The client can approve the current preview or request changes.'};
  }
  if (ticket.status === 'inProgress' && ticket.source === 'portal') {
    if (linked?.status === 'done') return {label:'Share the change', text:'Send a preview if the client needs to review it. You can also record a change that is already live.', command:'sendReview', action:'Send preview'};
    return {label:'Work on this request', text:linked ? 'The work is tracked on the client’s checklist.' : 'Add a task to track the work and its due date.',
      ...(linked ? {href:clientHref(ticket.clientId),action:'Open checklist'} : {command:'taskFromTicket',action:'Create task'})};
  }
  return {label:'Read and reply', text:'Start with the conversation below.', href:'#request-reply',action:'Go to reply'};
}
function overview() {
  const {clients,tickets,tasks,documents,appointments,messages} = state.data;
  const today = new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit',timeZone:'America/Denver'}).format(new Date());
  const open = sortedNewest(tickets.filter(isActiveTicket));
  const latestPublicReply = new Map();
  for (const message of sortedNewest(messages)) {
    if (!message.internal && !latestPublicReply.has(message.ticketId)) latestPublicReply.set(message.ticketId,message);
  }
  const ready = [];
  const waiting = [];
  for (const ticket of open) {
    const linked = tasks.find(task=>task.sourceTicketId===ticket.id);
    const next = requestNextStep(ticket,linked);
    const latest = latestPublicReply.get(ticket.id);
    const needsReply = latest?.authorRole === 'client' || (ticket.status === 'open' && latest?.authorRole !== 'owner');
    const item = {title:ticket.subject, detail:cname(ticket.clientId), action:next.label, href:ticketHref(ticket.id)};
    if (ticket.status === 'waiting' || (ticket.status === 'review' && !reviewResult(ticket))) waiting.push(item);
    else if (ticket.status === 'review' || needsReply || (ticket.status === 'inProgress' && linked?.status === 'done'))
      ready.push({...item, action:needsReply && ticket.status !== 'review' ? 'Read and reply' : next.label});
  }
  const byDue = (a,b) => (a.due || '9999').localeCompare(b.due || '9999');
  const remaining = tasks.filter(task=>task.status !== 'done').sort(byDue);
  const taskItem = task => ({title:task.title,detail:cname(task.clientId)+(task.due ? ' · Due '+fmtDate(task.due) : ''),
    href:clientHref(task.clientId),action:task.status === 'doing' ? 'Continue work' : 'Open checklist'});
  const due = remaining.filter(task=>task.due && task.due <= today).map(taskItem);
  const later = remaining.filter(task=>!task.due || task.due > today).map(taskItem);
  const billing = documents.map(doc=>({doc,step:billingNextStep(doc,today)})).filter(({step})=>step)
    .sort((a,b)=>a.step.priority-b.step.priority || byDue(a.doc,b.doc))
    .map(({doc,step})=>({title:doc.number,detail:cname(doc.clientId)+' · '+money(doc.totalCents),
      href:billingDocHref(doc.id),action:step.action,priority:step.priority}));
  const billingDrafts = billing.filter(item=>item.priority>=3);
  const meetings = appointments.filter(item=>item.status === 'requested').map(item=>({title:item.title,
    detail:cname(item.clientId)+' · '+item.preferred,href:'#appointments/'+encodeURIComponent(item.id),action:'Review meeting request'}));
  const items = [...billing.filter(item=>item.priority<2),...ready,...due,...meetings,
    ...billing.filter(item=>item.priority===2)];
  const queue = (entries) => `<ul class="list guided-list">${entries.map(item=>`<li><a href="${html(item.href)}">
    <span><strong>${html(item.title)}</strong><span class="meta">${html(item.detail)}</span></span>
    <span class="guided-action">${html(item.action)} <span aria-hidden="true">›</span></span></a></li>`).join('')}</ul>`;
  const first = items[0] || later[0];
  const rest = items.length ? items.slice(1) : [];
  return head('Today',items.length ? `${items.length} ${items.length === 1 ? 'item needs' : 'items need'} your attention.` : 'You’re caught up on urgent work.') +
    `<div class="guided-home">
      <section class="guided-focus panel">
        <p class="eyebrow">${items.length ? 'Start here' : first ? 'Up next' : 'Get started'}</p>
        <h2>${first ? html(first.title) : clients.length ? 'Your queue is clear' : 'Add your first client'}</h2>
        <p>${first ? html(first.detail) : clients.length ? 'New requests and overdue work will appear here.' : 'Create a client record to start tracking their site and set up portal access.'}</p>
        ${first ? `<a class="button" href="${html(first.href)}">${html(first.action)}</a>` :
          clients.length ? '<a class="button" href="#clients">View clients</a>' : actionButton('newClient','Add client','','')}
      </section>
      ${rest.length ? section('Also needs attention',queue(rest)) : ''}
      ${later.length > (items.length ? 0 : 1) ? `<details class="panel guided-disclosure"><summary>Upcoming website work</summary>${queue(items.length ? later : later.slice(1))}</details>` : ''}
      ${billingDrafts.length ? section('Billing drafts to review',queue(billingDrafts)) : ''}
      ${waiting.length ? `<details class="panel guided-disclosure"><summary>Waiting on clients · ${waiting.length}</summary>${queue(waiting)}</details>` : ''}
    </div>`;
}
function inbox() {
  const list = sortedNewest(state.data.tickets.filter(t => state.inboxFilter === 'all' || (state.inboxFilter === 'active' ? isActiveTicket(t) : t.status === state.inboxFilter)));
  const found = list.find(t => String(t.id) === String(state.ticketId)) || list[0];
  state.ticketId = found?.id ?? null;
  const mode = String(state.data.mailMode || '').toLowerCase();
  const live = ['live','resend','configured'].includes(mode);
  const mail = live ? '' : mode === 'sandbox'
    ? '<p class="mail-note">Sandbox email is on. You can try sending, but nothing goes to a real mailbox.</p>'
    : '<p class="mail-note">Live email is not connected. Portal tickets still work.</p>';
  const filters = `<div class="filter-bar"><label>Filter requests<select id="inbox-filter">${[['active','Active'],['all','All requests'],...ticketStatuses.map(status => [status,label(status)])].map(([x,v])=>option(x,v,state.inboxFilter)).join('')}</select></label></div>`;
  const items = list.length ? `<ul class="list">${list.map(t=>`<li><button class="row ticket-pick" data-command="selectTicket" data-id="${html(t.id)}" aria-pressed="${String(t.id) === String(state.ticketId)}"><div class="row-main"><strong>${html(t.subject)}</strong><span class="meta">${html([client(t.clientId)?.name || t.from || 'Unassigned',label(t.source)].filter(Boolean).join(' · '))}</span></div>${pill(t.status)}</button></li>`).join('')}</ul>` : empty('No requests here','Try a different filter or wait for a new message.');
  const connect = state.data.gmailConnectAvailable ? actionButton('connectGmail','Connect or check Gmail sending') : '';
  return head('Inbox','Questions from the client portal and email belong in one queue.',connect) + mail + `<div class="inbox-grid"><section class="panel" aria-label="Ticket queue">${filters}${items}</section><section id="ticket-detail" class="panel ticket-content" aria-label="Selected ticket">${ticketDetail(found)}</section></div>`;
}
function ticketDetail(t) {
  if (!t) return empty('No ticket selected','Select a request to read the conversation.');
  const emailTicket = t.source === 'email';
  const thread = state.data.messages.filter(m=>String(m.ticketId)===String(t.id)).sort((x,y)=>String(x.createdAt||'').localeCompare(String(y.createdAt||'')));
  const linked = t.clientId && state.data.tasks.find(task=>task.sourceTicketId===t.id && task.clientId===t.clientId);
  const decision = reviewResult(t);
  const next = requestNextStep(t,linked);
  const statusOptions = emailTicket ? ticketStatuses : ticketStatuses.filter(status =>
    !['review','published'].includes(status) || status === t.status);
  const created = t.createdAt ? fmtDate(t.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
  return `<div class="panel-heading"><h2>${html(t.subject)}</h2>${pill(t.status)}</div><p class="meta">${html([label(t.source), t.from || client(t.clientId)?.name,created].filter(Boolean).join(' · '))}</p>
  <div class="request-guide">
    <div><strong>${html(next.label)}</strong>${next.text ? `<p class="meta">${html(next.text)}</p>` : ''}</div>
    ${next.command ? actionButton(next.command,next.action || next.label,t.id,'') : next.href ?
      (next.href === '#request-reply' ? actionButton('focusReply',next.action,t.id,'') : `<a class="button" href="${html(next.href)}">${html(next.action)}</a>`) : ''}
  </div>
  <details class="request-tools"><summary>Request details and actions</summary>
  <div class="actions"><label>Request status<select id="ticket-status" data-id="${html(t.id)}">${options(statusOptions,t.status)}</select></label>${emailTicket ? `<label>Organize under a client<select id="ticket-client" data-id="${html(t.id)}">${clientsOptions(t.clientId,'Unassigned')}</select></label>` : ''}</div>
  ${t.category || t.page || t.requestedBy ? `<p class="meta">${html([requestCategories[t.category],t.page,t.requestedBy && 'Requested by '+fmtDate(t.requestedBy)].filter(Boolean).join(' · '))}</p>` : ''}
  ${!emailTicket ? `<div class="linked-work">
    <h3>Preview and publication</h3>
    ${t.review ? `<p>Version ${html(t.review.version)} · ${decision?.reviewDecision === 'approved' ? 'Approved' :
      decision?.reviewDecision === 'changes' ? 'Changes requested' : 'Awaiting decision'}</p>
      <p>${html(t.review.url)}</p>` : ''}
    ${t.publication ? `<p>Published to ${html(t.publication.url)}</p>${paragraph(t.publication.summary)}` : ''}
    ${isActiveTicket(t) ? `<div class="actions">
      ${actionButton('sendReview',t.review ? 'Send revised preview' : 'Send preview',t.id)}
      ${!t.review || decision?.reviewDecision === 'approved' ? actionButton('publishChange','Record publication',t.id) : ''}
      </div>` : ''}
    </div>` : ''}
  <div class="linked-work">
    <span class="eyebrow">Private website work</span>
    ${linked ? `<div class="actions"><strong>${html(linked.title)}</strong>${pill(linked.status)} <a href="${clientHref(t.clientId)}">Open checklist</a></div>`
      : t.clientId ? actionButton('taskFromTicket','Create checklist task',t.id)
      : '<p class="meta">Assign a client to create a private checklist task.</p>'}
  </div>
  </details>
  <div class="conversation"><article class="message"><h3>Original request</h3>${paragraph(t.body)}</article>${thread.map(m=>`<article class="message ${m.internal ? 'internal' : ''}"><h3>${html(m.deliveryKey ? 'Email reply' : m.internal ? 'Internal note' : m.preview ? 'Preview version '+m.preview.version : m.reviewDecision ? (m.reviewDecision==='approved'?'Approved version ':'Changes requested for version ')+m.reviewVersion+' by '+m.author : label(m.author))}</h3><span class="meta">${html(fmtDate(m.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))}</span>${paragraph(m.body)}</article>`).join('')}</div>
  <form id="reply-form" class="compose" data-id="${html(t.id)}">
    <label>Message<textarea name="body" required maxlength="6000" placeholder="Write a reply or leave an internal note"></textarea></label>
    <div class="actions">${emailTicket
       ? `<button class="button" type="submit" name="intent" value="email">Email original sender</button><button class="button secondary" type="submit" name="intent" value="internal">Add private note</button>`
       : `<button class="button" type="submit" name="intent" value="portal">Reply to client</button><button class="button secondary" type="submit" name="intent" value="internal">Add private note</button>`}</div>
    <p class="error" data-form-error role="alert" hidden></p>
  </form>`;
}
function clients() {
  const list = state.data.clients.filter(c=>[c.name,c.email,c.plan,c.website].join(' ').toLowerCase().includes(state.clientFilter.toLowerCase()));
  return head('Clients','Keep care plans, website details, and account access in one place.',actionButton('newClient','Add client','',''))+
    `<div class="panel"><div class="filter-bar"><label class="visually-hidden" for="client-filter">Search clients</label><input id="client-filter" type="search" value="${html(state.clientFilter)}" placeholder="Search name, email, website, or plan"></div><div id="clients-results">${clientTable(list)}</div></div>`;
}
function clientTable(list) {
  if (!list.length) return empty('No matching clients',state.data.clients.length ? 'Try a different search.' : 'Add your first client to track their website and give them portal access.');
  return table(['Client','Website','Care plan','Status','Actions'],list.map(c=>[
    `<a class="client-name" href="${clientHref(c.id)}">${html(c.name)}</a><span class="meta">${html(c.email)}</span>`,
    html(c.website || 'Not set'),html(c.plan || 'Not set'),pill(c.status),
    `<div class="tools"><a class="button secondary small" href="${clientHref(c.id)}">Open checklist</a></div>`]));
}
const templates = [['','No starter checklist'],['launch','Website launch'],['care','Ongoing website care'],['both','Launch + ongoing care']];
function templateOptions(allowNone = true) {
  return templates.filter(([key])=>allowNone || key).map(([key,name])=>option(key,name,'')).join('');
}
// One next step per billing record. Both Today and client detail use the same
// ordering, so a stuck send is never presented as an ordinary draft.
function billingNextStep(doc,today) {
  if (doc.status === 'void') return null;
  if (doc.deliveryHold) return {priority:0,action:'Check email delivery',reason:'Check Gmail Sent before attempting another send.'};
  if (doc.voidRequest) return {priority:1,action:'Review pending cancellation',reason:'Confirm that the old Stripe payment link is closed before moving on.'};
  if (doc.kind==='invoice' && doc.status==='sent' && doc.due && doc.due<today)
    return {priority:2,action:'Review overdue invoice',reason:'Check whether payment has arrived before following up.'};
  if (doc.status==='draft' && doc.kind==='receipt') return {priority:3,action:'Review receipt draft',reason:'Check the receipt before you publish it or email it to the client.'};
  if (doc.status==='draft' && doc.kind==='invoice') return {priority:4,
    action:doc.stripeStartedAt ? 'Finish invoice email' : 'Review invoice draft',
    reason:doc.stripeStartedAt ? 'Use the existing payment link. Do not create a second invoice.' : 'Review the invoice, then decide whether to publish or email it.'};
  return null;
}
function clientBilling(c) {
  const docs = state.data.documents.filter(doc=>doc.clientId===c.id);
  const today = localStudioDate();
  const next = sortedNewest(docs).map(doc=>({doc,step:billingNextStep(doc,today)})).filter(({step})=>step)
    .sort((a,b)=>a.step.priority-b.step.priority)[0];
  const issued = docs.filter(doc=>doc.kind==='invoice' && doc.status==='sent');
  const outstanding = issued.reduce((total,doc)=>total+Number(doc.totalCents||0),0);
  const summary = issued.length ? issued.length+' unpaid '+(issued.length===1?'invoice':'invoices')+' · '+money(outstanding) :
    'No issued invoices are awaiting payment.';
  return section('Client billing',`<p class="meta">${html(summary)}</p>
    ${next ? `<div class="guided-focus"><span class="eyebrow">Next billing step</span><h3>${html(next.doc.number)} · ${money(next.doc.totalCents)}</h3>
      <p>${html(next.step.reason)}</p><a class="button" href="${html(billingDocHref(next.doc.id))}">${html(next.step.action)}</a></div>` :
      '<p>Start a private draft when you have agreed on the amount to bill. Nothing is sent automatically.</p>'}
    ${docs.length ? `<p><a href="${html(clientBillingHref(c.id))}">View this client’s invoices and receipts</a></p>` : ''}`,
    actionButton('draftClientInvoice','Draft invoice for this client',c.id));
}
function clientDetail(c) {
  const tasks = state.data.tasks.filter(t=>String(t.clientId)===String(c.id));
  const reports = state.data.careReports.filter(report=>report.clientId===c.id).sort((a,b)=>b.month.localeCompare(a.month));
  const done = tasks.filter(t=>t.status==='done').length;
  const count = tasks.length;
  const visible = tasks.filter(t=>state.checklistFilter==='all' || (state.checklistFilter==='done' ? t.status==='done' : t.status!=='done'))
    .sort((x,y)=>Number(x.status==='done')-Number(y.status==='done') || (x.due||'9999').localeCompare(y.due||'9999'));
  const readout = `<section class="panel client-overview" aria-label="Client details"><div><span class="eyebrow">Account</span><h2>Client details</h2>
    <dl class="client-details"><div><dt>Email</dt><dd>${html(c.email)}</dd></div><div><dt>Care plan</dt><dd>${html(c.plan||'Not set')}</dd></div><div><dt>Website</dt><dd>${html(c.website||'Not set')}</dd></div><div><dt>Status</dt><dd>${pill(c.status)}</dd></div></dl>
    <div class="actions">${actionButton('editClient','Edit client',c.id)}${c.status==='active' ? actionButton('inviteClient','Create sign-in link',c.id) : ''}</div></div>
    <div class="checklist-meter"><span class="eyebrow">Checklist progress</span><strong>${done} of ${count} complete</strong>
    <progress aria-label="Checklist progress" value="${done}" max="${count||1}"></progress><p class="meta">${count ? (count-done)+' task'+(count-done===1?'':'s')+' left' : 'Add a task or start from a template.'}</p></div></section>`;
  const rows = visible.length ? `<ul class="list">${visible.map(t=>`<li class="checklist-row" data-state="${html(t.status)}">
     <label class="task-check"><input type="checkbox" data-task-toggle="${html(t.id)}" ${t.status==='done'?'checked':''}><span><strong>${html(t.title)}</strong><span class="meta">${t.due ? 'Due '+html(fmtDate(t.due)) : 'No due date'}${t.status==='doing' ? ' · In progress' : ''}</span></span></label>
     <div class="actions">${linkedTicketLink(t)}${actionButton('editTask','Edit',t.id)}${actionButton('deleteTask','Remove',t.id)}</div>
    </li>`).join('')}</ul>` : empty(count ? 'No tasks match this filter' : 'No checklist tasks',count ? 'Choose a different filter to see the rest of this checklist.' : 'Add a task or apply a starter checklist for this client.');
  return `<a class="back-link" href="#clients">← All clients</a>`+head(c.name,'Track this website’s tasks and manage client access without leaving this page.',actionButton('newTask','Add task',c.id,''),'Client workspace')+
    readout+clientBilling(c)+`<section class="panel client-checklist" aria-labelledby="checklist-heading"><div class="panel-heading"><h2 id="checklist-heading">Website checklist</h2>${actionButton('applyTemplate','Add starter checklist',c.id)}</div>
    <div class="filter-bar"><label>Show tasks<select id="checklist-filter">${[['all','All tasks'],['remaining','Still to do'],['done','Completed']].map(([key,name])=>option(key,name,state.checklistFilter)).join('')}</select></label></div>${rows}</section>`+
    section('Published care summaries',reports.length ? `<ul class="list">${reports.map(report=>
      `<li class="row"><div class="row-main"><strong>${html(fmtDate(report.month+'-01',{month:'long',year:'numeric'}))}</strong>
      ${paragraph(report.summary)}${report.nextSteps ? paragraph(report.nextSteps) : ''}</div>
      ${actionButton('editCareReport','Edit summary',report.id)}</li>`).join('')}</ul>` :
      empty('No reports yet','Publish a summary after reviewing the work completed.'),actionButton('newCareReport','Write summary',c.id));
}
function work() {
  const groups = ['todo','doing','done'];
  const columns = groups.map(g => {
    const tasks = getArray(state.data.tasks).filter(x=>x.status===g && (!state.workClient || String(x.clientId)===state.workClient)).sort((x,y)=>(x.due||'9999').localeCompare(y.due||'9999'));
    return section(label(g), tasks.length ? tasks.map(t => `<article class="task"><h3>${html(t.title)}</h3><span class="meta">${html(cname(t.clientId))}</span><span class="meta">${t.due ? 'Due '+html(fmtDate(t.due)) : 'No due date'}</span><div class="actions">${linkedTicketLink(t)}${actionButton('editTask','Edit',t.id)}${g !== 'done' ? actionButton('advanceTask',g==='todo'?'Start':'Mark done',t.id) : ''}</div></article>`).join('') : empty('No tasks here','Website work will show up in this column.'));
  });
  return head('Website work','Prioritize what needs to happen next across all client websites.',actionButton('newTask','Add website task',state.workClient,''))+`<div class="filter-bar"><label>Client<select id="work-client-filter">${clientsOptions(state.workClient,'All clients')}</select></label></div><div class="kanban">${columns.join('')}</div>`;
}
// The Dashboard owns Stripe refunds; the portal never asks for card details or
// silently expands the restricted key's payment permissions.
function stripeInvoiceDashboard(doc) {
  const account = state.data.stripeDashboardAccount;
  if (!/^acct_[a-z0-9]+$/i.test(account || '') || !/^in_[a-z0-9]+$/i.test(doc.stripeInvoiceId || '')) return '';
  return 'https://dashboard.stripe.com/' + account + '/invoices/' + doc.stripeInvoiceId;
}
function invoiceActions(doc) {
  if (doc.kind !== 'invoice' || doc.deliveryHold || doc.status === 'void') return '';
  const stripe = stripeInvoiceDashboard(doc);
  if (doc.status === 'paid') {
    if (stripe) return actionButton('stripeRefund','Refund in Stripe',doc.id);
    if (!doc.stripeStartedAt && !doc.stripeInvoiceId && (doc.refundedCents || 0) < doc.totalCents)
      return actionButton('recordRefund','Record external refund',doc.id);
    return '';
  }
  if (doc.voidRequest) return actionButton(doc.voidRequest,'Retry ' + (doc.voidRequest === 'replaceInvoice' ? 'replacement' : 'cancellation'),doc.id) +
    (stripe ? `<a class="button secondary small" href="${stripe}" target="_blank" rel="noopener noreferrer">Review in Stripe</a>` : '');
  if (doc.stripeStartedAt && !doc.stripeInvoiceId) return '';
  return (['draft','sent'].includes(doc.status) ? actionButton('cancelInvoice',doc.status==='draft' ? 'Cancel draft' : 'Cancel invoice',doc.id) : '') +
    (doc.status === 'sent' ? actionButton('replaceInvoice','Edit via replacement',doc.id) : '');
}
function billing() {
  const scopedId = billingClientId();
  const selected = scopedId ? '' : selectedRecordId('billing');
  const account = client(scopedId);
  const selectedClient = client(record('documents',selected)?.clientId);
  const documents = sortedNewest(state.data.documents).filter(d=>
    selected ? d.id === selected : (!scopedId || d.clientId === scopedId) &&
      (scopedId || !state.documentsFilter || d.kind === state.documentsFilter));
  const entries = documents.map(d=>[
    `<strong>${html(d.number || 'Draft')}</strong><span class="meta">${html(label(d.kind))}</span>`,
    html(cname(d.clientId)),html(d.paidOn ? fmtDate(d.paidOn) : d.due ? fmtDate(d.due) : (d.issuedAt ? fmtDate(d.issuedAt) : 'Not set')),money(d.totalCents),
    pill(d.status)+(d.stripeInvoiceId ? '<span class="meta">Stripe invoice</span>' : '')+
    (d.deliveryHold ? '<span class="meta">Check Gmail Sent</span>' : '')+
    (d.voidRequest ? '<span class="meta">Cancellation awaiting Stripe confirmation</span>' : '')+
    (d.replacesInvoiceNumber ? '<span class="meta">Replaces '+html(d.replacesInvoiceNumber)+'</span>' : '')+
    (d.refundedCents ? '<span class="meta">External refunds recorded: '+money(d.refundedCents)+'</span>' : ''),

    `<div class="tools"><a class="button secondary small" href="/document/${encodeURIComponent(d.id)}" target="_blank" rel="noopener">View / print</a>
    ${d.deliveryHold
      ? actionButton('resolveSent','Confirm sent',d.id)+actionButton('resolveNotSent','Confirm not sent',d.id)
      : d.voidRequest ? '' : `${d.status==='draft' ? (d.kind==='receipt' ? actionButton('editReceipt','Edit receipt draft',d.id)+actionButton('publishReceipt','Publish without email',d.id) : (d.stripeStartedAt ? '' : actionButton('editInvoice','Edit draft',d.id)+actionButton('publishInvoice','Publish without email',d.id))) : ''}
      ${d.status!=='void' && !d.mailId ? actionButton('sendDoc',d.kind==='receipt'?'Email receipt':'Email invoice',d.id) : ''}`}
    ${d.kind==='invoice' && d.status==='sent' && !d.deliveryHold && !d.voidRequest && !d.stripeStartedAt ? actionButton('payment','Record payment',d.id) : ''}
    ${invoiceActions(d)}</div>`,
  ]);
  const filters = selected ? `<p class="filter-bar">${selectedClient ? `<a href="${html(clientBillingHref(selectedClient.id))}">Back to this client’s billing</a>` : '<a href="#billing">See all billing documents</a>'}</p>` : scopedId ?
    `<p class="filter-bar">${account ? `<a href="${html(clientHref(account.id))}">Back to client workspace</a> · ` : ''}<a href="#billing">See all billing documents</a></p>` : `<div class="filter-bar"><label>Document type<select id="document-filter">${option('','All documents',state.documentsFilter)}${options(['invoice','receipt'],state.documentsFilter)}</select></label></div>`;
  return head(account ? account.name+' billing' : 'Billing',
    account ? 'Invoices and receipts for this client only.' : 'Manage invoices, record payments and refunds, and send receipts.',
    actionButton(account ? 'draftClientInvoice' : 'newInvoice','Draft invoice',account?.id||'','')+
    (!scopedId && state.data.stripeVerificationAvailable ? actionButton('checkStripe','Check live Stripe','','') : ''))+
    `<section class="panel" aria-label="Billing documents">${filters}${entries.length?table(['Document','Client','Date','Total','Status','Actions'],entries):empty('No documents here','Draft an invoice to get started. A receipt is created after you record payment.')}</section>`;
}
function appointments() {
  const selected = selectedRecordId('appointments');
  const list = state.data.appointments.filter(item=>!selected || item.id===selected).sort((x,y)=> Number(y.status==='requested')-Number(x.status==='requested') || String(x.preferred||'').localeCompare(String(y.preferred||'')));
  return head('Appointments','Review preferred times and confirm meeting requests.')+
    (selected ? '<p class="filter-bar"><a href="#appointments">See all appointments</a></p>' : '')+
    (list.length ? `<div class="section-stack">${list.map(a=>`<article class="panel"><div class="panel-heading"><h2>${html(a.title)}</h2>${pill(a.status)}</div><p class="meta">${html(cname(a.clientId))} · ${html(a.preferred || 'Flexible timing')}</p>${a.notes ? paragraph(a.notes) : ''}<div class="actions">${a.status!=='confirmed'?actionButton('confirmAppointment','Confirm request',a.id):''}${a.status!=='declined'?actionButton('declineAppointment','Decline request',a.id):''}</div></article>`).join('')}</div>` : section('Client requests',empty('Nothing to schedule','New appointment requests will appear here.')));
}

// A native dialog traps keyboard focus and supports Escape. Error messages
// remain beside the relevant form instead of erasing the user's input.
function showDialog(title,content) {
  $('#dialog-title').textContent = title;
  dialogBody.innerHTML = content;
  if (!dialog.open) dialog.showModal();
  const auto = dialogBody.querySelector('[autofocus]');
  auto?.focus();
}
function field(name,title,value='',attributes='',type='text') {
  return `<label>${html(title)}<input name="${name}" type="${type}" value="${html(value)}" ${attributes}></label>`;
}
function formMarkup(action,content,submit='Save',id='') {
  return `<form class="form-stack" data-form-action="${action}" data-id="${html(id)}">${content}
  <p class="error" data-form-error role="alert" hidden></p><div class="actions"><button class="button secondary" data-close type="button">Cancel</button><button class="button" type="submit">${html(submit)}</button></div></form>`;
}
function alertForm(form, message) {
  const output = $('[data-form-error]',form);
  if (output) { output.textContent = message; output.hidden = false; }
}
function clientForm(c) {
  showDialog(c ? 'Edit client' : 'Add client',formMarkup('saveClient',`<div class="field-grid">
    ${field('name','Business name',c?.name,'required maxlength="120" autofocus')}
    ${field('email','Portal and billing email',c?.email,'required maxlength="240" autocomplete="email"','email')}
    ${field('website','Website URL',c?.website,'maxlength="300" placeholder="https://…"','url')}
    ${field('plan','Care plan or notes',c?.plan,'maxlength="120" placeholder="e.g., Ongoing care"')}
    <label>Status<select name="status">${options(['active','paused'],c?.status||'active')}</select></label></div>
    ${c ? '' : `<div class="onboarding-options"><label>Starter checklist<select name="template">${templateOptions()}</select></label><label class="check"><input type="checkbox" name="createInvite"> Create a private portal sign-in link</label><p class="meta">No email is sent. Copy the link to share it yourself.</p></div>`}`,c?'Save client':'Create client',c?.id));
}
function taskForm(t, presetClient='') {
  if (!state.data.clients.length) return setNotice('Add a client before creating a website task.',true);
  showDialog(t ? 'Edit website task' : 'Add website task', formMarkup('saveTask',`${(clientDetailId() || t?.sourceTicketId)
    ? `<p class="meta">Checklist for ${html(cname(t?.clientId||presetClient||clientDetailId()))}</p><input type="hidden" name="clientId" value="${html(t?.clientId||presetClient||clientDetailId())}">`
    : `<label>Client<select required name="clientId">${clientsOptions(t?.clientId||presetClient)}</select></label>`}
   ${field('title','Task',t?.title,'required maxlength="180" autofocus placeholder="e.g., Update spring services page"')}
   <div class="field-grid">${field('due','Due date (optional)',dateValue(t?.due),'','date')}<label>Status<select name="status">${options(['todo','doing','done'],t?.status||'todo')}</select></label></div>`,'Save task',t?.id));
}
function linkedTaskForm(ticket) {
  if (!ticket?.clientId) return;
  showDialog('Create checklist task',formMarkup('taskFromTicket',
    `<p class="meta">Add private work to ${html(cname(ticket.clientId))}’s checklist. The request stays open and no message is sent.</p>
     ${field('title','Task title',ticket.subject,'required maxlength="180" autofocus')}
     ${field('due','Due date (optional)','','','date')}`, 'Create task',ticket.id));
}
function lineMarkup(line={}) {
  return `<div class="invoice-line">${field('description','Description',line.description || '','required maxlength="200" placeholder="e.g., Monthly website care"')}
  ${field('quantity','Qty',line.quantity || '1','required min="1" max="1000" step="1"','number')}
  ${field('unit','Unit price ($)',line.unitCents == null ? '' : (line.unitCents/100).toFixed(2),'required min="0" max="100000" step="0.01"','number')}
  <button class="close" type="button" data-command="removeLine" aria-label="Remove line item">×</button></div>`;
}
function invoiceForm(draft,presetClient) {
  if (!state.data.clients.length) return setNotice('Add a client before drafting an invoice.',true);
  showDialog(draft ? 'Edit invoice draft' : 'Draft invoice',formMarkup('draftInvoice',`<p class="meta">Drafts stay private until you publish or email them. Check details before sending.</p>
   <div class="field-grid">${presetClient ? `<div><strong>Bill to</strong><p>${html(presetClient.name)}</p><input type="hidden" name="clientId" value="${html(presetClient.id)}"></div>` :
    `<label>Client<select required name="clientId" autofocus>${clientsOptions(draft?.clientId)}</select></label>`}
    ${field('due','Due date',dateValue(draft?.due),presetClient?'required autofocus':'required','date')}</div>
   <div id="invoice-lines" class="invoice-lines">${draft?.lines?.length ? draft.lines.map(lineMarkup).join('') : lineMarkup()}</div>
   <div class="actions">${actionButton('addLine','Add line item')}<strong id="invoice-total">Total: $0.00</strong></div>`,'Save draft',draft?.id));
  updateTotal();
}
// Convert entered decimal strings to integer cents without multiplying a fraction.
function dollarsToCents(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value) && !/^\.\d{1,2}$/.test(value)) return NaN;
  const [d,c=''] = value.split('.');
  return Number(d || 0) * 100 + Number(c.padEnd(2,'0'));
}
function collectLines(form) {
  return [...form.querySelectorAll('.invoice-line')].map(row => ({
    description:$('[name="description"]',row).value.trim(),
    quantity:Number($('[name="quantity"]',row).value),
    unitCents:dollarsToCents($('[name="unit"]',row).value),
  }));
}
function updateTotal() {
  const target = $('#invoice-total',dialogBody);
  if (!target) return;
  const lines = collectLines(target.closest('form'));
  target.textContent = 'Total: '+money(lines.reduce((sum,x)=>sum+(x.quantity*x.unitCents || 0),0));
}
const actionSuccess = {
  sendReview:'Preview shared in the client portal.', publishChange:'Publication recorded.',
  publishCareReport:'Care summary published.', saveClient:'Client saved.', saveTask:'Website task saved.', ticketStatus:'Ticket status updated.',
  assignTicket:'Client account updated.', reply:'Message posted.', emailReply:'Email request sent to the mail service.',
  cancelInvoice:'Invoice canceled. No email was sent.', replaceInvoice:'Original canceled. Review and send the replacement draft when ready.', recordRefund:'External refund recorded. No funds were moved.',
  draftInvoice:'Invoice draft saved.', publishInvoice:'Invoice published to the client portal.', sendDocument:'Document emailed.',
  recordPayment:'Payment recorded and a private receipt draft created.', saveReceipt:'Receipt draft saved.', publishReceipt:'Receipt published to the client portal.', resolveDocumentDelivery:'Email attempt resolved.', deleteTask:'Task removed.', appointmentStatus:'Appointment updated.',
};
function mailFeedback(result,fallback) {
  const mode = String(result.mailMode || state.data.mailMode || '').toLowerCase();
  return mode==='sandbox' ? 'Sandbox send recorded. No external email was sent.' :
    mode==='live' ? 'Accepted by the email provider; delivery is not yet confirmed.' : fallback;
}
async function mutate(action,fields = {}) {
  return api('/api/action',{action,...fields});
}
function invitePanel(urlText) {
  let target;
  try { target = new URL(urlText,location.origin); } catch { throw new Error('The server did not return an invite link.'); }
  if (!['http:','https:'].includes(target.protocol)) throw new Error('The server did not return a valid invite link.');
  showDialog('Client sign-in link',`<div class="form-stack"><p>Share this private link only with the intended client. Don’t post it publicly.</p>${field('inviteUrl','Private link',target.href,'readonly autofocus','url')}<div class="actions">${actionButton('copyInvite','Copy link','','')}<button type="button" class="button secondary" data-close>Done</button></div></div>`);
}
function confirmAction(action,id,title,copy,submit,extra={}) {
  // Purpose-specific actions are submitted from this confirmation, never simply
  // by opening a document or clicking a row.
  showDialog(title,formMarkup(action,`<p class="description">${html(copy)}</p>${Object.entries(extra).map(([k,v])=>`<input type="hidden" name="${k}" value="${html(v)}">`).join('')}`,submit,id));
}
// Receipts document a payment already received; this never starts collection.
function localStudioDate() {
  const parts = new Intl.DateTimeFormat('en-US',{timeZone:'America/Denver',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const get = name => parts.find(part=>part.type===name)?.value;
  return [get('year'),get('month'),get('day')].join('-');
}
function paymentForm(id) {
  const doc = record('documents',id);
  if (!doc) return;
  showDialog('Record payment',formMarkup('recordPayment',`<p>Mark invoice <strong>${html(doc.number || '')}</strong> for <strong>${money(doc.totalCents)}</strong> as paid only after you’ve received the funds. This creates a private receipt draft without charging or emailing the client.</p>
  <div class="field-grid">${field('method','Payment method','','required maxlength="100" autofocus placeholder="Bank transfer, check, etc."')}
  ${field('paidOn','Payment date',localStudioDate(),`required max="${localStudioDate()}"`,'date')}</div>`,'Record payment',id));
}
function receiptForm(doc) {
  if (!doc) return;
  showDialog('Edit receipt draft',formMarkup('saveReceipt',`<p class="meta">Receipt ${html(doc.number)} · ${money(doc.totalCents)} · ${html(cname(doc.clientId))}. These details will be visible to the client once published.</p>
   <div class="field-grid">${field('method','Payment method',doc.method,'required maxlength="100" autofocus')}
   ${field('paidOn','Payment date',dateValue(doc.paidOn),`required max="${localStudioDate()}"`,'date')}</div>
   ${field('reference','Payment reference (optional)',doc.reference,'maxlength="120" placeholder="e.g., Check #103"')}
   <label>Customer-visible note (optional)<textarea name="notes" maxlength="1200">${html(doc.notes)}</textarea></label>`,'Save receipt draft',doc.id));
}
async function runCommand(command,id,button) {
  switch (command) {
    case 'connectGmail': {
      const result = await api('/api/email/gmail-connect',{});
      if (result.connected) { setNotice('Gmail passed the setup check. No email was sent.'); break; }
      const target = new URL(result.authorizationUrl);
      if (target.protocol !== 'https:' || !['connect.vercel.com','vercel.com'].includes(target.hostname))
        throw new Error('Unexpected Gmail authorization link.');
      location.assign(target.href);
      break;
    }
    case 'focusReply':
      $('#reply-form textarea')?.focus();
      break;
    case 'selectTicket': {
      state.ticketId = id;
      if (ticketRouteId() && ticketRouteId() !== id) history.replaceState(null,'','#inbox');
      const ticket = record('tickets',id);
      $('#ticket-detail').innerHTML = ticketDetail(ticket);
      for (const b of view.querySelectorAll('[data-command="selectTicket"]')) b.setAttribute('aria-pressed',String(b.dataset.id===id));
      break;
    }
    case 'newClient': clientForm(); break;
    case 'editClient': clientForm(record('clients',id)); break;
    case 'inviteClient': {
      const c = client(id);
      if (!c) break;
      confirmAction('invite',id,'Create private sign-in link',`Create a private sign-in link for ${c.name} (${c.email}). No email is sent automatically.`,'Create link');
      break;
    }
    case 'copyInvite': {
      const input = $('[name="inviteUrl"]',dialogBody);
      try {
        await navigator.clipboard.writeText(input.value);
        button.textContent = 'Copied';
      } catch {
        input.focus(); input.select(); setNotice('Link selected. Use your device’s Copy command.');
      }
      break;
    }
    case 'sendReview':
    case 'publishChange': {
      const ticket = record('tickets',id);
      if (!ticket) break;
      const preview = command === 'sendReview';
      showDialog(preview ? 'Send website preview' : 'Record website publication',formMarkup(command,
        field('url',preview ? 'Preview URL' : 'Live page URL',preview ? '' : ticket.page,'required maxlength="500"','url')+
        '<label>Summary<textarea name="summary" required maxlength="2500" rows="5"></textarea></label>'+
        (preview ? '<p class="meta">Use a version-specific link so clients can review the same preview later.</p>' :
          '<input type="hidden" name="reviewId" value="'+html(ticket.review?.id)+'"><p class="meta">Record this after deploying the change to the live website.</p>'),
        preview ? 'Share preview' : 'Record publication',id));
      break;
    }
    case 'newCareReport':
    case 'editCareReport': {
      const report = command === 'editCareReport' ? record('careReports',id) : null;
      const account = client(report?.clientId || id);
      if (!account) break;
      const month = report?.month || new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',timeZone:'America/Denver'}).format(new Date());
      showDialog('Website care summary',formMarkup('publishCareReport',
        field('month','Reporting month',month,report ? 'required readonly' : 'required','month')+
        `<label>Work completed<textarea name="summary" required maxlength="6000" rows="6">${html(report?.summary)}</textarea></label>
        <label>Next steps (optional)<textarea name="nextSteps" maxlength="2500" rows="3">${html(report?.nextSteps)}</textarea></label>
        <p class="meta">Publishing makes this summary visible in the client portal. A summary for the same month updates the existing one.</p>`,
        'Publish summary',account.id));
      break;
    }
    case 'newTask': taskForm(null,id); break;
    case 'taskFromTicket': linkedTaskForm(record('tickets',id)); break;
    case 'applyTemplate': {
      const c = client(id);
      if (!c) break;
      showDialog('Add starter checklist',formMarkup('applyChecklist',`<p class="meta">Add standard tasks to ${html(c.name)}. Tasks already added from this checklist won’t be duplicated.</p>
        <label>Checklist<select name="template" required autofocus>${templateOptions(false)}</select></label>`,'Add tasks',id));
      break;
    }
    case 'deleteTask': {
      const task = record('tasks',id);
      if (task) confirmAction('deleteTask',id,'Remove checklist task',`Remove “${task.title}” from ${cname(task.clientId)}’s checklist? This can’t be undone.`,'Remove task');
      break;
    }
    case 'editTask': taskForm(record('tasks',id)); break;
    case 'advanceTask': {
      const task = record('tasks',id);
      if (!task) break;
      await mutate('taskStatus',{id,status:task.status==='todo'?'doing':'done'});
      await load(); render(); setNotice('Task status updated.');
      $('#workspace').focus({preventScroll:true});
      break;
    }
    case 'newInvoice': invoiceForm(); break;
    case 'draftClientInvoice': {
      const account = client(id);
      if (account) invoiceForm(null,account);
      break;
    }
    case 'editInvoice': invoiceForm(record('documents',id)); break;
    case 'addLine': {
      const list = $('#invoice-lines',dialogBody);
      if (list.children.length >= 30) return;
      list.insertAdjacentHTML('beforeend',lineMarkup());
      $('input',list.lastElementChild).focus(); break;
    }
    case 'removeLine': {
      const list = $('#invoice-lines',dialogBody);
      if (list.children.length === 1) { alertForm(button.closest('form'),'An invoice needs at least one line.'); break; }
      button.closest('.invoice-line').remove(); updateTotal();
      $('[data-command="addLine"]',dialogBody).focus(); break;
    }
    case 'payment': paymentForm(id); break;
    case 'editReceipt': receiptForm(record('documents',id)); break;
    case 'publishReceipt': {
      const doc = record('documents',id);
      if (doc) confirmAction('publishReceipt',id,'Publish receipt',`Make this ${money(doc.totalCents)} receipt available in the client portal for ${cname(doc.clientId)}. No email is sent.`,'Publish receipt');
      break;
    }
    case 'resolveSent':
    case 'resolveNotSent': {
      const doc = record('documents',id);
      const confirmedSent = command==='resolveSent';
      if (doc) confirmAction('resolveDocumentDelivery',id,confirmedSent?'Confirm email was sent':'Confirm email was not sent',
        confirmedSent
          ? `After finding ${doc.number} in Gmail Sent, mark this document as sent. It becomes visible in the client portal if it was a draft. No email is sent now.`
          : `Only continue if you checked Gmail Sent and confirmed ${doc.number} was not sent. This clears the hold and allows a later send. No email is sent now.`,
        confirmedSent?'Confirm sent':'Clear send hold',{outcome:confirmedSent?'sent':'notSent'});
      break;
    }
    case 'cancelInvoice':
    case 'replaceInvoice': {
      const doc = record('documents',id);
      if (!doc) break;
      const replacing = command === 'replaceInvoice';
      const link = doc.stripeInvoiceId ? ' Its existing Stripe payment link will stop accepting payments.' : '';
      confirmAction(command,id,replacing?'Cancel and replace invoice':'Cancel invoice',
        `${doc.number} · ${money(doc.totalCents)}. This keeps the original as a canceled record.${link} ${replacing?'A new private draft will open for editing. ':''}No email will be sent.`,
        replacing?'Cancel and draft replacement':'Cancel invoice');
      break;
    }
    case 'stripeRefund': {
      const doc = record('documents',id);
      const link = doc && stripeInvoiceDashboard(doc);
      if (link) showDialog('Refund in Stripe',`<div class="form-stack"><p>${html(doc.number)} · ${money(doc.totalCents)}. In Stripe, open the invoice’s credit-note action and, if Stripe collected the payment, choose a refund to the original payment method. You can choose a full or partial refund there.</p><p>Stripe confirms and tracks the refund. The invoice and original receipt stay unchanged in Cortelis.</p><div class="actions"><a class="button primary" href="${link}" target="_blank" rel="noopener noreferrer">Open invoice in Stripe</a><button class="button secondary" type="button" data-close>Close</button></div></div>`);
      break;
    }
    case 'recordRefund': {
      const doc = record('documents',id);
      if (!doc) break;
      const remaining = doc.totalCents-(doc.refundedCents || 0);
      showDialog('Record an external refund',formMarkup('recordRefund',`<p>Record money already returned outside Stripe for ${html(doc.number)}. Available to record: <strong>${money(remaining)}</strong>. This does not move money or email the client.</p>
        ${field('amount','Refund amount ($)','','required min="0.01" max="'+(remaining/100).toFixed(2)+'" step="0.01"','number')}
        ${field('refundedOn','Refund date',localStudioDate(),'required','date')}
        ${field('reference','Refund reference','','required maxlength="120" placeholder="e.g., Bank transfer reference"')}`,'Record refund',id));
      break;
    }
    case 'publishInvoice': {
      const doc = record('documents',id);
      if (doc) confirmAction('publishInvoice',id,'Publish invoice',`Make this ${money(doc.totalCents)} invoice available in the client portal for ${cname(doc.clientId)}. No email is sent.`,'Publish invoice');
      break;
    }
    case 'checkStripe': {
      const stripe = await mutate('checkStripe');
      const readiness = stripe.ready ? 'Stripe reports that charges and payouts are ready.' :
        'Stripe reports charges ' + (stripe.chargesReady ? 'ready' : 'not ready') +
        ' and payouts ' + (stripe.payoutsReady ? 'ready' : 'not ready') + '.';
      setNotice('Connected to ' + stripe.account + '. ' + readiness +
        (stripe.paymentsEnabled ? '' : ' Portal payments remain off.') + ' No charge or email was sent.');
      break;
    }
    case 'sendDoc': {
      const doc = record('documents',id);
      if (!doc) break;
      const c = client(doc.clientId);
      const mode = String(state.data.mailMode||'').toLowerCase();
      if (mode === 'disabled') return setNotice('Live email is disabled. You can still publish the document to the portal.',true);
      const destination = mode === 'sandbox' ? 'Test email only. No message leaves the sandbox.' : 'This sends to the client’s billing address.';
      confirmAction('sendDocument',id,`Email ${doc.kind==='receipt'?'receipt':'invoice'}`,`${c?.name || 'Client'} (${c?.email || 'no email'}) · ${money(doc.totalCents)}. ${destination}${doc.kind==='invoice' && doc.status!=='paid' && (state.data.stripeInvoicing || doc.stripeInvoiceUrl) ? ' The email includes a Stripe payment link.' : ''}`,'Send email');
      break;
    }
    case 'confirmAppointment':
    case 'declineAppointment': {
      const appt = record('appointments',id);
      const confirm = command==='confirmAppointment';
      if (appt) confirmAction('appointmentStatus',id,confirm?'Confirm appointment':'Decline appointment',confirm
        ? `Confirm “${appt.title}” for ${cname(appt.clientId)} at their requested time: ${appt.preferred || 'flexible timing'}.`
        : `Decline “${appt.title}” for ${cname(appt.clientId)}.`,confirm?'Confirm':'Decline',{status:confirm?'confirmed':'declined'});
      break;
    }
  }
}
document.addEventListener('click',async event => {
  const close = event.target.closest('[data-close],#close-dialog');
  if (close) { dialog.close(); return; }
  const logout = event.target.closest('[data-logout]');
  const button = event.target.closest('[data-command]');
  if (!logout && !button) return;
  const source = logout || button;
  try {
    if (source.disabled) return;
    source.disabled = true;
    if (logout) { await api('/api/auth/logout',{}); location.replace('/login'); }
    else await runCommand(button.dataset.command,button.dataset.id,button);
  } catch (error) { setNotice(error.message,true); }
  finally { source.disabled = false; }
});
document.addEventListener('submit',async event => {
  const form = event.target;
  if (!form.matches('#reply-form, [data-form-action]')) return;
  event.preventDefault();
  const submit = event.submitter || $('button[type="submit"]',form);
  const output = $('[data-form-error]',form);
  if (output) output.hidden = true;
  if (submit) submit.disabled = true;
  try {
    let action = form.dataset.formAction;
    let fields = Object.fromEntries(new FormData(form));
    if (form.dataset.id) fields.id = form.dataset.id;
    if (form.id === 'reply-form') {
      const intent = event.submitter?.value;
      const ticket = record('tickets',fields.id);
      if (!fields.body.trim()) throw new Error('Enter a message before posting.');
      if (intent === 'email') {
        if (state.data.mailMode === 'disabled') throw new Error('Live email is disabled.');
        confirmAction('emailReply',fields.id,'Email original sender',`Send this reply to ${ticket?.from || 'the original sender'}? ${state.data.mailMode==='sandbox' ? 'Sandbox only: no email will leave.' : ''}`,'Send email',{body:fields.body.trim()});
        return;
      }
      action = 'reply';
      fields.internal = intent === 'internal' || ticket?.source === 'email' || fields.internal === 'on';
    }
    if (action === 'draftInvoice') {
      fields = {id:fields.id,clientId:fields.clientId,due:fields.due,lines:collectLines(form)};
      if (!fields.lines.every(l=>l.description && Number.isSafeInteger(l.quantity) && l.quantity>0 && Number.isSafeInteger(l.unitCents) && l.unitCents>=0) || !fields.lines.some(l=>l.unitCents>0)) throw new Error('Add a description, whole-number quantity, and valid price for every line.');
    }
    if (action === 'recordRefund') fields = {id:fields.id,amountCents:dollarsToCents(fields.amount),refundedOn:fields.refundedOn,reference:fields.reference};
    if (action === 'invite') fields = {clientId:form.dataset.id};
    if (action === 'applyChecklist') fields = {clientId:form.dataset.id,template:fields.template};
    const creatingClient = action === 'saveClient' && !fields.id;
    if (creatingClient) {
      fields.createInvite = fields.createInvite === 'on';
      if (fields.createInvite && fields.status==='paused') throw new Error('Choose Active to create a sign-in link, or leave Create link unchecked.');
    }
    const result = await mutate(action,fields);
    if (action === 'invite') { invitePanel(result.url); return; }
    if (dialog.contains(form)) dialog.close();
    await load();
    if (creatingClient && result.client?.id) {
      state.checklistFilter = 'all';
      location.hash = clientHref(result.client.id);
    }
    render();
    let note = ['sendDocument','emailReply'].includes(action) ? mailFeedback(result,actionSuccess[action]) : actionSuccess[action];
    if (action === 'taskFromTicket') note = result.created ? 'Task added to the client’s private checklist.' : 'This request already has a linked task.';
    if (action === 'applyChecklist') note = result.added ? `${result.added} task${result.added===1?'':'s'} added.` : 'No new tasks were needed.';
    if (creatingClient) note = result.added ? `Client created with ${result.added} starter task${result.added===1?'':'s'}.` : 'Client created.';
    setNotice(note || 'Saved.');
    if (action === 'replaceInvoice' && result.replacement?.status === 'draft') invoiceForm(result.replacement);
    else if (creatingClient && result.url) invitePanel(result.url);
    else $('#workspace').focus({preventScroll:true});
  } catch (error) {
    // A Gmail timeout can persist a hold even though the request returned an
    // error. Refresh the row first so the owner sees the resolution controls.
    if (form.dataset.formAction==='sendDocument') {
      try {
        await load();
        if (record('documents',form.dataset.id)?.deliveryHold) {
          dialog.close(); render(); setNotice(error.message,true); return;
        }
      } catch { /* preserve the original send error */ }
    }
    if (form.isConnected) alertForm(form,error.message);
    else setNotice(error.message,true);
  } finally { if (submit) submit.disabled = false; }
});
document.addEventListener('input',event => {
  const e = event.target;
  if (e.id==='client-filter') {
    state.clientFilter = e.value;
    $('#clients-results').innerHTML = clientTable(state.data.clients.filter(c=>[c.name,c.email,c.plan,c.website].join(' ').toLowerCase().includes(e.value.toLowerCase())));
  }
  if (e.closest('.invoice-line')) updateTotal();
});
document.addEventListener('change',async event => {
  const field = event.target;
  if (field.matches('[data-task-toggle]')) {
    const id = field.dataset.taskToggle;
    const detail = clientDetailId();
    const checked = field.checked;
    field.disabled = true;
    try {
      await mutate('taskStatus',{id,status:checked?'done':'todo'});
      await load();
      if (clientDetailId()===detail) {
        render();
        [...view.querySelectorAll('[data-task-toggle]')].find(input=>input.dataset.taskToggle===id)?.focus();
      }
      setNotice(checked?'Task completed.':'Task reopened.');
    } catch (error) {
      field.checked = !checked;
      field.disabled = false;
      field.focus();
      setNotice(error.message,true);
    }
    return;
  }
  if (['inbox-filter','document-filter','checklist-filter','work-client-filter'].includes(field.id)) {
    if (field.id==='inbox-filter') {
      if (ticketRouteId()) history.replaceState(null,'','#inbox');
      state.inboxFilter = field.value;
    }
    else if (field.id==='checklist-filter') state.checklistFilter = field.value;
    else if (field.id==='work-client-filter') state.workClient = field.value;
    else state.documentsFilter = field.value;
    render();
    document.getElementById(field.id)?.focus();
    return;
  }
  if (!['ticket-status','ticket-client'].includes(field.id)) return;
  const status = field.id==='ticket-status';
  const id = field.dataset.id;
  field.disabled = true;
  try {
    await mutate(status?'ticketStatus':'assignTicket',status?{id,status:field.value}:{id,clientId:field.value});
    await load(); render(); setNotice(status?'Ticket status updated.':'Client account updated.');
  } catch (error) { render(); setNotice(error.message,true); }
  finally { document.getElementById(field.id)?.focus(); }
});
window.addEventListener('hashchange',() => {
  if (!state.user) return;
  if (location.hash === '#workspace') return;
  if (ticketRouteId()) state.inboxFilter = 'all';
  state.checklistFilter = 'all';
  render();
  if (!dialog.open) $('#workspace').focus({preventScroll:true});
  window.scrollTo({top:0});
});
(async () => {
  const now = new Date();
  $('#today').textContent = fmtDate(now,{weekday:'short',month:'short',day:'numeric',year:'numeric'});
  $('#today').dateTime = now.toISOString();
  try {
    const me = await api('/api/me');
    if (me.user?.role!=='owner') { location.replace(me.user ? '/client' : '/login'); return; }
    state.user = me.user;
    $('#owner-name').textContent = me.user.name || 'Cortelis';
    $('#avatar').textContent = (me.user.name || 'C').charAt(0).toUpperCase();
    await load(); render();
  } catch (error) {
    view.innerHTML = `<div class="panel"><h1>Workspace unavailable</h1><p class="description">${html(error.message)}</p><p><a href="/owner">Reload workspace</a></p></div>`;
    view.setAttribute('aria-busy','false');
  }
})();
