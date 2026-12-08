'use strict';

// Read-only state comes from the backend. The browser holds only which view,
// filter, and ticket are selected; reloading is safe.
const $ = (selector, root = document) => root.querySelector(selector);
const view = $('#view');
const dialog = $('#modal');
const dialogBody = $('#dialog-body');
const notice = $('#notice');
const labels = {overview:'Overview', inbox:'Inbox', clients:'Clients', work:'Website work', billing:'Billing', appointments:'Appointments'};
const pretty = {
  todo:'To do', doing:'In progress', done:'Done', open:'Open', waiting:'Waiting',
  closed:'Closed', active:'Active', paused:'Paused', requested:'Requested',
  confirmed:'Confirmed', declined:'Declined', draft:'Draft', sent:'Sent',
  paid:'Paid', ready:'Ready', issued:'Issued', received:'Received', portal:'Client portal',
  email:'Email', invoice:'Invoice', receipt:'Receipt', queued:'Queued',
};
const state = {
  tab:'overview', ticketId:null, inboxFilter:'active', clientFilter:'', documentsFilter:'',
  user:null, data:{clients:[], tickets:[], messages:[], tasks:[], appointments:[], documents:[], mailMode:''},
};
let noticeTimer;
const html = (value = '') => String(value ?? '').replace(/[&<>"']/g, a => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[a]);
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
function row(title,sub,tail) {
  return `<li class="row"><div class="row-main"><strong>${html(title)}</strong><span class="meta">${html(sub)}</span></div>${tail}</li>`;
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
function currentHash() { return inSet(location.hash.slice(1),Object.keys(labels)) || 'overview'; }
async function load() {
  const response = await api('/api/data');
  for (const key of Object.keys(state.data)) state.data[key] = key === 'mailMode' ? response[key] : getArray(response[key]);
}
function currentTab() {
  state.tab = currentHash();
  return state.tab;
}
function render() {
  const tab = currentTab();
  $('#crumb').textContent = labels[tab];
  document.title = labels[tab] + ' | Cortelis Studio';
  for (const a of document.querySelectorAll('nav [data-tab]')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current','page');
    else a.removeAttribute('aria-current');
  }
  const renderers = {overview,inbox,clients,work,billing,appointments};
  view.innerHTML = renderers[tab]();
  view.setAttribute('aria-busy','false');
}
// Each view builds a page from the latest data and delegates actions to the handlers below.
function overview() {
  const {clients,tickets,tasks,documents,appointments} = state.data;
  const name = state.user?.name?.trim().split(/\s+/)[0];
  const open = sortedNewest(tickets.filter(t => t.status !== 'closed'));
  const next = tasks.filter(t => t.status !== 'done').sort((x,y) => (x.due || '9999').localeCompare(y.due || '9999'));
  const invoices = documents.filter(d => d.kind === 'invoice' && !['paid','draft','void'].includes(d.status));
  const upcoming = appointments.filter(a => a.status === 'requested');
  const stats = [
    ['inbox',open.length,'Open requests','Portal and email'],
    ['clients',clients.filter(c => c.status === 'active').length,'Active clients','Website care accounts'],
    ['work',next.length,'Website to-dos','Across all clients'],
    ['billing',money(invoices.reduce((sum,d) => sum + Number(d.totalCents || 0),0)),'Outstanding','Issued, unpaid invoices'],
  ];
  return `<header class="page-head hero"><div><span class="eyebrow">Cortelis Studio / Owner desk</span><h1 id="page-title">${name ? 'Welcome, '+html(name)+'.' : 'Your studio, in view.'}</h1><p class="description">The requests, website work and billing that keep your clients moving.</p></div><a class="button" href="#inbox">Open inbox ↗</a></header>
    <div class="cards">${stats.map(([tab,v,title,sub]) => `<a class="card" href="#${tab}"><strong>${title}</strong><span class="value">${html(v)}</span><small>${sub}</small></a>`).join('')}</div>
    <div class="grid-two">${section('Recent requests',open.length ? `<ul class="list">${open.slice(0,4).map(t=>row(t.subject,cname(t.clientId),pill(t.status))).join('')}</ul>` : empty('All caught up','New questions and incoming emails will appear in your inbox.'),'<a href="#inbox">See inbox</a>')}
    ${section('Next website tasks', next.length ? `<ul class="list">${next.slice(0,4).map(t=>row(t.title,`${cname(t.clientId)} · ${t.due ? fmtDate(t.due) : 'No due date'}`,pill(t.status))).join('')}</ul>` : empty('Nothing due','Add a website task when there’s work to track.'),'<a href="#work">See work</a>')}
    ${section('Appointment requests',upcoming.length ? `<ul class="list">${upcoming.slice(0,4).map(a=>row(a.title,`${cname(a.clientId)} · ${a.preferred || 'Flexible'}`,pill(a.status))).join('')}</ul>` : empty('No requests to review','Client appointment requests will appear here.'),'<a href="#appointments">See appointments</a>')}</div>`;
}
function inbox() {
  const list = sortedNewest(state.data.tickets.filter(t => state.inboxFilter === 'all' || (state.inboxFilter === 'active' ? t.status !== 'closed' : t.status === state.inboxFilter)));
  const found = list.find(t => String(t.id) === String(state.ticketId)) || list[0];
  state.ticketId = found?.id ?? null;
  const mode = String(state.data.mailMode || '').toLowerCase();
  const live = ['live','resend','configured'].includes(mode);
  const mail = live ? '' : mode === 'sandbox'
    ? '<p class="mail-note">Sandbox email is on. You can try sending, but nothing goes to a real mailbox.</p>'
    : '<p class="mail-note">Live email is not connected. Portal tickets still work.</p>';
  const filters = `<div class="filter-bar"><label>Filter requests<select id="inbox-filter">${[['active','Active'],['all','All requests'],['open','Open'],['waiting','Waiting'],['closed','Closed']].map(([x,v])=>option(x,v,state.inboxFilter)).join('')}</select></label></div>`;
  const items = list.length ? `<ul class="list">${list.map(t=>`<li><button class="row ticket-pick" data-command="selectTicket" data-id="${html(t.id)}" aria-pressed="${String(t.id) === String(state.ticketId)}"><div class="row-main"><strong>${html(t.subject)}</strong><span class="meta">${html([client(t.clientId)?.name || t.from || 'Unassigned',label(t.source)].filter(Boolean).join(' · '))}</span></div>${pill(t.status)}</button></li>`).join('')}</ul>` : empty('No requests here','Try a different filter or wait for a new message.');
  return head('Inbox','Questions from the client portal and email belong in one queue.') + mail + `<div class="inbox-grid"><section class="panel" aria-label="Ticket queue">${filters}${items}</section><section id="ticket-detail" class="panel ticket-content" aria-label="Selected ticket">${ticketDetail(found)}</section></div>`;
}
function ticketDetail(t) {
  if (!t) return empty('No ticket selected','Select a request to read the conversation.');
  const emailTicket = t.source === 'email';
  const thread = state.data.messages.filter(m=>String(m.ticketId)===String(t.id)).sort((x,y)=>String(x.createdAt||'').localeCompare(String(y.createdAt||'')));
  const created = t.createdAt ? fmtDate(t.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
  return `<div class="panel-heading"><h2>${html(t.subject)}</h2>${pill(t.status)}</div><p class="meta">${html([label(t.source), t.from || client(t.clientId)?.name,created].filter(Boolean).join(' · '))}</p>
  <div class="actions"><label>Request status<select id="ticket-status" data-id="${html(t.id)}">${options(['open','waiting','closed'],t.status)}</select></label>${emailTicket ? `<label>Organize under a client<select id="ticket-client" data-id="${html(t.id)}">${clientsOptions(t.clientId,'Unassigned')}</select></label>` : ''}</div>
  <div class="conversation"><article class="message"><h3>Original request</h3>${paragraph(t.body)}</article>${thread.map(m=>`<article class="message ${m.internal ? 'internal' : ''}"><h3>${html(m.deliveryKey ? 'Email reply' : m.internal ? 'Internal note' : label(m.author))}</h3><span class="meta">${html(fmtDate(m.createdAt,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))}</span>${paragraph(m.body)}</article>`).join('')}</div>
  <form id="reply-form" class="compose" data-id="${html(t.id)}">
    <label>Message<textarea name="body" required maxlength="6000" placeholder="Write a reply or leave an internal note"></textarea></label>
    <div class="actions">${emailTicket
       ? `<button class="button" type="submit" name="intent" value="email">Email original sender</button><button class="button secondary" type="submit" name="intent" value="internal">Add private note</button>`
       : `<button class="button" type="submit" name="intent" value="portal">Post reply</button><label class="check"><input name="internal" type="checkbox"> Internal note (owner only)</label>`}</div>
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
    `<strong>${html(c.name)}</strong><span class="meta">${html(c.email)}</span>`,
    html(c.website || 'Not set'),html(c.plan || 'Not set'),pill(c.status),
    `<div class="tools">${actionButton('editClient','Edit',c.id)}${actionButton('inviteClient','Create sign-in link',c.id)}</div>`]));
}
function work() {
  const groups = ['todo','doing','done'];
  const columns = groups.map(g => {
    const tasks = getArray(state.data.tasks).filter(x=>x.status===g).sort((x,y)=>(x.due||'9999').localeCompare(y.due||'9999'));
    return section(label(g), tasks.length ? tasks.map(t => `<article class="task"><h3>${html(t.title)}</h3><span class="meta">${html(cname(t.clientId))}</span><span class="meta">${t.due ? 'Due '+html(fmtDate(t.due)) : 'No due date'}</span><div class="actions">${actionButton('editTask','Edit',t.id)}${g !== 'done' ? actionButton('advanceTask',g==='todo'?'Start':'Mark done',t.id) : ''}</div></article>`).join('') : empty('No tasks here','Website work will show up in this column.'));
  });
  return head('Website work','Prioritize what needs to happen next across all client websites.',actionButton('newTask','Add website task','',''))+`<div class="kanban">${columns.join('')}</div>`;
}
function billing() {
  const documents = sortedNewest(state.data.documents).filter(d=>!state.documentsFilter||d.kind===state.documentsFilter);
  const entries = documents.map(d=>[
    `<strong>${html(d.number || 'Draft')}</strong><span class="meta">${html(label(d.kind))}</span>`,
    html(cname(d.clientId)),html(d.due ? fmtDate(d.due) : (d.issuedAt ? fmtDate(d.issuedAt) : 'Not set')),money(d.totalCents),pill(d.status),
    `<div class="tools"><a class="button secondary small" href="/document/${encodeURIComponent(d.id)}" target="_blank" rel="noopener">View / print</a>
    ${d.kind==='invoice'&&d.status==='draft' ? actionButton('editInvoice','Edit draft',d.id)+actionButton('publishInvoice','Publish without email',d.id) : ''}
    ${d.status!=='void' && !d.mailId ? actionButton('sendDoc',d.kind==='receipt'?'Email receipt':'Email invoice',d.id) : ''}
    ${d.kind==='invoice' && d.status==='sent' ? actionButton('payment','Record payment',d.id) : ''}</div>`,
  ]);
  const filters = `<div class="filter-bar"><label>Document type<select id="document-filter">${option('','All documents',state.documentsFilter)}${options(['invoice','receipt'],state.documentsFilter)}</select></label></div>`;
  return head('Billing','Draft invoices, record payments you’ve received, and send receipts.',actionButton('newInvoice','Draft invoice','',''))+
    `<section class="panel" aria-label="Billing documents">${filters}${entries.length?table(['Document','Client','Due / issued','Total','Status','Actions'],entries):empty('No documents here','Draft an invoice to get started. A receipt is created after you record payment.')}</section>`;
}
function appointments() {
  const list = [...state.data.appointments].sort((x,y)=> Number(y.status==='requested')-Number(x.status==='requested') || String(x.preferred||'').localeCompare(String(y.preferred||'')));
  return head('Appointments','Review preferred times and make it clear which requests are confirmed.')+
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
    <label>Status<select name="status">${options(['active','paused'],c?.status||'active')}</select></label></div>`,c?'Save client':'Add client',c?.id));
}
function taskForm(t) {
  if (!state.data.clients.length) return setNotice('Add a client before creating a website task.',true);
  showDialog(t ? 'Edit website task' : 'Add website task', formMarkup('saveTask',`<label>Client<select required name="clientId" autofocus>${clientsOptions(t?.clientId)}</select></label>
   ${field('title','Task',t?.title,'required maxlength="180" placeholder="e.g., Update spring services page"')}
   <div class="field-grid">${field('due','Due date',dateValue(t?.due),'','date')}<label>Status<select name="status">${options(['todo','doing','done'],t?.status||'todo')}</select></label></div>`,'Save task',t?.id));
}
function lineMarkup(line={}) {
  return `<div class="invoice-line">${field('description','Description',line.description || '','required maxlength="200" placeholder="e.g., Monthly website care"')}
  ${field('quantity','Qty',line.quantity || '1','required min="1" max="1000" step="1"','number')}
  ${field('unit','Unit price ($)',line.unitCents == null ? '' : (line.unitCents/100).toFixed(2),'required min="0" max="100000" step="0.01"','number')}
  <button class="close" type="button" data-command="removeLine" aria-label="Remove line item">×</button></div>`;
}
function invoiceForm(draft) {
  if (!state.data.clients.length) return setNotice('Add a client before drafting an invoice.',true);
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
  saveClient:'Client saved.', saveTask:'Website task saved.', ticketStatus:'Ticket status updated.',
  assignTicket:'Client account updated.', reply:'Message posted.', emailReply:'Email request sent to the mail service.',
  draftInvoice:'Invoice draft saved.', publishInvoice:'Invoice published to the client portal.', sendDocument:'Document emailed.',
  recordPayment:'Payment recorded and receipt created.', appointmentStatus:'Appointment updated.',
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
function paymentForm(id) {
  const doc = record('documents',id);
  if (!doc) return;
  showDialog('Record payment',formMarkup('recordPayment',`<p>Mark invoice <strong>${html(doc.number || '')}</strong> for <strong>${money(doc.totalCents)}</strong> as paid only after you’ve received the funds. This creates a receipt without charging the client.</p>
  ${field('method','Payment method','','required maxlength="100" autofocus placeholder="Bank transfer, check, etc."')}`,'Record payment',id));
}
async function runCommand(command,id,button) {
  switch (command) {
    case 'selectTicket': {
      state.ticketId = id;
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
    case 'newTask': taskForm(); break;
    case 'editTask': taskForm(record('tasks',id)); break;
    case 'advanceTask': {
      const task = record('tasks',id);
      if (!task) break;
      await mutate('saveTask',{id,clientId:task.clientId,title:task.title,due:task.due || '',status:task.status==='todo'?'doing':'done'});
      await load(); render(); setNotice('Task status updated.');
      $('#workspace').focus({preventScroll:true});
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
    case 'publishInvoice': {
      const doc = record('documents',id);
      if (doc) confirmAction('publishInvoice',id,'Publish invoice',`Make this ${money(doc.totalCents)} invoice available in the client portal for ${cname(doc.clientId)}. No email is sent.`,'Publish invoice');
      break;
    }
    case 'sendDoc': {
      const doc = record('documents',id);
      if (!doc) break;
      const c = client(doc.clientId);
      const mode = String(state.data.mailMode||'').toLowerCase();
      if (mode === 'disabled') return setNotice('Live email is disabled. You can still publish an invoice to the portal.',true);
      const destination = mode === 'sandbox' ? 'Test email only. No message leaves the sandbox.' : 'This sends to the client’s billing address.';
      confirmAction('sendDocument',id,`Email ${doc.kind==='receipt'?'receipt':'invoice'}`,`${c?.name || 'Client'} (${c?.email || 'no email'}) · ${money(doc.totalCents)}. ${destination}`,'Send email');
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
    if (action === 'invite') fields = {clientId:form.dataset.id};
    const result = await mutate(action,fields);
    if (action === 'invite') { invitePanel(result.url); return; }
    if (dialog.contains(form)) dialog.close();
    await load();
    render();
    const note = ['sendDocument','emailReply'].includes(action) ? mailFeedback(result,actionSuccess[action]) : actionSuccess[action];
    setNotice(note || 'Saved.');
    $('#workspace').focus({preventScroll:true});
  } catch (error) {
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
  if (field.id==='inbox-filter' || field.id==='document-filter') {
    if (field.id==='inbox-filter') state.inboxFilter = field.value;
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
  render();
  $('#workspace').focus({preventScroll:true});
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
