'use strict';

const $ = id => document.getElementById(id);
const stateKey = 'cortelis-hedge-appointment-demo-v1';
const zone = 'America/Denver';
const statuses = { pending:'Pending', confirmed:'Confirmed', declined:'Declined', cancelled:'Cancelled' };
const dayFormat = new Intl.DateTimeFormat('en-US', {weekday:'short', month:'short', day:'numeric', timeZone:'UTC'});
const denverDate = new Intl.DateTimeFormat('en-CA', {year:'numeric', month:'2-digit', day:'2-digit', timeZone:zone});
const toDate = date => new Date(date + 'T12:00:00Z');
const dayName = date => dayFormat.format(toDate(date));
const clock = time => {
  const [h,m] = time.split(':').map(Number);
  return (h % 12 || 12) + ':' + String(m).padStart(2,'0') + (h < 12 ? ' am' : ' pm');
};
const options = (select, values, label) => select.replaceChildren(...values.map(value => new Option(label(value),value)));
const setText = (id, value) => { if ($(id)) $(id).textContent = value; };
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const active = row => row.status === 'pending' || row.status === 'confirmed';
const keyFor = (date,time) => date + 'T' + time;

function businessDates() {
  const parts = Object.fromEntries(denverDate.formatToParts().map(x => [x.type,x.value]));
  const start = toDate(parts.year + '-' + parts.month + '-' + parts.day);
  const result = [];
  for (let i=1;i<=28;i++) {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate()+i);
    if (date.getUTCDay() >= 1 && date.getUTCDay() <= 5) result.push(date.toISOString().slice(0,10));
  }
  return result;
}

function hours(date) {
  const weekday = toDate(date).getUTCDay();
  if (!(weekday >= 1 && weekday <= 5)) return [];
  const closing = weekday === 5 ? 15 : 17;
  return Array.from({length: (closing-10)*2}, (_,i) =>
    String(10+Math.floor(i/2)).padStart(2,'0') + (i%2 ? ':30' : ':00'));
}

function freshState() {
  const dates = businessDates();
  return {latest:null, blocked:[], requests:[
    {id:'sample-a',date:dates[0],time:'11:00',purpose:'Selling bullion',name:'Jordan Ellis',email:'jordan@example.com',note:'I have a few silver rounds to ask about.',ownerNote:'',status:'pending',sample:true},
    {id:'sample-b',date:dates[1],time:'13:30',purpose:'Buying bullion',name:'Morgan Chen',email:'morgan@example.com',note:'Interested in seeing gold coins.',ownerNote:'Ask which sizes they are interested in.',status:'confirmed',sample:true}
  ]};
}

function readState() {
  const raw = localStorage.getItem(stateKey);
  if (raw === null) {
    const initial = freshState();
    localStorage.setItem(stateKey,JSON.stringify(initial));
    return initial;
  }
  return JSON.parse(raw);
}
function saveState(data) { localStorage.setItem(stateKey,JSON.stringify(data)); }
function available(data,date,exclude) {
  return hours(date).filter(time =>
    !data.blocked.some(slot => slot === keyFor(date,time)) &&
    !data.requests.some(row => row.id !== exclude && active(row) && row.date === date && row.time === time));
}
function updateTimes(dateSelect,timeSelect,data,exclude,prefer) {
  const times=available(data,dateSelect.value,exclude);
  options(timeSelect,times.length ? times : [''], time => time ? clock(time) : 'No available times');
  if (prefer && times.includes(prefer)) timeSelect.value=prefer;
  timeSelect.disabled = !times.length;
  return times.length > 0;
}
function appError(id) { setText(id,'Browser storage is unavailable. Enable site storage to use the demo. No request was sent.'); }

