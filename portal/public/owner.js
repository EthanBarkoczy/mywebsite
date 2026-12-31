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
  confirmed:'Confirmed', declined:'Declined', canceled:'Canceled', draft:'Draft', sent:'Sent',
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
function head(title,subtitle,button = '',eyebrow = 'Flourish Web Studio') {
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
  return `<div class="table-scroll"><table><thead><tr>${columns.map(x => `<th scope="col">${html(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(x => '<tr>'+x.map((c,i) => `<td><span class="cell-label" aria-hidden="true">${html(columns[i])}</span>${c}</td>`).join('')+'</tr>').join('')}</tbody></table></div>`;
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
  const raw = location.hash.match(/^#clients\/([^/]+)(?:\/(?:closeout|kickoff|activity|care\/[^/]+))?$/)?.[1];
  try { return raw ? decodeURIComponent(raw) : ''; } catch { return ''; }
}
function clientHref(id) { return '#clients/'+encodeURIComponent(id); }
function closeoutHref(id) { return clientHref(id)+'/closeout'; }
function kickoffHref(id) { return clientHref(id)+'/kickoff'; }
function clientActivityHref(id) { return clientHref(id)+'/activity'; }
function clientActivityBack(item) {
  const account = item && client(item.clientId);
  return account ? '<p class="activity-return"><a href="'+html(clientActivityHref(account.id))+'">← Back to '+html(account.name)+' activity</a></p>' : '';
}
function careSummaryHref(report) { return clientHref(report.clientId)+'/care/'+encodeURIComponent(report.id); }
function careSummaryFor(ticket) {
  return state.data.careReports.find(report=>report.id===ticket.careReportId && report.clientId===ticket.clientId && report.publishedAt);
}
function careReportQuestions(report) {
  return sortedNewest(state.data.tickets.filter(ticket=>ticket.source==='portal' &&
    ticket.careReportId===report.id && ticket.clientId===report.clientId));
}
function focusClientGuideRoute() {
  const reportRoute=location.hash.match(/^#clients\/[^/]+\/care\/[^/]+$/);
  if (reportRoute) {
    const report=state.data.careReports.find(report=>careSummaryHref(report)===location.hash && report.clientId===clientDetailId());
    const heading=report && [...view.querySelectorAll('[data-care-heading]')].find(el=>el.dataset.careHeading===report.id);
    if (heading) { heading.focus(); return true; }
  }
  if (location.hash.startsWith('#inbox/') && $('#selected-ticket-heading')?.focus) {
    $('#selected-ticket-heading').focus(); return true;
  }
  const guide=location.hash.match(/^#clients\/[^/]+\/(closeout|kickoff|activity)$/)?.[1];
  if (!guide || !client(clientDetailId())) return false;
  const heading=$(guide==='closeout' ? '#care-closeout-heading' : guide==='activity' ? '#client-activity-heading' : '#kickoff-heading');
  if (!heading) return false;
  heading.focus();
  return true;
}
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
  for (const key of ['clients','tickets','messages','tasks','appointments','documents','careReports','extraWork','agreements','careCloseouts'])
    state.data[key] = getArray(response[key]);
  state.data.checklistOptions = getArray(response.checklistOptions);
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
  if (directTicket) {
    state.ticketId = directTicket.id;
    state.inboxFilter = 'all';
  }
  $('#crumb').textContent = detail ? 'Clients / '+detail.name : labels[tab];
  document.title = labels[tab] + ' | Flourish Web Studio';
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
  if (ticket.manualInquiry) {
    const waiting = ticket.status === 'waiting';
    return {label:waiting ? 'Waiting for a reply' : 'Follow up in the original email thread',
      text:ticket.nextStep || (waiting ? 'If a reply arrives, update this record manually.' : 'Review the request below and reply in your mailbox. This record does not sync with it.'),
      command:'editInquiryNextStep',action:'Edit next action'};
  }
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
    const item = {title:ticket.subject, detail:ticket.manualInquiry ? (ticket.nextStep || 'Manually logged inquiry') : cname(ticket.clientId), action:next.label, href:ticketHref(ticket.id)};
    if (ticket.status === 'waiting' || (ticket.status === 'review' && !reviewResult(ticket))) waiting.push(item);
    else if (ticket.manualInquiry || ticket.status === 'review' || needsReply || (ticket.status === 'inProgress' && linked?.status === 'done'))
      ready.push({...item, action:needsReply && !ticket.manualInquiry && ticket.status !== 'review' ? 'Read and reply' : next.label});
  }
  const byDue = (a,b) => (a.due || '9999').localeCompare(b.due || '9999');
  const closeouts = careCloseoutQueue(today);
  const kickoffs = kickoffQueue(today);
  // One guided closeout row takes the place of its linked handoff task in
  // Today; the task itself remains in the client's checklist and Website work.
  const remaining = tasks.filter(task=>task.status !== 'done' && !closeouts.handoffs.has(task.id) && !kickoffs.groupedTasks.has(task.id)).sort(byDue);
  const taskItem = task => ({title:task.title,detail:cname(task.clientId)+(task.due ? ' · Due '+fmtDate(task.due) : ''),
    href:clientHref(task.clientId),action:task.status === 'doing' ? 'Continue work' : 'Open checklist'});
  const due = remaining.filter(task=>task.due && task.due <= today).map(taskItem);
  const later = remaining.filter(task=>!task.due || task.due > today).map(taskItem);
  const billing = documents.filter(doc=>doc.deliveryHold || (doc.kind === 'invoice' && doc.status === 'sent' && doc.due && doc.due < today && !kickoffs.overdueDeposits.has(doc.id)))
    .sort(byDue).map(doc=>({title:doc.number,detail:cname(doc.clientId)+' · '+money(doc.totalCents),href:'#billing/'+encodeURIComponent(doc.id),
      action:doc.deliveryHold ? 'Check email delivery' : 'Review overdue invoice'}));
  const meetings = appointments.filter(item=>item.status === 'requested').map(item=>({title:item.title,
    detail:cname(item.clientId)+' · '+item.preferred,href:'#appointments/'+encodeURIComponent(item.id),action:'Review meeting request'}));
  const items = [...billing.filter(item=>item.action==='Check email delivery'),...ready,...closeouts.urgent,...kickoffs.urgent,...due,...meetings,
    ...billing.filter(item=>item.action!=='Check email delivery')];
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
        <p>${first ? html(first.detail) : clients.length ? 'New requests and overdue work will appear here.' : 'Once a prospect becomes a client, add their record here. Creating it does not give them a login.'}</p>
        ${first ? `<a class="button" href="${html(first.href)}">${html(first.action)}</a>` :
          clients.length ? '<a class="button" href="#clients">View clients</a>' : actionButton('newClient','Add client','','')}
      </section>
      ${rest.length ? section('Also needs attention',queue(rest)) : ''}
      ${later.length > (items.length ? 0 : 1) ? `<details class="panel guided-disclosure"><summary>Upcoming website work</summary>${queue(items.length ? later : later.slice(1))}</details>` : ''}
      ${closeouts.upcoming.length ? `<details class="panel guided-disclosure"><summary>Upcoming care closeouts · ${closeouts.upcoming.length}</summary>${queue(closeouts.upcoming)}</details>` : ''}
      ${kickoffs.waiting.length ? `<details class="panel guided-disclosure"><summary>Waiting on launch deposits · ${kickoffs.waiting.length}</summary>${queue(kickoffs.waiting)}</details>` : ''}
      ${waiting.length ? `<details class="panel guided-disclosure"><summary>Waiting on clients · ${waiting.length}</summary>${queue(waiting)}</details>` : ''}
    </div>`;
}
function inbox() {
  const list = sortedNewest(state.data.tickets.filter(t => state.inboxFilter === 'all' || (state.inboxFilter === 'active' ? isActiveTicket(t) : t.status === state.inboxFilter)));
  // An explicit record link must never silently select an unrelated ticket.
  const found = location.hash.startsWith('#inbox/') ? record('tickets', ticketRouteId()) :
    list.find(t => String(t.id) === String(state.ticketId)) || list[0];
  state.ticketId = found?.id ?? null;
  const mode = String(state.data.mailMode || '').toLowerCase();
  const live = ['live','resend','configured'].includes(mode);
  const mail = live ? '' : mode === 'sandbox'
    ? '<p class="mail-note">Sandbox email is on. You can try sending, but nothing goes to a real mailbox.</p>'
    : '<p class="mail-note">Live email is not connected. Portal tickets still work.</p>';
  const filters = `<div class="filter-bar"><label>Filter requests<select id="inbox-filter">${[['active','Active'],['all','All requests'],...ticketStatuses.map(status => [status,label(status)])].map(([x,v])=>option(x,v,state.inboxFilter)).join('')}</select></label></div>`;
  const items = list.length ? `<ul class="list">${list.map(t=>`<li><button class="row ticket-pick" data-command="selectTicket" data-id="${html(t.id)}" aria-pressed="${String(t.id) === String(state.ticketId)}"><div class="row-main"><strong>${html(t.subject)}</strong><span class="meta">${html([client(t.clientId)?.name || t.from || 'Unassigned',label(t.source)].filter(Boolean).join(' · '))}</span></div>${pill(t.status)}</button></li>`).join('')}</ul>` : empty('No requests here','Try a different filter or wait for a new message.');
  const connect = state.data.gmailConnectAvailable ? actionButton('connectGmail','Connect or check Gmail sending') : '';
  return head('Inbox','Review client requests or log an inquiry from your mailbox.',
    `<div class="actions">${actionButton('logInquiry','Log website inquiry','','')}${connect}</div>`) + mail + `<div class="inbox-grid"><section class="panel" aria-label="Ticket queue">${filters}${items}</section><section id="ticket-detail" class="panel ticket-content" aria-label="Selected ticket">${ticketDetail(found)}</section></div>`;
}
// This is an owner record of an approval received elsewhere, not an approval
// request. It is never included in the client preview or conversation.
function extraWorkCard(ticket) {
  if (ticket.source !== 'portal' || !ticket.clientId) return '';
  const quote = state.data.extraWork.find(q=>q.ticketId===ticket.id);
  const active = client(ticket.clientId)?.status === 'active';
  if (!quote && (!active || !isActiveTicket(ticket))) return '';
  const invoice = quote && state.data.documents.find(d=>d.extraWorkId===quote.id && !d.replacementId);
  const controls = invoice
    ? `<a class="button secondary small" href="/document/${encodeURIComponent(invoice.id)}">View ${html(invoice.number)} (${html(label(invoice.status))})</a>`
    : !active ? ''
    : !quote ? actionButton('quoteExtraWork','Add an extra-work quote',ticket.id)
    : quote.approvedOn ? actionButton('draftExtraInvoice','Prepare invoice draft',ticket.id)
    : (isActiveTicket(ticket) ? actionButton('quoteExtraWork','Revise quote',ticket.id) : '')+
      actionButton('recordExtraApproval','Record written fee approval',ticket.id);
  return `<div class="linked-work">
    <h3>Extra work <span class="meta">· Owner only</span></h3>
    ${quote ? `<p><strong>${money(quote.feeCents)}</strong> · ${html(quote.description)}</p>
      ${quote.approvedOn ? `<p class="meta">Written fee approval recorded ${html(fmtDate(quote.approvedOn))} · ${html(quote.reference)}</p>`
          : '<p class="meta">Waiting for written fee approval. A design preview approval does not approve this fee.</p>'}`
      : '<p class="meta">Record the price and scope here for work outside the client’s plan. Nothing is sent to the client.</p>'}
    <div class="actions">${controls}</div>
  </div>`;
}
function inquiryHandoff(t) {
  if (!t.manualInquiry) return '';
  const assigned=client(t.clientId);
  const existing=state.data.clients.find(c=>c.email===t.from);
  const content=assigned
    ? `<p class="meta">This inquiry and its notes stay private.</p><a href="${clientHref(assigned.id)}">Open ${html(assigned.name)}’s client workspace</a>`
    : existing
      ? `<p class="meta">This address already belongs to ${html(existing.name)}. Use “Organize under a client” in Request details and actions to link it without creating a duplicate.</p>`
      : `<p class="meta">Once they become a client, start a record using this sender’s email. It won’t create a login or send anything.</p>${actionButton('clientFromInquiry','Add client from inquiry',t.id)}`;
  return `<div class="linked-work"><h3>Client record</h3>${content}</div>`;
}
function ticketDetail(t) {
  if (!t) return location.hash.startsWith('#inbox/')
    ? empty('Request unavailable','Select a request from the queue or return to Clients.')
    : empty('No ticket selected','Select a request to read the conversation.');
  const emailTicket = t.source === 'email';
  const relatedReport = !emailTicket && careSummaryFor(t);
  const thread = state.data.messages.filter(m=>String(m.ticketId)===String(t.id)).sort((x,y)=>String(x.createdAt||'').localeCompare(String(y.createdAt||'')));
  const linked = t.clientId && state.data.tasks.find(task=>task.sourceTicketId===t.id && task.clientId===t.clientId);
  const decision = reviewResult(t);
  const next = requestNextStep(t,linked);
  const statusOptions = t.manualInquiry ? ['open','inProgress','waiting','closed'] : emailTicket ? ticketStatuses : ticketStatuses.filter(status =>
    !['review','published'].includes(status) || status === t.status);
  const created = t.createdAt ? fmtDate(t.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
  return clientActivityBack(t)+`<div class="panel-heading"><h2 id="selected-ticket-heading" tabindex="-1">${html(t.subject)}</h2>${pill(t.status)}</div><p class="meta">${html([t.manualInquiry ? 'Manually logged · Owner only' : label(t.source), t.from || client(t.clientId)?.name,created].filter(Boolean).join(' · '))}</p>
  <div class="request-guide">
    <div><strong>${html(next.label)}</strong>${next.text ? `<p class="meta">${html(next.text)}</p>` : ''}</div>
    ${next.command ? actionButton(next.command,next.action || next.label,t.id,'') : next.href ?
      (next.href === '#request-reply' ? actionButton('focusReply',next.action,t.id,'') : `<a class="button" href="${html(next.href)}">${html(next.action)}</a>`) : ''}
  </div>
  ${relatedReport ? `<div class="linked-work"><span class="eyebrow">Related care summary</span><h3>${html(fmtDate(relatedReport.month+'-01',{month:'long',year:'numeric'}))}</h3><a href="${html(careSummaryHref(relatedReport))}">Open the published summary</a><p class="meta">This is a support question, not an approval or change to the care plan.</p></div>` : ''}
  ${inquiryHandoff(t)}
  <details class="request-tools"${state.data.extraWork.some(q=>q.ticketId===t.id) ? ' open' : ''}><summary>Request details and actions</summary>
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
  ${extraWorkCard(t)}
  <div class="linked-work">
    <span class="eyebrow">Private website work</span>
    ${linked ? `<div class="actions"><strong>${html(linked.title)}</strong>${pill(linked.status)} <a href="${clientHref(t.clientId)}">Open checklist</a></div>`
      : t.clientId ? actionButton('taskFromTicket','Create checklist task',t.id)
      : '<p class="meta">Assign a client to create a private checklist task.</p>'}
  </div>
  </details>
  <div class="conversation"><article class="message"><h3>Original request</h3>${paragraph(t.body)}</article>${thread.map(m=>`<article class="message ${m.internal ? 'internal' : ''}"><h3>${html(m.deliveryKey ? 'Email reply' : m.internal ? 'Internal note' : m.preview ? 'Preview version '+m.preview.version : m.reviewDecision ? (m.reviewDecision==='approved'?'Approved version ':'Changes requested for version ')+m.reviewVersion+' by '+m.author : label(m.author))}</h3><span class="meta">${html(fmtDate(m.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))}</span>${paragraph(m.body)}</article>`).join('')}</div>
  <form id="reply-form" class="compose" data-id="${html(t.id)}">
    <label>${t.manualInquiry ? 'Private note' : 'Message'}<textarea name="body" required maxlength="6000" placeholder="${t.manualInquiry ? 'Record a decision or the result of a reply' : 'Write a reply or leave an internal note'}"></textarea></label>
    <div class="actions">${t.manualInquiry
       ? '<button class="button secondary" type="submit" name="intent" value="internal">Add private note</button>' : emailTicket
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
// Client record status manages work; portal access tracks password setup separately.
function accessInfo(c) {
  const access=c.portalAccess || {};
  const stale=(access.signIn==='pending' || access.signIn==='ready') && access.expiresAt && Date.parse(access.expiresAt)<=Date.now();
  const state=c.status==='paused' ? 'paused' : stale && access.signIn==='pending' ? 'expired' : access.signIn || 'notSetup';
  const expires=stale ? null : access.expiresAt;
  return {
    paused:{state,label:'Sign-in paused',detail:'Clients can’t sign in while the client record is paused. Resume the record to restore access or create a link.'},
    ready:{state,label:'Can sign in',detail:expires ? 'Their sign-in still works. A password reset link is also open until '+fmtDate(expires,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Denver'})+' Mountain Time.' : 'Password setup is complete. Only create a reset link if the client needs one.',action:expires?'Replace password reset link':'Create password reset link'},
    pending:{state,label:'Waiting for password setup',detail:'Link expires '+fmtDate(expires,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/Denver'})+' Mountain Time. The portal does not email it for you.',action:'Replace sign-in link'},
    expired:{state,label:'Sign-in link expired',detail:'The client hasn’t finished setup. Create a new link if they still need access.',action:'Create new sign-in link'},
    notSetup:{state,label:'No sign-in set up',detail:'This client record is private. Create a link when you’re ready to let them set a password.',action:'Create sign-in link'},
  }[state];
}
function clientTable(list) {
  if (!list.length) return empty('No matching clients',state.data.clients.length ? 'Try a different search.' : 'Add your first client to track their website and give them portal access.');
  return table(['Client','Website','Care plan','Client status','Portal access','Actions'],list.map(c=>[
    `<a class="client-name" href="${clientHref(c.id)}">${html(c.name)}</a><span class="meta">${html(c.email)}</span>`,
    html(c.website || 'Not set'),html(c.plan || 'Not set'),pill(c.status),html(accessInfo(c).label),
    `<div class="tools"><a class="button secondary small" href="${clientHref(c.id)}">Open checklist</a></div>`]));
}
// The server sends the exact month-specific definitions used to add tasks.
function templateOptions(allowNone = true) {
  return option('',allowNone?'No starter checklist':'Choose a checklist','') +
    getArray(state.data.checklistOptions).map(choice=>option(choice.key,choice.label,'')).join('');
}
function templatePreview(choiceKey,clientId) {
  const choice=getArray(state.data.checklistOptions).find(item=>item.key===choiceKey);
  const present=new Map(state.data.tasks.filter(task=>task.clientId===clientId && task.templateKey)
    .map(task=>[task.templateKey,task]));
  const items=choice ? choice.items.map(item=>({item,existing:present.get(item.templateKey)})) : [];
  const missing=items.filter(row=>!row.existing).map(row=>row.item.templateKey);
  return {choice,items,missing};
}
function templatePreviewMarkup() {
  return '<div class="template-preview" id="template-preview" hidden><p data-template-count role="status" aria-atomic="true"></p><ul class="list" data-template-items></ul></div>';
}
function refreshTemplatePreview(form) {
  if (!form?.elements.template) return;
  const panel=$('#template-preview',form);
  if (!panel) return;
  const preview=templatePreview(form.elements.template.value,form.dataset.id);
  panel.hidden=!preview.choice;
  $('[data-template-count]',panel).textContent=preview.choice ?
    preview.missing.length+' new task'+(preview.missing.length===1?'':'s')+' · '+(preview.items.length-preview.missing.length)+' already on this checklist'+
    (preview.choice.month?' · '+fmtDate(preview.choice.month+'-01',{month:'long',year:'numeric'}):'') : '';
  $('[data-template-items]',panel).innerHTML=preview.items.map(({item,existing})=>
    row(existing?.title || item.title,existing ? 'Already added · '+label(existing.status) : 'New private task',existing ? pill(existing.status) : '')).join('');
  // Keep the reviewed keys tied to this specific form, not another client.
  form.dataset.templateKeys=JSON.stringify(preview.missing);
  if (form.dataset.formAction==='applyChecklist') {
    const submit=$('button[type="submit"]',form);
    if(submit) submit.disabled=!preview.choice || !preview.missing.length;
  }
}

// The signed file stays outside the portal. Reuse the linked invoice lookup
// for the detailed history and the next-step guidance above it.
function currentDeposit(c,a) {
  return state.data.documents.find(d=>d.kind==='invoice' && d.clientId===c.id && d.agreementId===a.id && !d.replacementId);
}
function kickoffNext(c,agreements,tasks,today=localStudioDate()) {
  const hold = (step,title,text) => ({step,title,text});
  if (c.status==='paused') return hold('paused','Client is paused','Review the client record before moving the project forward.');
  if (!agreements.length) return {...hold('agreement','Record the signed agreement','Use the signed version from outside Flourish. A draft or verbal agreement does not count.'),control:actionButton('recordAgreement','Record signed agreement',c.id)};
  // Amounts and signed dates do not tell us which agreement governs this
  // work. Do not silently treat a newer care agreement as replacing a build.
  if (agreements.length>1) return hold('ambiguous','Check which agreement applies','Review the signed versions and linked deposits below before starting work.');
  const a=agreements[0];
  const doc=currentDeposit(c,a);
  const billing = (step,title,text) => ({step,title,text,documentId:doc.id,control:`<a class="button secondary small" href="#billing/${encodeURIComponent(doc.id)}">Review invoice</a>`});
  if (a.depositCents) {
    if (!doc) return {...hold('prepare','Prepare the agreed deposit draft','Nothing has been invoiced yet.'),control:actionButton('draftAgreementDeposit','Prepare deposit draft',a.id)};
    if (doc.deliveryHold || doc.voidRequest || doc.refundedCents || doc.totalCents!==a.depositCents || doc.status==='void')
      return billing('review','Review the deposit before kickoff','The invoice may be paused, canceled, refunded, or different from the agreed amount. Confirm what applies before starting.');
    if (doc.status==='draft') return billing('draft','Review the unsent deposit draft','The deposit is still a draft. Review and issue it when ready.');
    if (doc.status==='sent') {
      if (doc.due && doc.due<today) return billing('overdue','Review overdue deposit','The agreed deposit is past its due date and payment is not recorded. Review the invoice before moving forward.');
      return billing('wait','Wait for the deposit','The invoice has been issued, but payment is not recorded.');
    }
    if (doc.status!=='paid') return billing('check','Check the deposit status','Confirm that the agreed payment is recorded before starting.');
  }
  const reason=a.depositCents?'The agreed deposit is recorded as paid.':'The signed agreement does not require a deposit.';
  return {step:'ready',title:'Review the website checklist',text:reason+' '+(tasks.length?'Confirm the first task and who is responsible.':'Add a starter checklist or your first task.'),
    control:actionButton('focusChecklist','Open website checklist',c.id)};
}
// A launch template is explicit evidence of a launch project. Do not infer
// that an established care client needs a new agreement from its name or plan.
function kickoffQueue(today) {
  const urgent=[],waiting=[],groupedTasks=new Set(),overdueDeposits=new Set();
  for (const c of state.data.clients) {
    if (c.status!=='active' || careCloseout(c.id)) continue;
    const tasks=state.data.tasks.filter(t=>t.clientId===c.id);
    const launch=tasks.filter(t=>t.checklist==='launch' && t.status!=='done');
    if (!launch.length) continue;
    const agreements=sortedNewest(state.data.agreements.filter(a=>a.clientId===c.id));
    const next=kickoffNext(c,agreements,tasks,today);
    if (next.step==='ready') continue;
    // Delivery uncertainty is already the first-priority Billing row.
    const doc=next.documentId ? record('documents',next.documentId) : null;
    if (doc?.deliveryHold) continue;
    // Leave due or in-progress work visible; group only later launch tasks
    // behind the relevant prerequisite. This is guidance, not a task lock.
    for (const task of launch) {
      if (task.status==='todo' && (!task.due || task.due>today)) groupedTasks.add(task.id);
    }
    if (doc?.status==='sent' && doc.due && doc.due<today) overdueDeposits.add(doc.id);
    const item={title:c.name+' · Website launch',detail:launch.length+' launch '+(launch.length===1?'task remains':'tasks remain'),
      action:next.title,href:kickoffHref(c.id)};
    (next.step==='wait' ? waiting : urgent).push(item);
  }
  return {urgent,waiting,groupedTasks,overdueDeposits};
}
function agreementSection(c,tasks) {
  const agreements = sortedNewest(state.data.agreements.filter(a=>a.clientId===c.id));
  const next=kickoffNext(c,agreements,tasks);
  const items = agreements.map(a => {
    const doc=currentDeposit(c,a);
    const status = !a.depositCents ? 'No deposit required' :
      !doc ? 'Deposit draft not created' :
      doc.status==='paid' && doc.refundedCents ? (doc.refundedCents>=doc.totalCents ? 'Deposit refunded' : 'Deposit partially refunded') :
      ({draft:'Draft, not sent',sent:'Awaiting payment',paid:'Deposit paid',void:'Deposit invoice canceled'})[doc.status] || label(doc.status);
    const control = doc ? `<a class="button secondary small" href="#billing/${encodeURIComponent(doc.id)}">Open ${html(doc.number)}</a>` :
      a.depositCents && c.status==='active' && !(agreements.length===1 && next.control) ? actionButton('draftAgreementDeposit','Prepare deposit draft',a.id) : '';
    return `<li class="row"><div class="row-main"><strong>${html(a.version)}</strong>
      <span class="meta">Signed ${html(fmtDate(a.signedOn))}${a.depositCents ? ' · Deposit '+money(a.depositCents) : ''}</span>
      <span class="meta">${html(status)}</span>
      <span class="meta">Private reference: ${html(a.reference)}</span></div>${control}</li>`;
  });
  const guide=`<div class="request-guide" role="group" aria-label="Kickoff next step">
    <div><span class="eyebrow">Kickoff next step</span><h3 id="kickoff-heading" tabindex="-1">${html(next.title)}</h3><p class="meta">${html(next.text)}</p></div>${next.control||''}</div>`;
  return section('Agreements & deposits',guide+(items.length ? '<ul class="list">'+items.join('')+'</ul>' :
    '<p>Agreements, deposits, and website work are tracked separately. Nothing starts automatically.</p>'),
    c.status==='active' && next.step!=='agreement' ? actionButton('recordAgreement','Record signed agreement',c.id) : '');
}
const renewalMethod = {
  providerScheduled:'Billing provider confirmed end of renewal',
  manualDisabled:'Manual renewal stopped',
  noRecurringBilling:'No recurring billing to stop',
};
const careCloseout = id => state.data.careCloseouts.find(x=>x.clientId===id);
// A closeout guide reflects the notice, the independently verified renewal,
// and the linked private handoff. It never changes billing or access.
function closeoutNext(c,x,task,pending,today=localStudioDate()) {
  const withinPeriod=x.paidThrough>=today;
  const access=actionButton('focusPortalAccess','Review portal access',c.id);
  const next=(step,title,text,control='')=>({step,title,text,control});
  if (withinPeriod && c.status==='paused')
    return next('access','Review access during paid care','The client record is paused even though the paid service period has not ended. Check the agreed access before resuming or changing anything.',access);
  if (!x.renewal)
    return next('renewal','Verify that renewal will stop','Check your billing records separately, then record what you verified.',
      actionButton('confirmCareRenewal','Record renewal check',c.id));
  if (!task)
    return next('prepare','Prepare the website handoff','Add a private task to prepare the website export and confirm the access the client should retain.',
      actionButton('createCareHandoff','Add handoff to checklist',c.id));
  if (task.status!=='done')
    return next('task','Complete the handoff task','Open the exact task to finish preparation. Confirm the actual transfer with the client separately.',
      actionButton('focusChecklistTask','Find handoff task',task.id));
  if (withinPeriod)
    return next('wait','Continue care through '+fmtDate(x.paidThrough),'Handoff preparation is marked complete, but the paid service period has not ended. Keep agreed services and access in place.');
  if (pending.length)
    return next('billing','Review remaining billing documents','The paid service period has ended. Review outstanding invoices, private drafts or unresolved sends before deciding on portal access. The client may still need their records.',
      `<a class="button secondary small" href="#billing/${encodeURIComponent(pending[0].id)}">Review ${html(pending[0].number)}</a>`);
  if (c.status==='paused')
    return next('access','Portal access is paused','The paid service period has ended and handoff preparation is marked complete. Confirm the client received their website and billing records. Review access if they still need their records.',access);
  return next('access','Review final portal access','The paid service period has ended and handoff preparation is marked complete. Confirm the client received their website and billing records before deciding whether to pause sign-in. Nothing changes automatically.',access);
}
// Reuse the exact same client-scoped lookup on Today and the detail page.
function closeoutContext(c,x,today=localStudioDate()) {
  const task = state.data.tasks.find(t=>t.clientId===c.id && t.sourceCareCloseoutId===x.id);
  const pending = sortedNewest(state.data.documents.filter(d=>d.clientId===c.id &&
    (d.deliveryHold || d.voidRequest || d.status==='draft' || (d.kind==='invoice' && d.status==='sent'))));
  return {task,pending,next:closeoutNext(c,x,task,pending,today)};
}
function careCloseoutQueue(today) {
  const urgent=[],upcoming=[],handoffs=new Set();
  const ordered=[...state.data.careCloseouts].sort((a,b)=>a.paidThrough.localeCompare(b.paidThrough));
  for (const x of ordered) {
    const c=client(x.clientId);
    if (!c) continue;
    const {task,pending,next}=closeoutContext(c,x,today);
    // A completed handoff for an already paused account with no remaining
    // billing isn't an urgent item forever. The historical record stays put.
    if (c.status==='paused' && x.paidThrough<today && next.step==='access' && !pending.length) continue;
    const item={title:c.name+' · Care closeout',
      detail:'Paid through '+fmtDate(x.paidThrough),action:next.title,href:closeoutHref(c.id)};
    if (next.step==='task' && task) handoffs.add(task.id);
    const later=next.step==='wait' ||
      (next.step==='task' && task?.due>today && x.paidThrough>=today);
    (later ? upcoming : urgent).push(item);
  }
  return {urgent,upcoming,handoffs};
}
function careCloseoutSection(c) {
  const x = careCloseout(c.id);
  if (!x && (!c.plan || c.status!=='active')) return '';
  if (!x) return section('Care plan closeout',
    '<p>When a client gives notice, record the date their paid service ends. Nothing is canceled automatically.</p>',
    actionButton('recordCareNotice','Record cancellation notice',c.id));
  const {task,pending,next}=closeoutContext(c,x);
  const withinPeriod = x.paidThrough >= localStudioDate();
  const paidPeriod = withinPeriod
    ? 'The final paid day is included in the service period.'
    : 'The paid-through date has passed. Billing and access have not been changed by this record.';
  return section('Care plan closeout',`
    <div class="request-guide" role="group" aria-label="Care closeout next step">
      <div><span class="eyebrow">Closeout next step</span><h3 id="care-closeout-heading" tabindex="-1">${html(next.title)}</h3><p class="meta">${html(next.text)}</p></div>${next.control}</div>
    <dl class="client-details">
      <div><dt>Notice received</dt><dd>${html(fmtDate(x.noticeOn))}</dd></div>
      <div><dt>Service paid through</dt><dd>${html(fmtDate(x.paidThrough))}</dd></div>
      <div><dt>Renewal</dt><dd>${x.renewal ? html(renewalMethod[x.renewal.method]) : 'Not verified'}</dd></div>
      <div><dt>Handoff</dt><dd>${task ? html(label(task.status)) : 'Not on checklist'}</dd></div>
    </dl>
    ${x.renewal ? `<p class="meta">Private renewal reference: ${html(x.renewal.reference)}</p>` :
      '<p class="meta">Check billing separately. This record has not changed Stripe or any renewal schedule.</p>'}
    <p>${html(paidPeriod)}</p>
    ${!withinPeriod && pending.length ? `<h3>Billing still to review</h3><ul class="list">${pending.map(d=>
      row(d.number,d.deliveryHold ? 'Delivery needs review' : d.voidRequest ? 'Cancellation needs review' :
      d.kind==='invoice' && d.status==='sent' ? 'Awaiting payment' : 'Private '+d.kind+' draft','','#billing/'+encodeURIComponent(d.id))).join('')}</ul>` : ''}
    <div class="actions">
      ${!x.renewal && !task && c.status==='active' ? actionButton('recordCareNotice','Edit notice dates',c.id) : ''}
      ${x.renewal ? actionButton('previewCareConfirmation','Preview client confirmation',c.id)
        : next.step!=='renewal' ? actionButton('confirmCareRenewal','Record renewal check',c.id) : ''}
      ${task ? (next.step==='task' ? '' : actionButton('focusChecklistTask','Find handoff task',task.id)) :
        next.step!=='prepare' ? actionButton('createCareHandoff','Add handoff to checklist',c.id) : ''}
    </div>`);
}
// Keep the suggested action independent of the filter: a completed-only
// view must not hide unfinished work. This does not assign or approve work.
function checklistNext(c,tasks) {
  const next=tasks.filter(t=>t.status!=='done').sort((a,b)=>
    (a.due||'9999').localeCompare(b.due||'9999') ||
    Number(b.status==='doing')-Number(a.status==='doing'))[0];
  if (!next) return tasks.length ? `<div class="request-guide" role="group" aria-label="Checklist next step">
    <div><span class="eyebrow">Checklist next step</span><h3>All current tasks are complete</h3>
    <p class="meta">Add a follow-up if there’s more work. This doesn’t publish the site or notify the client.</p></div>
    ${actionButton('newTask','Add follow-up task',c.id)}</div>` : '';
  const detail = [next.status==='doing'?'In progress':'To do', next.due ? 'Due '+fmtDate(next.due) : 'No due date'].join(' · ');
  return `<div class="request-guide" role="group" aria-label="Suggested next checklist task">
    <div><span class="eyebrow">Suggested next task</span><h3>${html(next.title)}</h3><p class="meta">${html(detail)}</p></div>
    ${actionButton('focusChecklistTask','Find in checklist',next.id)}</div>`;
}
// Link only records explicitly assigned to this client. Keep open work
// prominent and completed records accessible without mixing clients or writes.
function clientActivity(c) {
  const today = localStudioDate();
  const tickets = sortedNewest(state.data.tickets.filter(t=>t.clientId===c.id && !t.manualInquiry));
  const appointments = sortedNewest(state.data.appointments.filter(a=>a.clientId===c.id));
  const documents = sortedNewest(state.data.documents.filter(d=>d.clientId===c.id));
  const groups = [
    {title:'Support requests', entries:tickets, active:isActiveTicket, item:t=>{
      const linked=state.data.tasks.find(task=>task.sourceTicketId===t.id && task.clientId===c.id);
      return row(t.subject,[label(t.source),requestNextStep(t,linked).label].join(' · '),pill(t.status),ticketHref(t.id));
    }},
    {title:'Appointments', entries:appointments, active:a=>a.status==='requested' ||
      (a.status==='confirmed' && (!a.meetingDate || a.meetingDate>=today)), item:a=>row(a.title,
      a.status==='confirmed' && a.meetingDate ? fmtDate(a.meetingDate)+' · '+(a.meetingTime ? a.meetingTime+' Mountain Time' : 'Time not set') :
        a.status==='requested' ? (a.preferred || 'Flexible timing') : label(a.status),
      pill(a.status),'#appointments/'+encodeURIComponent(a.id))},
    {title:'Invoices and receipts', entries:documents, active:d=>d.deliveryHold || d.voidRequest ||
      d.status==='draft' || (d.kind==='invoice' && d.status==='sent'), item:d=>row(
      (d.kind==='receipt'?'Receipt ':'Invoice ')+(d.number || 'draft'),
      [money(d.totalCents),d.deliveryHold?'Check email delivery':d.voidRequest?'Cancellation awaiting confirmation':
        d.status==='draft'?'Private draft':d.kind==='invoice' && d.status==='sent' && d.due ?
        (d.due<today?'Overdue · ':'Due ')+fmtDate(d.due):label(d.status)].join(' · '),
      pill(d.status),'#billing/'+encodeURIComponent(d.id))}
  ];
  const list = entries=>'<ul class="list">'+entries.join('')+'</ul>';
  return `<section class="panel client-activity" aria-labelledby="client-activity-heading">
    <div class="panel-heading"><h2 id="client-activity-heading" tabindex="-1">Client activity</h2><span class="meta">Owner only</span></div>
    <p class="meta">Open the exact request, appointment or billing record without losing track of this client.</p>
    ${groups.map(group=>{
      const active=group.entries.filter(group.active), history=group.entries.filter(item=>!group.active(item));
      return `<div class="activity-group"><h3>${html(group.title)} <span class="meta">· ${active.length} current</span></h3>
        ${active.length ? list(active.map(group.item)) : '<p class="meta">Nothing current.</p>'}
        ${history.length ? `<details class="activity-history"><summary>Past ${html(group.title.toLowerCase())} · ${history.length}</summary>${list(history.map(group.item))}</details>` : ''}
      </div>`;
    }).join('')}
  </section>`;
}
function clientDetail(c) {
  const access=accessInfo(c);
  const inquiries=sortedNewest(state.data.tickets.filter(t=>t.manualInquiry && t.clientId===c.id));
  const tasks = state.data.tasks.filter(t=>String(t.clientId)===String(c.id));
  const reports = state.data.careReports.filter(report=>report.clientId===c.id).sort((a,b)=>b.month.localeCompare(a.month));
  const done = tasks.filter(t=>t.status==='done').length;
  const count = tasks.length;
  const visible = tasks.filter(t=>state.checklistFilter==='all' || (state.checklistFilter==='done' ? t.status==='done' : t.status!=='done'))
    .sort((x,y)=>Number(x.status==='done')-Number(y.status==='done') || (x.due||'9999').localeCompare(y.due||'9999'));
  const readout = `<section class="panel client-overview" aria-label="Client details"><div><span class="eyebrow">Account</span><h2>Client details</h2>
    <dl class="client-details"><div><dt>Email</dt><dd>${html(c.email)}</dd></div><div><dt>Care plan</dt><dd>${html(c.plan||'Not set')}</dd></div><div><dt>Website</dt><dd>${html(c.website||'Not set')}</dd></div><div><dt>Status</dt><dd>${pill(c.status)}</dd></div></dl>
    <div class="actions">${actionButton('editClient','Edit client',c.id)}</div></div>
    <div class="checklist-meter"><span class="eyebrow">Checklist progress</span><strong>${done} of ${count} complete</strong>
    <progress aria-label="Checklist progress" value="${done}" max="${count||1}"></progress><p class="meta">${count ? (count-done)+' task'+(count-done===1?'':'s')+' left' : 'Add a task or start from a template.'}</p></div></section>`;
  const rows = visible.length ? `<ul class="list">${visible.map(t=>`<li class="checklist-row" data-state="${html(t.status)}">
     <label class="task-check"><input type="checkbox" data-task-toggle="${html(t.id)}" ${t.status==='done'?'checked':''}><span><strong>${html(t.title)}</strong><span class="meta">${t.due ? 'Due '+html(fmtDate(t.due)) : 'No due date'}${t.status==='doing' ? ' · In progress' : ''}</span></span></label>
     <div class="actions">${linkedTicketLink(t)}${actionButton('editTask','Edit',t.id)}${actionButton('deleteTask','Remove',t.id)}</div>
    </li>`).join('')}</ul>` : empty(count ? 'No tasks match this filter' : 'No checklist tasks',count ? 'Choose a different filter to see the rest of this checklist.' : 'Add a task or apply a starter checklist for this client.');
  return `<a class="back-link" href="#clients">← All clients</a>`+head(c.name,'Track this website’s tasks and manage client access without leaving this page.',actionButton('newTask','Add task',c.id,''),'Client workspace')+
    readout+`<section class="panel" aria-labelledby="portal-access-heading"><div class="panel-heading"><h2 id="portal-access-heading" tabindex="-1">Portal access</h2>
      ${access.action ? actionButton('inviteClient',access.action,c.id) : ''}</div><strong>${html(access.label)}</strong><p>${html(access.detail)}</p></section>`+
    (inquiries.length ? section('Private inquiries',`<ul class="list">${inquiries.map(t=>row(t.subject,'Owner only','',ticketHref(t.id))).join('')}</ul>`) : '')+
    clientActivity(c)+agreementSection(c,tasks)+careCloseoutSection(c)+`<section class="panel client-checklist" aria-labelledby="checklist-heading"><div class="panel-heading"><h2 id="checklist-heading" tabindex="-1">Website checklist</h2>${actionButton('applyTemplate','Add starter checklist',c.id)}</div>
    ${checklistNext(c,tasks)}<div class="filter-bar"><label>Show tasks<select id="checklist-filter">${[['all','All tasks'],['remaining','Still to do'],['done','Completed']].map(([key,name])=>option(key,name,state.checklistFilter)).join('')}</select></label></div>${rows}</section>`+
    section('Published care summaries',reports.length ? `<ul class="list">${reports.map(report=>
      `<li class="row"><div class="row-main"><h3 tabindex="-1" data-care-heading="${html(report.id)}">${html(fmtDate(report.month+'-01',{month:'long',year:'numeric'}))}</h3>
      ${paragraph(report.summary)}${report.nextSteps ? '<p class="meta">Next steps or client input</p>'+paragraph(report.nextSteps) : ''}
      ${careReportQuestions(report).length ? `<p class="meta">Related questions</p><ul class="list">${careReportQuestions(report).map(t=>row(String(t.body || t.subject).replace(/\s+/g,' ').slice(0,120),label(t.status)+' · '+fmtDate(t.createdAt),'',ticketHref(t.id))).join('')}</ul>` : ''}</div>
      ${actionButton('editCareReport','Edit summary',report.id)}</li>`).join('')}</ul>` :
      empty('No reports yet','Prepare a summary from completed tasks or write your own. Nothing is shared until you publish.'),actionButton('newCareReport','Prepare summary',c.id));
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
// A paid invoice can take the owner straight to its own receipt, even when
// the billing list is filtered. A draft is not visible or emailed to clients.
function invoiceReceipt(invoice) {
  if (invoice?.kind !== 'invoice' || invoice.status !== 'paid') return;
  return state.data.documents.find(doc => doc.kind === 'receipt' &&
    doc.clientId === invoice.clientId && doc.invoiceId === invoice.id);
}
function receiptLink(invoice) {
  const receipt = invoiceReceipt(invoice);
  if (!receipt) return '';
  return `<a class="button secondary small" data-invoice-receipt="${html(invoice.id)}" href="#billing/${encodeURIComponent(receipt.id)}">${receipt.status === 'draft' ? 'Review receipt draft' : 'Open receipt'}</a>`;
}
// Pair a receipt with the exact same client's recorded invoice; never guess
// from invoice numbers, which can be absent on older records.
function sourceInvoiceLink(receipt) {
  if (receipt.kind !== 'receipt' || !receipt.invoiceId || !receipt.clientId) return '';
  const invoice = state.data.documents.find(doc => doc.id === receipt.invoiceId &&
    doc.kind === 'invoice' && doc.clientId === receipt.clientId && doc.status === 'paid');
  return invoice ? `<a class="button secondary small" href="#billing/${encodeURIComponent(invoice.id)}">Original invoice ${html(invoice.number || '')}</a>` : '';
}
// A timeout is not proof of failure. Reconcile against the original billing
// recipient before exposing a retry, and never search the mailbox from here.
function deliveryGuide(d) {
  if (!d?.deliveryHold) return '';
  const kind = d.kind==='receipt' ? 'receipt' : 'invoice';
  const recipient = d.clientSnapshot?.email;
  return `<section class="panel" aria-labelledby="delivery-heading">
    <div class="request-guide"><div><span class="eyebrow">Email delivery</span>
    <h2 id="delivery-heading" tabindex="-1">Check Gmail Sent before retrying</h2>
    <p>Flourish can’t confirm whether this ${kind} was sent. Open the studio’s Sent folder and search for <strong>${html(d.number || 'the document number')}</strong>${recipient ? `. Check that the message went to <strong>${html(recipient)}</strong>` : ' and check the recipient'}.</p>
    ${d.deliveryAttemptAt ? '<p class="meta">If the send just started, wait at least one minute before confirming.</p>' : ''}
    <p class="meta">If you find it, mark it sent without sending another copy. If you confirm it wasn’t sent, unlock a separate retry. If you’re not sure, leave it paused.</p>
    </div><div class="actions">${actionButton('resolveSent','Mark as sent',d.id)}${actionButton('resolveNotSent','Unlock retry',d.id)}</div></div></section>`;
}
function billing() {
  const selected = selectedRecordId('billing');
  const documents = sortedNewest(state.data.documents).filter(d=>
    selected ? d.id === selected : !state.documentsFilter || d.kind === state.documentsFilter);
  const entries = documents.map(d=>[
    `<strong>${html(d.number || 'Draft')}</strong><span class="meta">${html(label(d.kind))}</span>`,
    html(cname(d.clientId)),html(d.paidOn ? fmtDate(d.paidOn) : d.due ? fmtDate(d.due) : (d.issuedAt ? fmtDate(d.issuedAt) : 'Not set')),money(d.totalCents),
    pill(d.status)+(d.stripeInvoiceId ? '<span class="meta">Stripe invoice</span>' : '')+
    (d.agreementId ? '<span class="meta">Signed agreement deposit</span>' : '')+
    (d.deliveryHold ? '<span class="meta">Check Gmail Sent</span>' : '')+
    (d.voidRequest ? '<span class="meta">Cancellation awaiting Stripe confirmation</span>' : '')+
    (d.replacesInvoiceNumber ? '<span class="meta">Replaces '+html(d.replacesInvoiceNumber)+'</span>' : '')+
    (d.refundedCents ? '<span class="meta">External refunds recorded: '+money(d.refundedCents)+'</span>' : ''),

    `<div class="tools"><a class="button secondary small" href="/document/${encodeURIComponent(d.id)}" target="_blank" rel="noopener">View / print</a>
    ${d.deliveryHold
      ? (selected ? '' : `<a class="button secondary small" href="#billing/${encodeURIComponent(d.id)}">Review email delivery</a>`)
      : d.voidRequest ? '' : `${d.status==='draft' ? (d.kind==='receipt' ? actionButton('editReceipt','Edit receipt draft',d.id)+actionButton('publishReceipt','Publish without email',d.id) : (d.stripeStartedAt ? '' : actionButton('editInvoice','Edit draft',d.id)+actionButton('publishInvoice','Publish without email',d.id))) : ''}
      ${d.status!=='void' && !d.mailId ? actionButton('sendDoc',d.kind==='receipt'?'Email receipt':'Email invoice',d.id) : ''}`}
    ${d.kind==='invoice' && d.status==='sent' && !d.deliveryHold && !d.voidRequest && !d.stripeStartedAt ? actionButton('payment','Record payment',d.id) : ''}
    ${state.data.stripeInvoicing && d.kind==='invoice' && d.stripeInvoiceId && !['paid','void'].includes(d.status) ? actionButton('syncInvoice','Check payment',d.id) : ''}
    ${receiptLink(d)}${sourceInvoiceLink(d)}${invoiceActions(d)}</div>`,
  ]);
  const filters = selected ? '<p class="filter-bar"><a href="#billing">See all billing documents</a></p>' : `<div class="filter-bar"><label>Document type<select id="document-filter">${option('','All documents',state.documentsFilter)}${options(['invoice','receipt'],state.documentsFilter)}</select></label></div>`;
  return head('Billing',state.data.stripeInvoicing ? 'Use Check payment on each open Stripe invoice to confirm payment and prepare a receipt.' : 'Manage invoices, record payments and refunds, and send receipts.',actionButton('newInvoice','Draft invoice','','')+(state.data.stripeVerificationAvailable ? actionButton('checkStripe','Check live Stripe','','') : ''))+
    clientActivityBack(selected && documents[0])+deliveryGuide(selected && documents[0])+
    `<section class="panel" aria-label="Billing documents">${filters}${entries.length?table(['Document','Client','Date','Total','Status','Actions'],entries):empty('No documents here','Draft an invoice to get started. A receipt is created after you record payment.')}</section>`;
}
function appointments() {
  const selected = selectedRecordId('appointments');
  const list = state.data.appointments.filter(item=>!selected || item.id===selected).sort((x,y)=> Number(y.status==='requested')-Number(x.status==='requested') || String(x.preferred||'').localeCompare(String(y.preferred||'')));
  return head('Appointments','Review preferred times and confirm meeting requests.')+
    clientActivityBack(selected && list[0])+(selected ? '<p class="filter-bar"><a href="#appointments">See all appointments</a></p>' : '')+
    (list.length ? `<div class="section-stack">${list.map(a=>`<article class="panel"><div class="panel-heading"><h2>${html(a.title)}</h2>${pill(a.status)}</div>
    <p class="meta">${html(cname(a.clientId))} · Requested: ${html(a.preferred || 'Flexible timing')}</p>
    ${a.notes ? paragraph(a.notes) : ''}
    ${a.status==='confirmed' ? (a.meetingDate
      ? `<p><strong>Confirmed:</strong> ${html(fmtDate(a.meetingDate))} · ${html(a.meetingTime)} Mountain Time</p>${paragraph(a.meetingDetails)}`
      : '<p class="meta">No exact time is posted for this earlier confirmation.</p>') : ''}
    <div class="actions">${a.status==='requested'?actionButton('confirmAppointment','Set time and confirm',a.id)+actionButton('declineAppointment','Decline request',a.id):''}
    ${a.status==='confirmed'?(!a.meetingDate?actionButton('confirmAppointment','Add confirmed time',a.id):actionButton('rescheduleAppointment','Change confirmed time',a.id))+actionButton('cancelAppointment','Cancel meeting',a.id):''}</div></article>`).join('')}</div>` : section('Client requests',empty('Nothing to schedule','New appointment requests will appear here.')));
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
function clientForm(c, source) {
  const fromInquiry=Boolean(source);
  showDialog(c ? 'Edit client' : fromInquiry ? 'Add client from inquiry' : 'Add client',formMarkup('saveClient',`
    ${fromInquiry ? `<input type="hidden" name="sourceInquiryId" value="${html(source.id)}">
      <p class="meta">Review the email and enter the business name. The original inquiry stays private and linked to the new record. No portal access is granted and no email is sent.</p>` : ''}
    <div class="field-grid">
    ${field('name','Business name',c?.name,'required maxlength="120" autofocus')}
    ${field('email','Portal and billing email',c?.email || source?.from,'required maxlength="240" autocomplete="email"','email')}
    ${field('website','Website URL',c?.website,'maxlength="300" placeholder="https://…"','url')}
    ${field('plan','Care plan or notes',c?.plan,'maxlength="120" placeholder="e.g., Ongoing care"')}
    <label>Status<select name="status">${options(['active','paused'],c?.status||'active')}</select></label></div>
    ${c ? '<p class="meta">Pausing access signs the client out and disables their open link. Changing the email requires a new sign-in link.</p>' : `<div class="onboarding-options"><label>Starter checklist<select name="template" aria-controls="template-preview">${templateOptions()}</select></label>${templatePreviewMarkup()}${fromInquiry ? '' : '<label class="check"><input type="checkbox" name="createInvite"> Create a private portal sign-in link</label><p class="meta">No email is sent. Copy the link to share it yourself.</p>'}</div>`}`,c?'Save client':'Create client',c?.id));
  if (!c) refreshTemplatePreview($('[data-form-action="saveClient"]',dialogBody));
}
function taskForm(t, presetClient='') {
  if (!state.data.clients.length) return setNotice('Add a client before creating a website task.',true);
  showDialog(t ? 'Edit website task' : 'Add website task', formMarkup('saveTask',`${(clientDetailId() || t?.sourceTicketId || t?.sourceCareCloseoutId)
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
function invoiceForm(draft) {
  if (!state.data.clients.length) return setNotice('Add a client before drafting an invoice.',true);
  if (draft?.extraWorkId || draft?.agreementId) {
    showDialog('Edit due date',formMarkup('draftInvoice',`
      <p>The client, scope, and fee match the written terms and can’t be changed here.</p>
      <p class="meta">${html(cname(draft.clientId))} · ${html(draft.lines[0].description)} · ${money(draft.totalCents)}</p>
      ${field('due','Due date',dateValue(draft.due),'required autofocus','date')}`,'Save due date',draft.id));
    return;
  }
  showDialog(draft ? 'Edit invoice draft' : 'Draft invoice',formMarkup('draftInvoice',`<p class="meta">Drafts stay private until you publish or email them. Check details before sending.</p>
   <div class="field-grid"><label>Client<select required name="clientId" autofocus>${clientsOptions(draft?.clientId)}</select></label>${field('due','Due date',dateValue(draft?.due),'required','date')}</div>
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
  logInquiry:'Inquiry saved privately. No email or invitation was sent.',
  saveInquiryNextStep:'Private next action updated.',
  recordCareNotice:'Cancellation notice saved. Access and billing are unchanged.',
  confirmCareRenewal:'Renewal check recorded. No billing changes were made.',
  createCareHandoff:'Added the private handoff task to the website checklist.',
  recordAgreement:'Signed agreement recorded privately.',
  draftAgreementDeposit:'Private deposit draft ready. Nothing was sent.',
  quoteExtraWork:'Private quote saved. Nothing was sent.',
  recordExtraApproval:'Written fee approval recorded. Nothing was sent.',
  draftExtraInvoice:'Private invoice draft ready. Nothing was published or sent.',
  sendReview:'Preview shared in the client portal.', publishChange:'Publication recorded.',
  publishCareReport:'Care summary published.', saveClient:'Client saved.', saveTask:'Website task saved.', ticketStatus:'Ticket status updated.',
  assignTicket:'Client account updated.', reply:'Message posted.', emailReply:'Email request sent to the mail service.',
  cancelInvoice:'Invoice canceled. No email was sent.', replaceInvoice:'Original canceled. Review and send the replacement draft when ready.', recordRefund:'External refund recorded. No funds were moved.',
  draftInvoice:'Invoice draft saved.', publishInvoice:'Invoice published to the client portal.', sendDocument:'Document emailed.',
  recordPayment:'Payment recorded and a private receipt draft created.', saveReceipt:'Receipt draft saved.', publishReceipt:'Receipt published to the client portal.', resolveDocumentDelivery:'Email attempt resolved.', deleteTask:'Task removed.', appointmentStatus:'Appointment updated.', rescheduleAppointment:'New confirmed time shown in the client portal. No email or calendar invite was sent.',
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
  showDialog('Client sign-in link',`<div class="form-stack"><p>Copy and share this link privately with the intended client. It works once and expires in 3 days. The portal hasn’t emailed it.</p>${field('inviteUrl','Private link',target.href,'readonly autofocus','url')}<div class="actions">${actionButton('copyInvite','Copy link','','')}<button type="button" class="button secondary" data-close>Done</button></div></div>`);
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
// Report suggestions are client-scoped and never automatically included in a
// published report. Older tasks without a completion date require owner judgment.
function careTaskOptions(clientId,month) {
  return getArray(state.data.tasks).filter(t=>String(t.clientId)===String(clientId) &&
    t.status==='done' && (!t.completedOn || t.completedOn.slice(0,7)===month))
    .sort((a,b)=>String(b.completedOn||'').localeCompare(String(a.completedOn||'')));
}
function refreshCareTaskOptions(form) {
  const select=$('[data-care-task-choice]',form);
  if (!select) return;
  const tasks=careTaskOptions(form.dataset.id,form.elements.month.value);
  select.innerHTML=option('','Choose completed work','')+tasks.map(t=>option(t.id,
    t.title+' · '+(t.completedOn?fmtDate(t.completedOn):'Completion date not recorded'),'')).join('');
  const existing=state.data.careReports.find(r=>r.clientId===form.dataset.id && r.month===form.elements.month.value);
  const hint=$('[data-care-report-month]',form);
  hint.textContent=existing && !form.elements.reportId.value ?
    'A published summary already exists for this month. Use Edit summary to change it; this draft cannot overwrite it.' : '';
  $('[data-care-task-hint]',form).textContent=tasks.length?
    'Choose a title to add as a starting point, then rewrite it in customer-friendly language. Confirm any undated task belongs to this month.':
    'No completed work is recorded for this month. You can still write your own summary.';
}
function careReportForm(account,report) {
  const month=report?.month || localStudioDate().slice(0,7);
  showDialog(report?'Edit published care summary':'Prepare website care summary',formMarkup('publishCareReport',
    `<p><strong>${html(account.name)}</strong> · ${report?'The existing summary stays visible until you publish the revision.':'Nothing is shared until you choose Publish summary.'}</p>
    <input type="hidden" name="reportId" value="${html(report?.id)}">
    <input type="hidden" name="reportRevision" value="${html(report?.revision)}">
    ${field('month','Reporting month',month,report?'required readonly':`required max="${localStudioDate().slice(0,7)}"`,'month')}
    <p class="meta" data-care-report-month role="status"></p>
    <details class="care-draft-source guided-disclosure"><summary>Use completed checklist work (optional)</summary>
      <p class="meta">Private checklist titles can include internal details. Select only work you want to discuss; no ticket messages, notes, links or other clients’ tasks are copied.</p>
      <label for="care-task-choice">Completed work</label><select id="care-task-choice" data-care-task-choice></select>
      <p class="meta" data-care-task-hint></p>
      ${actionButton('addCareTask','Add title to draft',account.id)}
      <p class="meta" data-care-task-status role="status"></p>
    </details>
    <label for="care-summary-text">Work completed</label><textarea id="care-summary-text" name="summary" required maxlength="6000" rows="6">${html(report?.summary)}</textarea>
    <label for="care-summary-next">Next steps or client input (optional)</label><textarea id="care-summary-next" name="nextSteps" maxlength="2500" rows="3">${html(report?.nextSteps)}</textarea>
    <p class="meta">Review the month, wording and any next steps before publishing. This is visible in the client portal, not emailed. Cancel discards this draft.</p>
    <label class="check"><input type="checkbox" name="reviewed" required> I reviewed the customer-visible text and removed private details.</label>`,
    'Publish summary',account.id));
  refreshCareTaskOptions($('[data-form-action="publishCareReport"]',dialog));
}
async function runCommand(command,id,button) {
  switch (command) {
    case 'logInquiry':
      showDialog('Log website inquiry',formMarkup('logInquiry',`
        <p>Use an inquiry you’ve received. Paste the relevant message, including the visitor’s goal and any timing. This saves a private record without sending email or setting up client access.</p>
        ${field('from','Sender email','','required maxlength="254" autofocus','email')}
        ${field('subject','Email subject','','required maxlength="160"')}
        <label>Inquiry details<textarea name="body" required maxlength="6000" rows="7"></textarea></label>
        ${field('nextStep','Next action (optional)','','maxlength="160" placeholder="e.g., Ask how bookings work today"')}`,'Save private inquiry'));
      break;
    case 'editInquiryNextStep': {
      const t = record('tickets',id);
      if (!t?.manualInquiry) break;
      showDialog('Edit private next action',formMarkup('saveInquiryNextStep',`
        <p>Record what you’ll do next. Leave it blank to clear it. This will not contact the sender.</p>
        ${field('nextStep','Next action',t.nextStep,'maxlength="160" autofocus')}`,'Save next action',id));
      break;
    }
    case 'connectGmail': {
      const result = await api('/api/email/gmail-connect',{});
      if (result.connected) { setNotice('Gmail passed the setup check. No email was sent.'); break; }
      const target = new URL(result.authorizationUrl);
      if (target.protocol !== 'https:' || !['connect.vercel.com','vercel.com'].includes(target.hostname))
        throw new Error('Unexpected Gmail authorization link.');
      location.assign(target.href);
      break;
    }
    case 'quoteExtraWork':
    case 'recordExtraApproval':
    case 'draftExtraInvoice': {
      const t = record('tickets',id);
      if (!t) break;
      const quote = state.data.extraWork.find(q=>q.ticketId===id);
      const version = `<input type="hidden" name="version" value="${html(quote?.version || '')}">`;
      if (command==='quoteExtraWork') {
        showDialog('Extra-work quote',formMarkup(command,`${version}
          <p>Save a private quote for ${html(cname(t.clientId))}. Share the scope and price separately and get the client’s written approval.</p>
          ${field('description','Extra work (appears on the invoice)',quote?.description,'required maxlength="200" autofocus')}
          ${field('fee','Fixed fee ($)',quote ? (quote.feeCents/100).toFixed(2) : '', 'required min="0.01" max="100000" step="0.01"','number')}`,'Save private quote',id));
      } else if (quote) {
        const terms = `<p><strong>${money(quote.feeCents)}</strong> · ${html(quote.description)} · ${html(cname(t.clientId))}</p>`;
        if (command==='recordExtraApproval') {
          showDialog('Record written fee approval',formMarkup(command,`${version}${terms}
            <p>Record this only after the client has agreed to this exact scope and price in writing. Approving a preview does not count.</p>
            ${field('approvedOn','Date approved',localStudioDate(),'required','date')}
            ${field('reference','Private approval reference','','required maxlength="200" autofocus placeholder="e.g. Change order 03 or email subject"')}`,'Record fee approval',id));
        } else {
          showDialog('Prepare extra-work invoice',formMarkup(command,`${version}${terms}
            <p>This saves a private draft only. Nothing is sent and no payment is taken.</p>
            ${field('due','Due date','','required autofocus','date')}`,'Create invoice draft',id));
        }
      }
      break;
    }
    case 'focusReply':
      $('#reply-form textarea')?.focus();
      break;
    case 'selectTicket': {
      state.ticketId = id;
      if (location.hash.startsWith('#inbox/') && ticketRouteId() !== id) history.replaceState(null,'','#inbox');
      const ticket = record('tickets',id);
      $('#ticket-detail').innerHTML = ticketDetail(ticket);
      for (const b of view.querySelectorAll('[data-command="selectTicket"]')) b.setAttribute('aria-pressed',String(b.dataset.id===id));
      break;
    }
    case 'newClient': clientForm(); break;
    case 'clientFromInquiry': {
      const t=record('tickets',id);
      if (t?.manualInquiry && !t.clientId && !state.data.clients.some(c=>c.email===t.from)) clientForm(null,t);
      break;
    }
    case 'editClient': clientForm(record('clients',id)); break;
    case 'inviteClient': {
      const c = client(id);
      if (!c) break;
      const access=accessInfo(c);
      if (!access.action) break;
      const reset=access.state==='ready';
      confirmAction('invite',id,access.action,`For ${c.name} (${c.email}). This replaces any earlier link. No email is sent.${reset ? ' Their current password works until they use the new link.' : ''}`,'Create link');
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
      if (account) careReportForm(account,report);
      break;
    }
    case 'addCareTask': {
      const form=button.closest('[data-form-action="publishCareReport"]');
      if (!form || form.dataset.id!==id) break;
      const choice=$('[data-care-task-choice]',form);
      const status=$('[data-care-task-status]',form);
      const task=careTaskOptions(id,form.elements.month.value).find(t=>t.id===choice.value);
      if (!task) { status.textContent='Choose a completed task first.'; choice.focus(); break; }
      const line='• '+task.title;
      const summary=form.elements.summary;
      if (summary.value.split('\n').includes(line)) {
        status.textContent='This title is already in your draft.';
        break;
      }
      const next=summary.value.trimEnd()+(summary.value.trim()?'\n':'')+line;
      if (next.length>6000) { status.textContent='The draft is too long. Shorten it first.'; break; }
      summary.value=next;
      form.elements.reviewed.checked=false;
      choice.value='';
      status.textContent='Added to the unsent draft. Review the wording before publishing.';
      break;
    }
    case 'newTask': taskForm(null,id); break;
    case 'taskFromTicket': linkedTaskForm(record('tickets',id)); break;
    case 'applyTemplate': {
      const c = client(id);
      if (!c) break;
      showDialog('Add starter checklist',formMarkup('applyChecklist',`<p class="meta">Preview the private tasks for ${html(c.name)} before adding them. Existing tasks keep their edits and progress. Nothing changes in the client portal, and no email is sent.</p>
        <label>Checklist<select name="template" required autofocus aria-controls="template-preview">${templateOptions(false)}</select></label>${templatePreviewMarkup()}`,'Add tasks',id));
      refreshTemplatePreview($('[data-form-action="applyChecklist"]',dialogBody));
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
    case 'focusChecklist':
      $('#checklist-heading')?.focus();
      break;
    case 'focusPortalAccess':
      if (String(clientDetailId())===String(id)) $('#portal-access-heading')?.focus();
      break;
    case 'focusChecklistTask': {
      const task = record('tasks',id);
      if (!task || String(clientDetailId()) !== String(task.clientId)) break;
      if ((state.checklistFilter==='done' && task.status!=='done') || (state.checklistFilter==='remaining' && task.status==='done')) {
        state.checklistFilter = task.status==='done' ? 'done' : 'remaining';
        render();
      }
      const checkbox = [...view.querySelectorAll('[data-task-toggle]')].find(input=>input.dataset.taskToggle===id);
      (checkbox || $('#checklist-heading'))?.focus();
      break;
    }
    case 'recordCareNotice':
    case 'confirmCareRenewal':
    case 'createCareHandoff':
    case 'previewCareConfirmation': {
      const c = client(id);
      if (!c) break;
      const x = careCloseout(id);
      if (command==='recordCareNotice') {
        showDialog('Record cancellation notice',formMarkup(command,`
          <p>Use the client’s actual notice and the last day they have paid for. This does not stop billing or change portal access.</p>
          ${field('noticeOn','Notice received',x?.noticeOn || localStudioDate(),'required autofocus max="'+localStudioDate()+'"','date')}
          ${field('paidThrough','Service paid through (last day)',x?.paidThrough || '','required','date')}`,'Save notice',id));
      } else if (x) {
        const rev = `<input type="hidden" name="revision" value="${html(x.revision)}">`;
        if (command==='confirmCareRenewal') {
          showDialog('Record renewal check',formMarkup(command,`${rev}
            <p>Check your billing records first. If you use a provider, confirm it is set not to renew after ${html(fmtDate(x.paidThrough))}. This form only records what you verified.</p>
            <label>What did you verify?<select name="method" required autofocus>${option('','Choose one','')}${Object.entries(renewalMethod).map(([key,value])=>option(key,value,'')).join('')}</select></label>
            ${field('reference','Private confirmation reference','','required maxlength="160" placeholder="e.g., Billing record title or short note"')}`,'Save renewal check',id));
        } else if (command==='createCareHandoff') {
          confirmAction(command,id,'Add private handoff task',
            'Prepare the website export and verify which account or domain access the client should retain. The task is due on '+fmtDate(x.paidThrough)+'. Nothing is sent or transferred.',
            'Add to checklist',{revision:x.revision});
        } else if (x.renewal) {
          const copy = 'Subject: Website care cancellation confirmation\n\nHi,\n\nI received your cancellation notice on '+fmtDate(x.noticeOn)+
            '. Your paid website care period ends on '+fmtDate(x.paidThrough)+', and the plan will not renew after that date. I’ll follow up separately to arrange the website and access handoff.\n\nFlourish Web Studio';
          showDialog('Client confirmation preview',`<div class="form-stack"><p>This is an unsent draft. Review the dates and copy it into your own message when ready. It does not include your private notes.</p>
            <label>Message draft<textarea rows="9" readonly autofocus>${html(copy)}</textarea></label>
            <button type="button" class="button secondary" data-close>Done</button></div>`);
        }
      }
      break;
    }
    case 'recordAgreement': {
      const account = client(id);
      if (!account) break;
      showDialog('Record signed agreement',formMarkup('recordAgreement',
        `<p>Only record an agreement already signed outside the portal for ${html(account.name)}. Keep the signed document in your private files.</p>
         ${field('version','Agreement version','','required maxlength="100" autofocus placeholder="e.g., Website build v1"')}
         ${field('signedOn','Date signed','','required max="'+localStudioDate()+'"','date')}
         ${field('reference','Private filename or reference','','required maxlength="200" placeholder="Do not paste passwords or access links"')}
         ${field('deposit','Agreed deposit ($; enter 0 if none)','','required min="0" max="100000" step="0.01"','number')}`,
         'Save agreement',id));
      break;
    }
    case 'draftAgreementDeposit': {
      const agreement = record('agreements',id);
      if (!agreement) break;
      showDialog('Prepare deposit invoice',formMarkup('draftAgreementDeposit',
        `<p>Draft a ${money(agreement.depositCents)} invoice for ${html(cname(agreement.clientId))}. Check the due date against the signed agreement. Nothing is emailed, published, or charged.</p>
          ${field('due','Due date','','required min="'+localStudioDate()+'" autofocus','date')}`,'Create private draft',id));
      break;
    }
    case 'newInvoice': invoiceForm(); break;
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
      if (link) showDialog('Refund in Stripe',`<div class="form-stack"><p>${html(doc.number)} · ${money(doc.totalCents)}. In Stripe, open the invoice’s credit-note action and, if Stripe collected the payment, choose a refund to the original payment method. You can choose a full or partial refund there.</p><p>Stripe confirms and tracks the refund. The invoice and original receipt stay unchanged in Flourish.</p><div class="actions"><a class="button primary" href="${link}" target="_blank" rel="noopener noreferrer">Open invoice in Stripe</a><button class="button secondary" type="button" data-close>Close</button></div></div>`);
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
    case 'syncInvoice': {
      const result = await mutate('syncInvoice',{id});
      await load();
      render();
      const receipt = result.paid && invoiceReceipt(record('documents',id));
      setNotice(!result.paid ? 'Stripe did not confirm full payment. This check did not mark the invoice paid.' :
        receipt?.status === 'draft' ? 'Stripe reports this invoice paid. Your receipt draft is private until you publish or email it.' :
        receipt ? 'Stripe reports this invoice paid. Open the linked receipt to review it.' :
        'Stripe reports this invoice paid. No receipt is linked to it.');
      if (receipt) [...view.querySelectorAll('[data-invoice-receipt]')]
        .find(link => link.dataset.invoiceReceipt === id)?.focus();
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
    case 'confirmAppointment': {
      const appt = record('appointments',id);
      if (!appt) break;
      showDialog('Confirm appointment',formMarkup('appointmentStatus',`
        <input type="hidden" name="status" value="confirmed">
        <p><strong>${html(appt.title)}</strong> · ${html(cname(appt.clientId))}</p>
        <p>Requested: ${html(appt.preferred || 'Flexible timing')}. Enter the exact Mountain Time and how to join. The client will see this in the portal. No email or calendar invite is sent.</p>
        <div class="field-grid">${field('meetingDate','Meeting date','',`required min="${localStudioDate()}" autofocus`,'date')}
        ${field('meetingTime','Start time (Mountain Time)','','required','time')}</div>
        <label>How to join (visible to client)<textarea name="meetingDetails" required maxlength="500" rows="3" placeholder="Example: Flourish will call the number we agreed on."></textarea></label>`,'Confirm meeting',id));
      break;
    }
    case 'declineAppointment':
    case 'rescheduleAppointment': {
      const appt = record('appointments',id);
      if (appt?.status!=='confirmed' || !appt.meetingDate) break;
      showDialog('Change confirmed time',formMarkup('rescheduleAppointment',`
        <input type="hidden" name="previousDate" value="${html(appt.meetingDate)}">
        <input type="hidden" name="previousTime" value="${html(appt.meetingTime)}">
        <input type="hidden" name="previousRevision" value="${html(appt.rescheduledAt)}">
        <p><strong>${html(appt.title)}</strong> · ${html(cname(appt.clientId))}</p>
        <p><strong>Current time:</strong> ${html(fmtDate(appt.meetingDate))} · ${html(appt.meetingTime)} Mountain Time</p>
        <div class="field-grid">${field('meetingDate','New date','','required min="'+localStudioDate()+'" autofocus','date')}
        ${field('meetingTime','New start time (Mountain Time)','','required','time')}</div>
        <label>Joining instructions for the new time (visible to client)<textarea name="meetingDetails" required maxlength="500" rows="3"></textarea></label>
        <p class="meta">Confirm only after agreeing on the new time with the client. This replaces the current time and joining instructions in their portal. It doesn’t send email or update a calendar.</p>`,'Confirm new time',id));
      break;
    }
    case 'cancelAppointment': {
      const appt = record('appointments',id);
      const cancel = command==='cancelAppointment';
      if (appt) confirmAction('appointmentStatus',id,cancel?'Cancel meeting':'Decline appointment',
        `${cancel?'Cancel':'Decline'} “${appt.title}” for ${cname(appt.clientId)}? The client will see the change in the portal. No email is sent.`,
        cancel?'Cancel meeting':'Decline',{status:cancel?'canceled':'declined'});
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
      const old = record('documents',fields.id);
      const locked = old?.extraWorkId || old?.agreementId;
      fields = {id:fields.id,clientId:locked ? old.clientId : fields.clientId,
        due:fields.due,lines:locked ? old.lines : collectLines(form)};
      if (!fields.lines.every(l=>l.description && Number.isSafeInteger(l.quantity) && l.quantity>0 && Number.isSafeInteger(l.unitCents) && l.unitCents>=0) || !fields.lines.some(l=>l.unitCents>0)) throw new Error('Add a description, whole-number quantity, and valid price for every line.');
    }
    if (action === 'publishCareReport') {
      if (fields.reviewed!=='on') throw new Error('Review the customer-visible wording before publishing.');
      // Do not send private checklist selections; only the reviewed text.
      fields={id:fields.id,month:fields.month,summary:fields.summary,nextSteps:fields.nextSteps,
        reportId:fields.reportId,reportRevision:fields.reportRevision};
    }
    if (action === 'recordAgreement') fields.depositCents = dollarsToCents(fields.deposit);
    if (action === 'quoteExtraWork') fields.feeCents = dollarsToCents(fields.fee);
    if (action === 'recordRefund') fields = {id:fields.id,amountCents:dollarsToCents(fields.amount),refundedOn:fields.refundedOn,reference:fields.reference};
    if (action === 'invite') fields = {clientId:form.dataset.id};
    if (action === 'applyChecklist') fields = {clientId:form.dataset.id,template:fields.template};
    if (['applyChecklist','saveClient'].includes(action) && fields.template) {
      fields.expectedTemplateKeys=JSON.parse(form.dataset.templateKeys || '[]');
      if (action==='applyChecklist' && !fields.expectedTemplateKeys.length) throw new Error('Choose a checklist with new tasks to add.');
    }
    const creatingClient = action === 'saveClient' && !fields.id;
    if (creatingClient) {
      fields.createInvite = fields.createInvite === 'on';
      if (fields.createInvite && fields.status==='paused') throw new Error('Choose Active to create a sign-in link, or leave Create link unchecked.');
    }
    const result = await mutate(action,fields);
    if (action === 'invite') {
      invitePanel(result.url);
      // Show the one-time copy first, even if the status refresh fails.
      try { await load(); render(); }
      catch { setNotice('Link created. Reload after copying it to see the updated status.',true); }
      return;
    }
    if (dialog.contains(form)) dialog.close();
    await load();
    if (creatingClient && result.client?.id) {
      state.checklistFilter = 'all';
      location.hash = clientHref(result.client.id);
    }
    if (action === 'applyChecklist') state.checklistFilter = 'all';
    if (action === 'logInquiry' && result.ticket?.id) {
      state.inboxFilter = 'all';
      state.ticketId = result.ticket.id;
      history.replaceState(null,'',ticketHref(result.ticket.id));
    }
    render();
    let note = ['sendDocument','emailReply'].includes(action) ? mailFeedback(result,actionSuccess[action]) : actionSuccess[action];
    if (action === 'logInquiry' && !result.created) note = 'Opened the existing inquiry. Nothing was duplicated.';
    if (action === 'createCareHandoff' && !result.created) note = 'A handoff task is already on the checklist.';
    if (action === 'draftAgreementDeposit' && !result.created) note = 'Opened the existing deposit invoice. Nothing new was created.';
    if (action === 'draftExtraInvoice' && !result.created) note = 'This quote already has an invoice. Nothing new was created.';
    if (action === 'taskFromTicket') note = result.created ? 'Task added to the client’s private checklist.' : 'This request already has a linked task.';
    if (action === 'applyChecklist') note = result.added ? `${result.added} task${result.added===1?'':'s'} added.` : 'No new tasks were needed.';
    if (creatingClient && result.inquiryLinked) note = 'Client created and inquiry linked privately. No sign-in or email.';
    else if (creatingClient) note = result.added ? `Client created with ${result.added} starter task${result.added===1?'':'s'}.` : 'Client created.';
    setNotice(note || 'Saved.');
    if (action === 'draftAgreementDeposit' && result.document?.id) location.hash = '#billing/'+encodeURIComponent(result.document.id);
    else if (action === 'replaceInvoice' && result.replacement?.status === 'draft') invoiceForm(result.replacement);
    else if (creatingClient && result.url) invitePanel(result.url);
    else if (action==='applyChecklist') $('#checklist-heading')?.focus();
    else $('#workspace').focus({preventScroll:true});
  } catch (error) {
    // A Gmail timeout can persist a hold even though the request returned an
    // error. Refresh the row first so the owner sees the resolution controls.
    if (form.dataset.formAction==='sendDocument') {
      try {
        await load();
        if (record('documents',form.dataset.id)?.deliveryHold) {
          dialog.close();
          history.pushState(null,'','#billing/'+encodeURIComponent(form.dataset.id));
          render();
          $('#delivery-heading')?.focus();
          setNotice(error.message,true);
          return;
        }
      } catch { /* preserve the original send error */ }
    }
    if (form.isConnected && error.message.includes('The checklist preview changed')) {
      try { await load(); refreshTemplatePreview(form); } catch { /* keep the reviewed choices */ }
    }
    if (form.isConnected) alertForm(form,error.message);
    else setNotice(error.message,true);
  } finally { if (submit) submit.disabled = form.dataset.formAction==='applyChecklist' && !JSON.parse(form.dataset.templateKeys || '[]').length; }
});
document.addEventListener('input',event => {
  const e = event.target;
  if (e.id==='client-filter') {
    state.clientFilter = e.value;
    $('#clients-results').innerHTML = clientTable(state.data.clients.filter(c=>[c.name,c.email,c.plan,c.website].join(' ').toLowerCase().includes(e.value.toLowerCase())));
  }
  if (e.closest('.invoice-line')) updateTotal();
  if (['summary','nextSteps','month'].includes(e.name)) {
    const form=e.closest('[data-form-action="publishCareReport"]');
    if (form) form.elements.reviewed.checked=false;
  }
});
document.addEventListener('change',async event => {
  const field = event.target;
  if (field.name==='template' && field.form?.elements.template) {
    refreshTemplatePreview(field.form);
    const error=$('[data-form-error]',field.form); if(error) error.hidden=true;
    return;
  }
  if (field.name==='month' && field.closest('[data-form-action="publishCareReport"]')) {
    refreshCareTaskOptions(field.form);
    $('[data-care-task-status]',field.form).textContent='';
    return;
  }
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
      if (location.hash.startsWith('#inbox/')) history.replaceState(null,'','#inbox');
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
  if (!dialog.open && focusClientGuideRoute()) return;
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
    $('#owner-name').textContent = me.user.name || 'Flourish';
    $('#avatar').textContent = (me.user.name || 'F').charAt(0).toUpperCase();
    await load(); render(); focusClientGuideRoute();
  } catch (error) {
    view.innerHTML = `<div class="panel"><h1>Workspace unavailable</h1><p class="description">${html(error.message)}</p><p><a href="/owner">Reload workspace</a></p></div>`;
    view.setAttribute('aria-busy','false');
  }
})();
