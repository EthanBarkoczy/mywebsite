'use strict';

const view = document.querySelector('#view');
const announcement = document.querySelector('#announcement');
const pages = ['overview', 'requests', 'appointments', 'billing', 'care'];
const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'America/Denver' });
const timeFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Denver' });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const statusLabels = {
  active: 'Active', paused: 'Paused', open: 'Received', inProgress: 'In progress', waiting: 'Waiting on you', review: 'Ready to review', previewUnavailable: 'Preview unavailable', closed: 'Closed', approved: 'Approved', changes: 'Changes requested',
  requested: 'Requested', confirmed: 'Confirmed', declined: 'Declined', canceled: 'Canceled', sent: 'Sent', paid: 'Paid',
  published: 'Published', issued: 'Issued', ready: 'Available', overdue: 'Overdue', void: 'Void',
};
let user;
let data;
let pending = false;
let loadingError = false;
// Unsent review feedback is kept only in this tab, scoped to the exact request.
const reviewRecoveries = new Map();
// Per-report unsent question references stay in this tab only. Reuse after an
// uncertain response to recover the original ticket rather than duplicate it.
const careQuestionDrafts = new Map();
// The ordinary support form retains one exact attempted payload in this tab.
// It is never placed in browser storage or resent without a deliberate click.
let supportDraft = null;
let appointmentDraft = null; // Separate tab-only recovery for new meeting requests.
const supportCategories={content:'Change website content',broken:'Report something broken',question:'Ask a question'};
const supportRoute=()=>location.hash==='#requests';
const appointmentRoute=()=>location.hash==='#appointments';
function appointmentSaved(draft) {
  if (!draft) return null;
  // Only match this client's exact original request, not its mutable status.
  return data.appointments.find(item=>item.appointmentReference===draft.reference &&
    item.title===draft.payload.title && item.preferred===draft.payload.preferred &&
    (item.notes||'')===(draft.payload.notes||'')) || null;
}
function supportSaved(draft) {
  if (!draft) return null;
  const item=data.tickets.find(t=>t.requestReference===draft.reference);
  if (!item) return null;
  const original=draft.payload;
  // Server normalizes public URLs and trims form text. Match the complete
  // submitted content, not merely the subject or the same reference.
  if (item.subject!==original.subject || item.body!==original.body ||
      item.category!==original.category || (item.page||'')!==(publicWebsite(original.page)||'') ||
      (item.requestedBy||'')!==(original.requestedBy||'')) return null;
  return item;
}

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
  const [key] = location.hash.slice(1).split('/');
  return pages.includes(key) ? key : 'overview';
}
function activityDate(value) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.valueOf()) ? '' : timeFormat.format(timestamp);
}
function ticketLink(ticket) {
  return '#requests/' + encodeURIComponent(ticket.id);
}
function requestRow(item, attention = false) {
  const action = item.status === 'waiting' ? 'Read the conversation and reply' :
    requestStatus(item) === 'previewUnavailable' ? 'Ask for a working preview' : 'Review the current version';
  return '<li><div class="row-head"><a class="text-link" href="' +
    escape(ticketLink(item)) + '">' + escape(item.subject) + '</a>' + pill(requestStatus(item)) + '</div>' + (attention ? '<p class="meta">' + escape(action) + '</p>' : '') + '</li>';
}
function pageTitle(title, summary) {
  return '<header class="page-title"><h1>' + title + '</h1><p>' + summary + '</p></header>';
}
function appointmentLink(item) {
  return '#appointments/' + encodeURIComponent(item.id);
}
function rescheduleLink(item) {
  return '#requests/reschedule/' + encodeURIComponent(item.id);
}
function confirmedSlot(item) {
  const [hour, minute] = String(item.meetingTime || '').split(':').map(Number);
  const hasTime = item.meetingDate && Number.isInteger(hour) && Number.isInteger(minute);
  const time = hasTime ? (hour % 12 || 12) + ':' + String(minute).padStart(2,'0') + (hour < 12 ? ' a.m.' : ' p.m.') : '';
  return hasTime ? date(item.meetingDate) + ' at ' + time + ' Mountain Time' : '';
}
function appointmentRow(item,detail=false) {
  const slot = confirmedSlot(item);
  const summary = item.status === 'requested'
    ? 'Requested: ' + (item.preferred || 'Flexible timing').replace(/[.!?]+$/, '') + '. This is not booked yet.'
    : item.status === 'confirmed' ? (slot ? (item.rescheduledAt ? 'Updated confirmed time: ' : 'Confirmed: ') + slot
      : 'The studio has not posted an exact time. Please check with Flourish before joining.')
    : item.status === 'canceled' ? 'This meeting will not take place.' : 'Flourish could not confirm this request.';
  const title=detail ? '<span class="row-heading">Current status</span>' :
    '<a class="text-link" href="'+escape(appointmentLink(item))+'">'+escape(item.title)+'</a>';
  return '<li><div class="row-head">'+title+pill(item.status)+'</div><p class="meta">' + escape(summary) + '</p>' +
    (item.status==='confirmed' && item.meetingDetails ? '<p><strong>How to join:</strong> ' + escape(item.meetingDetails) + '</p>' : '') +
    (item.status==='confirmed' ? '<p><a class="text-link" href="' + escape(rescheduleLink(item)) + '">Ask Flourish to change this meeting</a></p>' : '') +
    (item.notes ? '<p class="muted">Your notes: ' + escape(item.notes) + '</p>' : '') + '</li>';
}
function newest(items) {
  return [...items].sort((a, b) => String(b.createdAt || b.issuedAt || '').localeCompare(String(a.createdAt || a.issuedAt || '')));
}
function overview() {
  const client = data.clients[0];
  const site = publicWebsite(client?.website);
  const needsReply = newest(data.tickets).filter((item) => item.status === 'waiting' ||
    (item.status === 'review' && (!item.review || !reviewDecision(item))));
  const outstanding = data.documents.filter((item) => item.kind === 'invoice' && item.status === 'sent')
    .sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const recent = newest(data.tickets).slice(0, 4);
  const latestReport = sortedReports()[0];
  const invoice = outstanding[0];
  const invoiceRow = invoice ? invoiceListRow(invoice, 'invoice') : '';
  return '<header class="page-title overview-heading"><div><h1>' + escape(name()) + '</h1>' +
    (site ? '<a class="text-link" href="' + escape(site) + '" target="_blank" rel="noopener noreferrer">Visit your website ↗</a>' : '') +
    '</div><a class="button primary" href="#requests">Request a website change</a></header>' +
    '<div class="two-columns"><section class="card"><h2>Needs your attention</h2>' +
    (needsReply.length || invoice ? '<ul class="rows">' + needsReply.map(item => requestRow(item, true)).join('') + invoiceRow + '</ul>' :
      empty('You’re all caught up.')) + '</section><section class="card"><h2>Recent requests</h2>' +
    (recent.length ? '<ul class="rows">' + recent.map(item => requestRow(item)).join('') + '</ul>' : empty('You haven’t sent a request yet.')) +
    '<p><a class="text-link" href="#requests">See all requests</a></p></section></div>' +
    (client?.plan || latestReport ? '<section class="card plan-summary"><h2>Website care</h2>' +
      (client?.plan ? '<p>' + escape(client.plan) + '</p>' : '') +
      (latestReport ? '<p><a class="text-link" href="' + escape(careReportLink(latestReport)) + '">Read the ' + escape(reportMonth(latestReport)) + ' care summary</a></p>' : '') +
      '</section>' : '');
}
function reportMonth(report) {
  return new Intl.DateTimeFormat('en-US', {month: 'long', year: 'numeric', timeZone: 'UTC'})
    .format(new Date(report.month + '-01T12:00:00Z'));
}
function sortedReports() {
  return [...data.careReports].sort((a, b) => b.month.localeCompare(a.month));
}
function careReportLink(report) {
  return '#care/' + encodeURIComponent(report.id);
}
function careReportFor(ticket) {
  // Match only the reports already permitted by the server.
  return data.careReports.find(report=>report.id===ticket.careReportId && report.clientId===ticket.clientId);
}
function selectedCareReport() {
  return data.careReports.find(report=>careReportLink(report)===location.hash);
}
function careContent(report) {
  return '<h2>Work completed</h2><p class="prose">' + escape(report.summary) + '</p>' +
    (report.nextSteps ? '<h3>Next steps or client input</h3><p class="prose">' + escape(report.nextSteps) + '</p>' : '');
}
function careQuestionRow(item) {
  const excerpt = String(item.body || '').replace(/\s+/g,' ').trim();
  const preview = excerpt.length > 120 ? excerpt.slice(0,117)+'…' : excerpt;
  return '<li><div class="row-head"><a class="text-link" href="' + escape(ticketLink(item)) + '">' +
    escape(preview || item.subject) + '</a>' + pill(requestStatus(item)) + '</div><p class="meta">' +
    escape(date(item.createdAt)) + '</p></li>';
}
function careQuestions(report) {
  return newest(data.tickets.filter(ticket=>ticket.careReportId===report.id && ticket.clientId===report.clientId));
}
function care() {
  const reports = sortedReports();
  if (location.hash.startsWith('#care/')) {
    const report = selectedCareReport();
    const back = '<p class="request-back"><a class="text-link" href="#care">Back to all care summaries</a></p>';
    if (!report) return pageTitle('Summary unavailable','This summary isn’t available in your workspace.') + back;
    const questions = careQuestions(report);
    const draft = careQuestionDrafts.get(report.id);
    return pageTitle(escape(reportMonth(report)) + ' care summary','Review your website work and ask Flourish about this month.') + back +
      '<div class="stack"><article class="card care-report">' + careContent(report) + '</article>' +
      '<section class="card"><h2>Questions about this summary</h2>' +
      (questions.length ? '<ul class="rows">' + questions.map(careQuestionRow).join('') +
        '</ul><p class="card-intro">Use an existing conversation to continue the same question.</p>' : empty('No questions about this summary yet.')) + '</section>' +
      '<section class="card care-report"><h2>' + (questions.length ? 'Start a separate question' : 'Ask a question or send an update') +
      '</h2><p class="card-intro">The studio will see which month this relates to. This creates a support conversation, not approval of additional work or a payment.</p>' +
      (draft ? '<p class="field-note">The previous send could not be confirmed. Retry this unchanged question to recover or create its conversation without duplication.</p>' : '') +
      '<form class="stack" data-action="newTicket" data-care-question="true"><label>Your question or update<textarea name="body" required rows="4" maxlength="6000"' +
      (draft ? ' readonly' : '') + '>' + escape(draft?.body || '') + '</textarea></label><div><button class="button primary" type="submit">' +
      (draft ? 'Retry this question' : 'Send to Flourish') + '</button></div></form>' +
      '<p class="field-note">Check the conversation for a reply. No email or appointment is sent automatically.</p></section></div>';
  }
  return pageTitle('Website care', 'See the work completed on your website each month.') +
    (reports.length ? '<div class="stack">' + reports.map((report) =>
      '<article class="card care-report"><p class="eyebrow">' + escape(reportMonth(report)) + '</p>' +
      careContent(report) + '<p><a class="button" href="' + escape(careReportLink(report)) + '">View ' +
        escape(reportMonth(report)) + ' summary and questions</a></p></article>').join('') + '</div>' :
      empty('Your care summaries will appear here when they’re published.'));
}
function reviewDecision(ticket) {
  if (!ticket.review?.id) return undefined;
  return data.messages.find(message => message.ticketId === ticket.id && !message.internal &&
    message.authorRole === 'client' && message.reviewId === ticket.review.id && ['approved','changes'].includes(message.reviewDecision));
}
function reviewUrl(ticket) {
  return ticket.review?.id && Number.isInteger(ticket.review?.version) && ticket.review.version > 0
    ? publicWebsite(ticket.review.url) : '';
}
function requestStatus(ticket) {
  if (ticket.status !== 'review') return ticket.status;
  return reviewDecision(ticket)?.reviewDecision || (reviewUrl(ticket) ? 'review' : 'previewUnavailable');
}
// Only the latest preview can be approved; the server also checks the version
// and the signed-in client's access. Older messages stay in the conversation.
function requestGuide(ticket) {
  if (reviewRecoveries.get(ticket.id)?.needsRefresh) return '';
  const guide = (title,body,controls='') => '<section class="request-guide" aria-label="Next step">' +
    '<p class="eyebrow">Next step</p><h2>' + escape(title) + '</h2><p>' + escape(body) + '</p>' + controls + '</section>';
  const reply = '<p><button class="button" type="button" data-focus-reply>Go to reply</button></p>';
  if (ticket.status === 'published') {
    const live = publicWebsite(ticket.publication?.url);
    const summary = ticket.publication?.summary ? '<p class="prose">' + escape(ticket.publication.summary) + '</p>' : '';
    return guide('Website change published', 'This request is complete. Open the live page to see the result, if a link is available.',
      summary + (live ? '<p><a class="button" href="' + escape(live) + '" target="_blank" rel="noopener noreferrer">Open live page (new tab)</a></p>' : ''));
  }
  if (ticket.status === 'closed') return guide('Request closed','If you need more help, start a new request.');
  if (ticket.status === 'waiting') return guide('Flourish needs your reply','Read the conversation below and share the requested details.',reply);
  if (ticket.status === 'review') {
    const version = String(ticket.review?.version || '');
    const decision = reviewDecision(ticket)?.reviewDecision;
    if (decision === 'approved') return guide('Version ' + version + ' approved',
      'Your approval is recorded. Flourish will handle publication separately; check this request for the live page.');
    if (decision === 'changes') return guide('Changes requested for version ' + version,
      'Your feedback is recorded. Flourish can send a revised preview here for another review.');
    const preview = reviewUrl(ticket);
    if (!preview) return guide('Preview link unavailable','Ask Flourish to share a working preview before approving any changes.',reply);
    return guide('Review version ' + version,'Open the current preview, compare it with your request, then approve it or describe what should change.',
      (ticket.review.summary ? '<p class="prose"><strong>What changed:</strong> ' + escape(ticket.review.summary) + '</p>' : '') +
      '<p><a class="button" target="_blank" rel="noopener noreferrer" href="' + escape(preview) + '">Open preview (new tab)</a></p>' +
      '<form class="stack" data-action="decideReview" data-id="' + escape(ticket.id) + '" data-version="' + escape(version) + '">' +
      '<input type="hidden" name="reviewId" value="' + escape(ticket.review.id) + '">' +
      '<label>Feedback<textarea name="feedback" maxlength="2500" rows="3" aria-describedby="review-feedback-hint review-feedback-error"></textarea></label>' +
      '<p class="field-note" id="review-feedback-hint">Optional for approval; required when requesting changes.</p>' +
      '<p class="field-note feedback error" id="review-feedback-error" role="alert" hidden>Tell Flourish what you would like changed.</p>' +
      '<p class="field-note">Approval applies to this version only. It does not publish the site, approve extra fees, or make a payment.</p>' +
      '<div class="inline"><button class="button primary" name="reviewDecision" value="approved" type="submit">Approve version</button>' +
      '<button class="button" name="reviewDecision" value="changes" type="submit">Request changes</button></div></form>');
  }
  if (ticket.status === 'inProgress') return guide('Flourish is working on this request','No action is required right now. You can add details in the conversation if anything changes.');
  return guide('Request received','No action is required right now. Check this conversation for updates.');
}
function reviewRecoveryPanel(ticket) {
  const recovery = reviewRecoveries.get(ticket.id);
  if (!recovery) return '';
  const canReuse = !recovery.needsRefresh && ticket.status === 'review' && reviewUrl(ticket) && !reviewDecision(ticket) && recovery.feedback;
  const title = recovery.needsRefresh ? 'Check the latest review' : 'Latest request loaded';
  const explanation = recovery.needsRefresh
    ? recovery.uncertain
      ? 'The portal could not confirm whether your decision was saved. Check the latest request before trying again.'
      : 'Your decision was not accepted. A new preview or a decision may have been recorded while you were reviewing.'
    : 'Check the current request below. No decision was re-sent; review the current version before choosing again.';
  return '<section class="card review-recovery" aria-labelledby="review-recovery-heading">' +
    '<p class="eyebrow">Review recovery</p><h2 id="review-recovery-heading" tabindex="-1">' + title + '</h2><p>' + explanation + '</p>' +
    (recovery.feedback ? '<label>Feedback from version ' + escape(recovery.version) +
      ' (kept in this tab only)<textarea readonly rows="3">' + escape(recovery.feedback) + '</textarea></label>' : '') +
    (recovery.feedback ? '<p class="field-note">Copy this text before closing or reloading the tab if you want to keep it.</p>' : '') +
    '<div class="inline">' +
    (recovery.needsRefresh ? '<button class="button primary" type="button" data-refresh-review>Check latest request</button>' :
      (canReuse ? '<button class="button" type="button" data-use-feedback>Use feedback as a starting point</button>' : '') +
      '<button class="button" type="button" data-dismiss-recovery>Dismiss</button>') + '</div></section>';
}
function activeRequest() {
  return data?.tickets.find(ticket => ticketLink(ticket) === location.hash);
}
function thread(ticket) {
  const page = publicWebsite(ticket.page);
  const report = careReportFor(ticket);
  const replies = newest(data.messages.filter((m) => m.ticketId === ticket.id && !m.internal)).reverse();
  return (report ? '<p class="request-back"><a class="text-link" href="' + escape(careReportLink(report)) + '">Related care summary: ' + escape(reportMonth(report)) + '</a></p>' : '') + reviewRecoveryPanel(ticket) + requestGuide(ticket) + '<article class="card thread"><h2>Conversation</h2><p>' + pill(requestStatus(ticket)) +
    '</p><p class="meta">Opened ' + escape(date(ticket.createdAt)) +
    (ticket.requestedBy ? ' · Requested by ' + escape(date(ticket.requestedBy)) : '') + '</p>' +
    (ticket.statusChangedAt ? '<p class="meta">Status updated ' + escape(activityDate(ticket.statusChangedAt)) + '</p>' : '') +
    (page ? '<p><a class="text-link" href="' + escape(page) + '" target="_blank" rel="noopener noreferrer">Related page ↗</a></p>' : '') + '<p class="prose">' + escape(ticket.body) + '</p>' +
    replies.map((m) => '<div class="entry"><span class="row-heading">' + escape(m.author || 'Update') + '</span><p class="meta">' +
      escape(activityDate(m.createdAt)) + '</p>' +
      (m.preview ? '<p>Preview version ' + escape(m.preview.version) + '</p>' : '') +
      (m.reviewDecision ? '<p>' + (m.reviewDecision === 'approved' ? 'Approved version ' : 'Requested changes to version ') +
        escape(m.reviewVersion) + '</p>' : '') +
      '<p class="prose">' + escape(m.body) + '</p></div>').join('') +
    (['closed', 'published'].includes(ticket.status) ? '<p class="field-note">This request is complete. Use the new request form if you need more help.</p>' :
      '<form class="stack" data-action="reply" data-id="' + escape(ticket.id) +
      '"><label>Add a reply to ' + escape(ticket.subject) + '<textarea name="body" required maxlength="6000" rows="3"></textarea></label>' +
      '<div><button class="button" type="submit">Send reply</button></div></form>') + '</article>';
}
function selectedReschedule() {
  return data.appointments.find((item) => item.status === 'confirmed' && rescheduleLink(item) === location.hash);
}
function rescheduleRequest() {
  const item = selectedReschedule();
  const back = '<p class="request-back"><a class="text-link" href="#appointments">Back to appointments</a></p>';
  if (!item) return pageTitle('Meeting unavailable', 'There isn’t a confirmed meeting at this link in your workspace.') + back;
  return pageTitle('Request a different meeting time', 'This sends a request to Flourish. Your existing meeting stays in place unless Flourish confirms a change.') + back +
    '<section class="card"><h2>' + escape(item.title) + '</h2><p class="card-intro">' +
    escape(confirmedSlot(item) || 'Flourish hasn’t posted an exact time.') + '</p>' +
    '<form class="stack" data-action="newTicket" data-reschedule="true">' +
    '<label>Proposed date, time, and time zone<textarea name="body" required maxlength="1500" rows="3" placeholder="Example: Jan 5 after 2 p.m. Mountain, or Jan 6 before noon"></textarea></label>' +
    '<div><button class="button primary" type="submit">Send time-change request</button></div></form></section>';
}
function supportRecoveryPanel(draft) {
  const original=draft.payload;
  return '<section class="card support-recovery" aria-labelledby="support-recovery-heading"><p class="eyebrow">Request recovery</p>' +
    '<h2 id="support-recovery-heading" tabindex="-1">Check your previous request</h2>' +
    '<p class="card-intro">The portal could not confirm whether your request was saved. Your original details are kept in this tab only. Check for the saved request first, or retry the unchanged request without creating a duplicate.</p>' +
    '<dl class="support-recovery-details"><div><dt>Type</dt><dd>'+escape(supportCategories[original.category])+'</dd></div>' +
    (original.page?'<div><dt>Page</dt><dd>'+escape(original.page)+'</dd></div>':'')+
    (original.requestedBy?'<div><dt>Requested date</dt><dd>'+escape(date(original.requestedBy))+'</dd></div>':'')+'</dl>' +
    '<label>Original subject<input readonly value="'+escape(original.subject)+'"></label>' +
    '<label>Original details<textarea readonly rows="4">'+escape(original.body)+'</textarea></label>' +
    '<p class="field-note">Keep this tab open until you have checked the result. If you close or reload it, check your existing requests before sending again.</p>' +
    '<form class="inline" data-action="newTicket" data-support-request="true" data-support-recovery="true">' +
    '<button class="button primary" type="button" data-check-support>Check for saved request</button>' +
    '<button class="button" type="submit">Retry unchanged request</button></form></section>';
}
function requests() {
  if (location.hash.startsWith('#requests/reschedule/')) return rescheduleRequest();
  // Match against the requests already allowed by the server, never fetch
  // arbitrary IDs from a link. Missing and unavailable links look the same.
  if (location.hash.startsWith('#requests/')) {
    const ticket = data.tickets.find((item) => location.hash === ticketLink(item));
    const back = '<p class="request-back"><a class="text-link" href="#requests">Back to all requests</a></p>';
    return ticket
      ? pageTitle(escape(ticket.subject), 'See the current status and conversation for this request.') + back + thread(ticket)
      : pageTitle('Request unavailable', 'This request isn’t available in your workspace.') + back;
  }
  return pageTitle('Support requests', 'Send a question or request a change to your website.') +
    '<div class="two-columns">' + (supportDraft ? supportRecoveryPanel(supportDraft) : '<section class="card"><h2>Start a request</h2><p class="card-intro">Tell us what you need and where it applies.</p>' +
    '<form class="stack" data-action="newTicket" data-support-request="true"><label>What do you need?<select name="category">' +
    '<option value="content">Change website content</option><option value="broken">Report something broken</option><option value="question">Ask a question</option></select></label>' +
    '<label>Page URL (optional)<input name="page" type="url" maxlength="500" placeholder="https://"></label>' +
    '<label>Requested date (optional)<input name="requestedBy" type="date"></label><label>Subject<input name="subject" required maxlength="160" placeholder="Example: Update my business hours"></label>' +
    '<label>Details<textarea name="body" required maxlength="6000" rows="5" placeholder="What can we help with?"></textarea></label>' +
    '<div><button class="button primary" type="submit">Submit request</button></div></form></section>') +
    '<section class="card"><h2>Your requests</h2><p class="card-intro">Choose a request to see its conversation and what happens next.</p>' +
    (data.tickets.length ? '<ul class="rows">' + newest(data.tickets).map(item => requestRow(item)).join('') + '</ul>' :
      empty('Your support conversations will appear here.')) + '</section></div>';
}
function appointmentRecoveryPanel(draft) {
  const original=draft.payload;
  return '<section class="card support-recovery" aria-labelledby="appointment-recovery-heading"><p class="eyebrow">Appointment recovery</p>' +
    '<h2 id="appointment-recovery-heading" tabindex="-1">Check your meeting request</h2>' +
    '<p class="card-intro">The portal could not confirm whether your request was saved. This is not a booking. Check for the saved request first, or retry the unchanged request without duplicating it.</p>' +
    '<label>Original topic<input readonly value="'+escape(original.title)+'"></label>' +
    '<label>Original preferred time<textarea readonly rows="2">'+escape(original.preferred)+'</textarea></label>' +
    (original.notes?'<label>Original notes<textarea readonly rows="3">'+escape(original.notes)+'</textarea></label>':'') +
    '<p class="field-note">These details are kept in this tab only. If you close or reload it, check your appointments before sending another request.</p>' +
    '<form class="inline" data-action="requestAppointment" data-appointment-recovery="true">' +
    '<button class="button primary" type="button" data-check-appointment>Check for saved appointment request</button>' +
    '<button class="button" type="submit">Retry unchanged appointment request</button></form></section>';
}
function appointments() {
  // An exact link only matches a record already authorized by the server.
  if (location.hash.startsWith('#appointments/')) {
    const item=data.appointments.find(a=>appointmentLink(a)===location.hash);
    const back='<p class="request-back"><a class="text-link" href="#appointments">Back to all appointments</a></p>';
    return item ? pageTitle(escape(item.title),'See the latest meeting status and instructions.')+back+
      '<section class="card" aria-label="Appointment details"><ul class="rows">'+appointmentRow(item,true)+'</ul></section>' :
      pageTitle('Meeting unavailable','This appointment isn’t available in your workspace.')+back;
  }
  const request = appointmentDraft ? appointmentRecoveryPanel(appointmentDraft) :
    '<section class="card"><h2>Request a meeting</h2><p class="card-intro">This is a request, not a booking. Check here for confirmation from Flourish.</p>' +
    '<form class="stack" data-action="requestAppointment"><label>What would you like to discuss?<input name="title" required maxlength="160" placeholder="Example: Plans for my new services page"></label>' +
    '<label>Preferred date, time, and time zone<input name="preferred" required maxlength="180" placeholder="Example: Jan 12, 2–4 p.m. Mountain"></label>' +
    '<label>Notes (optional)<textarea name="notes" maxlength="2000" rows="4" placeholder="Share another time that works or what you’d like to cover."></textarea></label>' +
    '<div><button class="button primary" type="submit">Request appointment</button></div></form></section>';
  const list = '<section class="card"><h2>Your appointments</h2><p class="card-intro">See what’s confirmed, when to join, and what’s still waiting for a reply.</p>' +
    (data.appointments.length ? '<ul class="rows">' + newest(data.appointments).map(item=>appointmentRow(item)).join('') + '</ul>' :
      empty('No appointments requested yet.')) + '</section>';
  // Show current meetings before the normal form; keep an unresolved
  // submission at the top so the client can recover it on a phone.
  return pageTitle('Appointments', 'Ask for a time to talk through work on your site.') +
    '<div class="two-columns">' + (data.appointments.length && !appointmentDraft ? list + request : request + list) + '</div>';
}
// Show the payment action only for issued, unpaid invoices with a Stripe-hosted URL.
function invoicePaymentUrl(item, kind) {
  if (kind !== 'invoice' || item.kind !== 'invoice' || item.status !== 'sent' || item.paymentPaused ||
      typeof item.stripeInvoiceUrl !== 'string') return '';
  try {
    const url = new URL(item.stripeInvoiceUrl);
    return url.origin === 'https://invoice.stripe.com' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
// Only link a published receipt back to a matching, client-visible
// paid invoice. The server still checks access at the document route.
function receiptInvoiceLink(receipt) {
  if (receipt.kind !== 'receipt' || !receipt.invoiceId || !receipt.clientId) return '';
  const original = data.documents.find(doc=>doc.id === receipt.invoiceId &&
    doc.kind === 'invoice' && doc.status === 'paid' && doc.clientId === receipt.clientId);
  return original ? '<p class="meta">Original invoice: <a class="text-link" href="/document/' +
    escape(encodeURIComponent(original.id)) + '">' + escape(original.number || 'View invoice') + '</a></p>' : '';
}
function invoiceListRow(item, kind) {
  const pay = invoicePaymentUrl(item, kind);
  const invoiceNumber = escape(item.number || kind);
  const open = kind==='invoice' && item.status==='sent';
  const valueLabel = kind==='receipt' ? 'Amount paid' :
    open && !item.paymentPaused ? (pay ? 'Balance shown in Flourish' : 'Amount due') :
    item.status==='paid' ? 'Originally paid' : 'Invoice total';
  const timing = item.paymentPaused ? '' : open ? (item.due ? 'Due ' + date(item.due) :
    pay ? 'See Stripe for the due date' : 'No due date listed') :
    item.paidOn ? 'Paid ' + date(item.paidOn) : item.issuedAt ? 'Issued ' + date(item.issuedAt) : '';
  const note = item.paymentPaused ? 'Payment is paused while Flourish reviews this invoice.' :
    pay ? 'Stripe shows the current amount before you pay. This link is for this invoice only, not recurring billing.' :
    open ? 'No online payment link. Open the invoice for payment instructions.' : '';
  return '<li><div class="row-head"><span class="row-heading">' + invoiceNumber + '</span>' +
    pill(item.paymentPaused ? 'paused' : item.status) + '</div><div class="invoice-amount"><span>' + valueLabel + '</span><strong>' + amount(item.totalCents) +
    '</strong></div>' + (timing ? '<p class="meta">' + escape(timing) + '</p>' : '') +
    (note ? '<p class="meta">' + escape(note) + '</p>' : '') +
    (kind === 'receipt' ? receiptInvoiceLink(item) : '') +
    (kind === 'invoice' && item.refundedCents > 0 ? '<p class="meta">Refund recorded: ' + amount(item.refundedCents) + '</p>' : '') +
    '<div class="inline">' +
    (pay ? '<a class="button primary" href="' + escape(pay) + '" rel="noreferrer" aria-label="Review invoice ' +
      invoiceNumber + ' on Stripe">Review on Stripe</a>' : '') +
    '<a class="text-link" href="/document/' + escape(encodeURIComponent(item.id)) +
    '">View ' + kind + ' ' + invoiceNumber + '</a></div></li>';
}
function documentList(items, kind, emptyText = 'No ' + kind + 's yet.') {
  return items.length ? '<ul class="rows">' + items.map(item=>invoiceListRow(item,kind)).join('') + '</ul>' : empty(emptyText);
}
function billing() {
  const invoices = data.documents.filter(item=>item.kind==='invoice' && item.status!=='draft');
  const open = invoices.filter(item=>item.status==='sent')
    .sort((a,b)=>(a.due || '9999').localeCompare(b.due || '9999'));
  const history = newest(invoices.filter(item=>item.status!=='sent'));
  const receipts = newest(data.documents.filter(item=>item.kind==='receipt' && item.status!=='draft'));
  return pageTitle('Invoices &amp; receipts', 'See what is due on each invoice. Paying it does not start automatic payments.') +
    '<div class="bill-grid"><section class="card"><p class="eyebrow">Payment requests</p><h2>Open invoices</h2>' + documentList(open, 'invoice', 'No open invoices.') +
    '<h3 class="billing-history-title">Invoice history</h3>' + documentList(history,'invoice','No past invoices yet.') +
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
  view.innerHTML = {overview, requests, appointments, billing, care}[key]();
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
  if (!response.ok) throw Object.assign(new Error(result.error || 'The request did not go through. Please try again.'), {status:response.status});
  return result;
}
async function refresh() {
  const raw = await request('/api/data');
  if (!raw) return;
  const {clients = [], tickets = [], messages = [], appointments = [], documents = [], careReports = []} = raw;
  data = {clients, tickets, messages, appointments, documents, careReports};
  document.querySelector('#workspace-name').textContent = name();
  document.querySelector('#initials').textContent = name().trim().split(/\s+/).slice(0, 2).map((word) => word[0] || '').join('').toUpperCase();
  document.querySelector('.account').hidden = false;
  return true;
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
    render(location.hash.startsWith('#requests/') || location.hash.startsWith('#care/') || location.hash.startsWith('#appointments/'));
  } catch {
    loadingError = true;
    view.innerHTML = empty('Your workspace could not be loaded.') + '<p><button class="button" type="button" id="try-again">Try again</button></p>';
    view.setAttribute('aria-busy', 'false');
  }
}
view.addEventListener('click', async (event) => {
  const checkAppointment=event.target.closest('[data-check-appointment]');
  if (checkAppointment) {
    const draft=appointmentDraft;
    if (!draft || pending || !appointmentRoute()) return;
    pending=true;
    checkAppointment.disabled=true;
    try {
      if (!await refresh()) return;
      const saved=appointmentSaved(draft);
      if (saved) {
        appointmentDraft=null;
        if (appointmentRoute()) {
          history.pushState(null,'',appointmentLink(saved));
          render(true);
          showNotice('Your original meeting request was found. Nothing was submitted again.');
        }
      } else if (appointmentRoute()) {
        render(true);
        view.querySelector('#appointment-recovery-heading')?.focus();
        const conflict=data.appointments.some(item=>item.appointmentReference===draft.reference);
        showNotice(conflict ? 'This reference belongs to a meeting with different details. Check your appointments before sending a separate request.' :
          'No matching meeting request was found. Retry the unchanged request to save it safely.',conflict);
      }
    } catch {
      showNotice('Could not check your appointments. Your original details are still here.',true);
    } finally {
      pending=false;
      checkAppointment.disabled=false;
    }
    return;
  }


  const checkSupport=event.target.closest('[data-check-support]');
  if (checkSupport) {
    const draft=supportDraft;
    if (!draft || pending || !supportRoute()) return;
    pending=true;
    checkSupport.disabled=true;
    try {
      if (!await refresh()) return;
      const saved=supportSaved(draft);
      if (saved) {
        supportDraft=null;
        if (supportRoute()) {
          history.pushState(null,'',ticketLink(saved));
          render(true);
          showNotice('Your original request was found. Nothing was submitted again.');
        }
      } else if (supportRoute()) {
        render(true);
        view.querySelector('#support-recovery-heading')?.focus();
        const conflict=data.tickets.some(t=>t.requestReference===draft.reference);
        showNotice(conflict ? 'This reference belongs to a request with different details. Check your conversations before sending a separate request.' :
          'No matching saved request was found. Retry the unchanged request to save it safely.',conflict);
      }
    } catch {
      showNotice('Could not check your requests. Your original details are still here.',true);
    } finally {
      pending=false;
      checkSupport.disabled=false;
    }
    return;
  }

  const recoveryButton = event.target.closest('[data-refresh-review], [data-use-feedback], [data-dismiss-recovery]');
  if (recoveryButton) {
    const ticket = activeRequest();
    const recovery = ticket && reviewRecoveries.get(ticket.id);
    if (!recovery || pending) return;
    if (recoveryButton.hasAttribute('data-refresh-review')) {
      pending = true;
      recoveryButton.disabled = true;
      try {
        if (!await refresh()) return;
        recovery.needsRefresh = false;
        if (location.hash === ticketLink(ticket)) {
          render(true);
          view.querySelector('#review-recovery-heading')?.focus();
          showNotice('Latest request loaded. No decision was sent.');
        }
      } catch {
        showNotice('Could not load the latest request. Your text is still here; try checking again.', true);
      } finally {
        pending = false;
        recoveryButton.disabled = false;
      }
      return;
    }
    if (recovery.needsRefresh) return;
    if (recoveryButton.hasAttribute('data-use-feedback')) {
      const field = view.querySelector('form[data-action="decideReview"] textarea');
      if (!field || !recovery.feedback) return;
      if (field.value.trim() && field.value !== recovery.feedback) {
        showNotice('Your current feedback already contains text. Copy the earlier feedback manually if needed.', true);
        field.focus();
        return;
      }
      field.value = recovery.feedback;
      field.removeAttribute('aria-invalid');
      view.querySelector('#review-feedback-error').hidden = true;
      reviewRecoveries.delete(ticket.id);
      view.querySelector('.review-recovery')?.remove();
      field.focus();
      showNotice('Feedback copied into the current review. Confirm your decision when you are ready.');
      return;
    }
    reviewRecoveries.delete(ticket.id);
    view.querySelector('.review-recovery')?.remove();
    view.querySelector('h1')?.focus();
    return;
  }
  // A button moves focus without changing the current conversation hash.
  if (event.target.closest('[data-focus-reply]')) {
    view.querySelector('form[data-action="reply"] textarea')?.focus();
    return;
  }
  if (loadingError && event.target.id === 'try-again') {
    loadingError = false;
    view.innerHTML = empty('Loading your workspace…');
    view.setAttribute('aria-busy', 'true');
    start();
  }
});
document.querySelector('.skip').addEventListener('click', (event) => {
  // Keep the active view hash while letting keyboard users jump into the content.
  event.preventDefault();
  document.querySelector('#main').focus();
});
window.addEventListener('hashchange', () => {
  showNotice('');
  render(true);
});
view.addEventListener('input', (event) => {
  if (event.target.matches('form[data-action="decideReview"] textarea[name="feedback"]')) {
    event.target.removeAttribute('aria-invalid');
    view.querySelector('#review-feedback-error').hidden = true;
  }
});
view.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!form.matches('form[data-action]')) return;
  event.preventDefault();
  if (pending) return;
  const action = form.dataset.action;
  const isSupport=action==='newTicket' && Boolean(form.dataset.supportRequest);
  const retrySupport=isSupport && Boolean(form.dataset.supportRecovery);
  const isAppointment=action==='requestAppointment';
  const retryAppointment=isAppointment && Boolean(form.dataset.appointmentRecovery);
  let payload = Object.fromEntries([...new FormData(form)].map(([key, val]) => [key, String(val).trim()]));
  if (retrySupport) {
    if (!supportDraft) return showNotice('Check your requests before sending again.',true);
    payload={...supportDraft.payload};
  }
  if (retryAppointment) {
    if (!appointmentDraft) return showNotice('Check your appointments before sending again.',true);
    payload={...appointmentDraft.payload};
  }
  const button = event.submitter || form.querySelector('button[type="submit"]');
  if (action === 'decideReview') {
    if (!event.submitter || !['approved','changes'].includes(button.value)) {
      showNotice('Choose Approve version or Request changes to record your decision.', true);
      return;
    }
    payload.reviewDecision = button.value;
    const field = form.elements.feedback;
    const error = form.querySelector('#review-feedback-error');
    // Explain the same conditional requirement the server enforces.
    if (payload.reviewDecision === 'changes' && !payload.feedback) {
      field.setAttribute('aria-invalid','true');
      error.hidden = false;
      field.focus();
      return;
    }
    field.removeAttribute('aria-invalid');
    error.hidden = true;
  }
  if ((('title' in payload) && !payload.title) || (('subject' in payload) && !payload.subject) ||
      (('body' in payload) && !payload.body) || (('preferred' in payload) && !payload.preferred)) {
    showNotice('Please fill in the required fields before sending.', true);
    return;
  }
  // A change request is a normal support ticket, not a schedule mutation.
  if (form.dataset.reschedule) {
    const item = selectedReschedule();
    if (!item) return showNotice('This meeting is no longer available here.', true);
    payload.category = 'question';
    payload.subject = ('Change meeting time: ' + item.title).slice(0, 160);
    payload.body = 'Meeting: ' + item.title + '\nCurrent time: ' +
      (confirmedSlot(item) || 'No exact time posted') + '\n\nProposed time(s): ' + payload.body;
  }
  if (form.dataset.careQuestion) {
    const report = selectedCareReport();
    if (!report) return showNotice('This summary is no longer available here.', true);
    const existing = careQuestionDrafts.get(report.id);
    // If a response was lost, keep the exact text and reference for a safe retry.
    const draft = existing || {id:crypto.randomUUID(),body:payload.body};
    if (existing && existing.body!==payload.body) {
      showNotice('Your previous question may already have been saved. Restore the original text to check it, or reload and check the conversations before sending a separate question.', true);
      return;
    }
    careQuestionDrafts.set(report.id,draft);
    payload.careReportId=report.id;
    payload.careQuestionId=draft.id;
  }
  if (isSupport) {
    if (!retrySupport) supportDraft={reference:crypto.randomUUID(),payload:{...payload}};
    payload.requestReference=supportDraft.reference;
  }
  if (isAppointment) {
    if (!retryAppointment) appointmentDraft={reference:crypto.randomUUID(),payload:{...payload}};
    payload.appointmentReference=appointmentDraft.reference;
  }
  if (form.dataset.id) payload.id = form.dataset.id;
  showNotice('');
  pending = true;
  button.disabled = true;
  let saved = false;
  let acceptedSupportTicket;
  let acceptedAppointment;
  try {
    const result = await request('/api/action', { action, ...payload });
    if (!result) return;
    saved = true;
    if (form.dataset.careQuestion) careQuestionDrafts.delete(payload.careReportId);
    if (isSupport) {
      supportDraft=null;
      // The accepted response already proves the exact ticket exists; retain
      // it locally so an unsuccessful refresh cannot invite another send.
      if (result.ticket?.id) {
        data.tickets=[result.ticket,...data.tickets.filter(t=>t.id!==result.ticket.id)];
        acceptedSupportTicket=result.ticket;
      }
    }
    if (isAppointment) {
      appointmentDraft=null;
      if (result.appointment?.id) {
        data.appointments=[result.appointment,...data.appointments.filter(a=>a.id!==result.appointment.id)];
        acceptedAppointment=result.appointment;
      }
    }
    if (action === 'decideReview') reviewRecoveries.delete(payload.id);
    // Clear the form only once the server accepts the action, even if the refresh fails.
    form.reset();
    await refresh();
    if (isSupport && acceptedSupportTicket && supportRoute()) history.pushState(null,'',ticketLink(acceptedSupportTicket));
    if (isAppointment && acceptedAppointment && appointmentRoute()) history.pushState(null,'',appointmentLink(acceptedAppointment));
    if (action === 'newTicket' && !isSupport && result.ticket?.id && (current() === 'requests' || (form.dataset.careQuestion && selectedCareReport()?.id===payload.careReportId)))
      history.pushState(null, '', ticketLink(result.ticket));
    if (isSupport ? (supportRoute() || (result.ticket && location.hash===ticketLink(result.ticket))) :
        isAppointment ? (appointmentRoute() || (result.appointment && location.hash===appointmentLink(result.appointment))) : true) render(true);
    showNotice(isAppointment ? (result.created===false ? 'Opened your original meeting request. Nothing was duplicated.' : 'Appointment requested. It is not booked until Flourish confirms it.') : isSupport ? (result.created===false ? 'Opened your original request. Nothing was duplicated.' : 'Your support request was submitted.') : form.dataset.careQuestion ? (result.created===false ? 'Opened your existing care question. Nothing was duplicated.' : 'Your care question was submitted.') : form.dataset.reschedule ? 'Time-change request sent. Your meeting has not changed.' : { newTicket: 'Your support request was submitted.', decideReview: 'Your review decision was recorded.', reply: 'Your reply was sent.', requestAppointment: 'Appointment requested. Check here for confirmation.' }[action]);
  } catch (err) {
    if (saved && acceptedSupportTicket && supportRoute()) {
      history.pushState(null,'',ticketLink(acceptedSupportTicket));
      render(true);
    }
    if (saved && acceptedAppointment && appointmentRoute()) {
      history.pushState(null,'',appointmentLink(acceptedAppointment));
      render(true);
    }
    // A stale version or uncertain response needs a read-only check, not a
    // blind resend. Explicitly separate old feedback from the new decision.
    const uncertain = err instanceof SyntaxError || err instanceof TypeError || err.status >= 500;
    if (!saved && action === 'decideReview' && (err.status === 409 || uncertain)) {
      reviewRecoveries.set(payload.id,{version:form.dataset.version,feedback:payload.feedback || '',needsRefresh:true,uncertain});
      if (activeRequest()?.id === payload.id) {
        render(true);
        view.querySelector('#review-recovery-heading')?.focus();
      }
      return;
    }
    if (isSupport && !saved) {
      // A definite validation rejection of the initial submission is safe
      // to edit. Once a response was uncertain, keep the reference and
      // original content even if a later attempt is rate-limited or fails.
      if (uncertain || retrySupport || err.status===409) {
        if (supportRoute()) {
          render(true);
          view.querySelector('#support-recovery-heading')?.focus();
          showNotice(err.status===409 ? err.message : 'The portal could not confirm this request. Check for the saved request or retry the unchanged details.',true);
        }
        return;
      }
      supportDraft=null;
    }
    if (isAppointment && !saved) {
      if (uncertain || retryAppointment || err.status===409) {
        if (appointmentRoute()) {
          render(true);
          view.querySelector('#appointment-recovery-heading')?.focus();
          showNotice(err.status===409 ? err.message : 'The portal could not confirm this meeting request. Check for the saved request or retry the unchanged details.',true);
        }
        return;
      }
      appointmentDraft=null;
    }
    if (form.dataset.careQuestion && !saved) {
      if (!uncertain) {
        careQuestionDrafts.delete(payload.careReportId);
        form.elements.body.readOnly=false;
        button.textContent='Send to Flourish';
      }
      else {
        if (selectedCareReport()?.id===payload.careReportId) render(true);
        showNotice('The portal could not confirm whether this question was saved. Retry the same text to open or save the conversation without duplicating it.', true);
        return;
      }
    }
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