function setupBooking() {
  const date=$('book-date'), time=$('book-time'), form=$('booking-form');
  const send=form.querySelector('button[type=submit]');
  function refresh() {
    try {
      const data=readState();
      const dateChoices=businessDates();
      const lastDate=date.value, lastTime=time.value;
      options(date,dateChoices,dayName);
      if (dateChoices.includes(lastDate)) date.value=lastDate;
      send.disabled=!updateTimes(date,time,data,undefined,lastTime);
      const request=data.requests.find(row=>row.id===data.latest);
      $('receipt').hidden=!request;
      if (request) setText('receipt-content', statuses[request.status] + ' · ' + dayName(request.date) + ' at ' + clock(request.time) + ' Mountain');
      $('booking-fields').disabled=false;
    } catch { appError('booking-status'); }
  }
  date.addEventListener('change',refresh);
  $('fill-demo').addEventListener('click', () => {
    $('book-name').value='Taylor Reed'; $('book-email').value='taylor@example.com';
    $('book-purpose').value='Selling bullion'; $('book-note').value='I would like to ask about a few silver rounds.';
  });
  form.addEventListener('submit',event=>{
    event.preventDefault();
    try {
      const data=readState();
      if (!businessDates().includes(date.value) || !available(data,date.value).includes(time.value)) {
        setText('booking-status','That time is no longer available. Please choose another.'); refresh(); return;
      }
      const name=$('book-name').value.trim();
      if (!name) { $('book-name').focus(); setText('booking-status','Enter a sample name first.'); return; }
      const id=crypto.randomUUID();
      data.requests.unshift({id,date:date.value,time:time.value,purpose:$('book-purpose').value,
        name,email:$('book-email').value.trim(),note:$('book-note').value.trim(),ownerNote:'',status:'pending',sample:false});
      data.latest=id;
      saveState(data);
      form.reset(); refresh();
      setText('booking-status','Demo request saved. Open the dashboard to review it. Nothing was sent.');
    } catch { appError('booking-status'); }
  });
  window.addEventListener('storage',event => { if (event.key === stateKey || event.key === null) refresh(); });
  window.addEventListener('pageshow',refresh);
  refresh();
}

function setupOwner() {
  const list=$('request-list'), blocked=$('blocked-list'), filter=$('status-filter'), blockDate=$('block-date'), blockTime=$('block-time');
  const blockSubmit=$('block-form').querySelector('button');
  const report=(text,target) => {
    setText('owner-status',text);
    if (target) {
      const card=[...list.children].find(node=>node.dataset.id===target);
      (card?.querySelector('summary') || $('status-filter')).focus();
    }
  };
  function mutate(id, change, message) {
    try {
      const data=readState(), row=data.requests.find(item=>item.id===id);
      if (!row || !change(row,data)) { report('That update is no longer available. Refresh and try again.',id); return; }
      saveState(data); refresh(id); report(message,id);
    } catch { appError('owner-status'); }
  }
  function cardFor(row, data, openId) {
    const card=el('details','request'); card.dataset.id=row.id; card.open=row.id===openId;
    const summary=el('summary','request-summary');
    const title=el('span','request-title');
    title.append(el('strong','',row.name),el('span','muted',dayName(row.date)+' · '+clock(row.time)+' Mountain · '+row.purpose));
    summary.append(title,el('span','pill '+row.status,statuses[row.status]));
    const body=el('div','request-body');
    const contact=el('p',''); contact.append(el('strong','','Email: '),document.createTextNode(row.email + (row.sample ? ' (sample record)' : '')));
    const note=el('p',''); note.append(el('strong','','Customer note: '), document.createTextNode(row.note || 'None'));
    body.append(contact,note);
    const noteForm=el('form','editor'), noteLabel=el('label','','Internal note'), noteInput=el('textarea');
    noteInput.value=row.ownerNote; noteInput.rows=2; noteInput.maxLength=500; noteLabel.append(noteInput);
    const noteSave=el('button','plain','Save internal note'); noteSave.type='submit';
    noteForm.append(noteLabel,noteSave);
    noteForm.addEventListener('submit', e=>{
      e.preventDefault();
      mutate(row.id, fresh=>{ fresh.ownerNote=noteInput.value.trim();return true; },'Internal note saved.');
    });
    body.append(noteForm);
    if (active(row)) {
      const actions=el('div','form-actions');
      const addAction = (label,next) => {
        const button=el('button',next==='confirmed'?'button':'plain',label); button.type='button';
        button.addEventListener('click',()=>mutate(row.id,fresh=>{
          if (!active(fresh) || fresh.status!==row.status) return false;
          fresh.status=next;return true;
        },statuses[next]+'. No notification was sent.'));
        actions.append(button);
      };
      if (row.status==='pending') { addAction('Confirm request','confirmed'); addAction('Decline request','declined'); }
      else addAction('Cancel appointment','cancelled');
      body.append(actions);
      const move=el('details','move'); move.append(el('summary','','Reschedule'));
      const moveForm=el('form','editor'), fields=el('div','field-grid'), d=el('select'), t=el('select');
      const l1=el('label','','New day'), l2=el('label','','New time (Mountain)');
      l1.append(d); l2.append(t); fields.append(l1,l2);
      options(d,businessDates(),dayName);
      if (businessDates().includes(row.date)) d.value=row.date;
      const msg=el('p','notice'); msg.setAttribute('role','status');
      const apply=el('button','plain','Save new time'); apply.type='submit';
      apply.disabled=!updateTimes(d,t,data,row.id,row.time);
      d.addEventListener('change',()=>{ apply.disabled=!updateTimes(d,t,readState(),row.id); });
      moveForm.append(fields,apply,msg);
      moveForm.addEventListener('submit', e=>{
        e.preventDefault();
        if (d.value===row.date && t.value===row.time) { msg.textContent='Choose a different day or time first.'; return; }
        mutate(row.id,(fresh,latest)=>{
          if (!active(fresh) || !businessDates().includes(d.value) || !available(latest,d.value,fresh.id).includes(t.value)) return false;
          fresh.date=d.value;fresh.time=t.value;return true;
        },'Appointment time updated. No notification was sent.');
      });
      move.append(moveForm); body.append(move);
    }
    card.append(summary,body); return card;
  }
  function refresh(openId) {
    try {
      const data=readState();
      setText('pending-count',data.requests.filter(r=>r.status==='pending').length);
      setText('confirmed-count',data.requests.filter(r=>r.status==='confirmed').length);
      setText('blocked-count',data.blocked.length);
      const items=data.requests.filter(row=>filter.value==='all'||row.status===filter.value);
      list.replaceChildren(...items.map(row=>cardFor(row,data,openId)));
      if (!items.length) list.append(el('p','empty','No appointments match this filter.'));
      const dateOptions=businessDates(), oldDate=blockDate.value, oldTime=blockTime.value;
      options(blockDate,dateOptions,dayName); if(dateOptions.includes(oldDate)) blockDate.value=oldDate;
      blockSubmit.disabled=!updateTimes(blockDate,blockTime,data,undefined,oldTime);
      $('block-fields').disabled=false;
      blocked.replaceChildren();
      if (data.blocked.length) blocked.append(el('h3','','Blocked times'));
      for (const slot of [...data.blocked].sort()) {
        const [date,time]=slot.split('T');
        const item=el('div','blocked-item'), button=el('button','plain','Unblock');
        button.type='button';button.setAttribute('aria-label','Unblock '+dayName(date)+' at '+clock(time));
        button.addEventListener('click',()=>{
          try {
            const current=readState();current.blocked=current.blocked.filter(x=>x!==slot);saveState(current);
            refresh();blockDate.focus();report('Time reopened in the customer demo.');
          } catch { appError('owner-status'); }
        });
        item.append(el('span','',dayName(date)+' · '+clock(time)),button);blocked.append(item);
      }
    } catch { appError('owner-status'); }
  }
  filter.addEventListener('change',()=>refresh());
  blockDate.addEventListener('change',()=> {
    try { blockSubmit.disabled=!updateTimes(blockDate,blockTime,readState()); }
    catch { appError('owner-status'); }
  });
  $('block-form').addEventListener('submit',e=>{
    e.preventDefault();
    try {
      const data=readState();
      if (!businessDates().includes(blockDate.value) || !available(data,blockDate.value).includes(blockTime.value)) {
        report('That time is already booked or blocked.');refresh();return;
      }
      data.blocked.push(keyFor(blockDate.value,blockTime.value));saveState(data);refresh();
      report('Time blocked and removed from the customer demo.');
    } catch { appError('owner-status'); }
  });
  window.addEventListener('storage',event=>{ if(event.key===stateKey || event.key===null) refresh(); });
  window.addEventListener('pageshow',()=>refresh());
  refresh();
}

if (document.body.dataset.page === 'booking') setupBooking();
if (document.body.dataset.page === 'owner') setupOwner();
