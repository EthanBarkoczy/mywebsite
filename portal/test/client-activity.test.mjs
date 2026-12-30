import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../public/owner.js',import.meta.url),'utf8');
test('owner client activity groups exact assigned records, including history and return paths, without writes',async()=>{
  const nodes=new Map(), noop=()=>{}, requests=[];
  const data={
    clients:[{id:'one',name:'Sample & Co',status:'active'},{id:'two',name:'Unrelated',status:'active'}],
    tickets:[
      {id:'open',clientId:'one',subject:'Spring hours',status:'open',source:'portal'},
      {id:'closed',clientId:'one',subject:'Old page',status:'closed',source:'portal'},
      {id:'private',clientId:'one',subject:'Private intake',status:'open',source:'email',manualInquiry:true},
      {id:'other',clientId:'two',subject:'OTHER-TICKET',status:'open',source:'portal'},
      {id:'none',subject:'UNASSIGNED',status:'open',source:'email'}
    ],
    appointments:[
      {id:'requested',clientId:'one',title:'Requested review',status:'requested',preferred:'Friday morning'},
      {id:'past',clientId:'one',title:'Old meeting',status:'confirmed',meetingDate:'2020-01-01',meetingTime:'10:00'},
      {id:'future',clientId:'one',title:'Upcoming meeting',status:'confirmed',meetingDate:'2099-01-01',meetingTime:'14:30'},
      {id:'other-appt',clientId:'two',title:'OTHER-MEETING',status:'requested'}
    ],
    documents:[
      {id:'paid',clientId:'one',kind:'invoice',number:'PAID-001',status:'paid',totalCents:10000},
      {id:'due',clientId:'one',kind:'invoice',number:'OPEN-001',status:'sent',due:'2020-01-01',totalCents:12500},
      {id:'receipt',clientId:'one',kind:'receipt',number:'REC-001',status:'draft',totalCents:10000},
      {id:'hold',clientId:'one',kind:'receipt',number:'REC-002',status:'sent',deliveryHold:true,totalCents:10000},
      {id:'other-doc',clientId:'two',kind:'invoice',number:'OTHER-INVOICE',status:'draft',totalCents:9900}
    ]
  };
  const sandbox={
    document:{addEventListener:noop,querySelectorAll:()=>[],querySelector(sel){
      if(!nodes.has(sel))nodes.set(sel,{addEventListener:noop,setAttribute:noop,focus:noop});
      return nodes.get(sel);
    }},
    window:{addEventListener:noop},location:{hash:'#clients/one/activity',replace(path){assert.fail(path);}},
    async fetch(path,options){
      requests.push({path,method:options?.method});
      return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'owner'}}:data;}};
    },
  };
  await runInNewContext(app,sandbox);
  const markup=()=>nodes.get('#view').innerHTML;
  const go=hash=>{sandbox.location.hash=hash;runInNewContext('render()',sandbox);return markup();};
  assert.match(markup(),/Support requests <span class="meta">· 1 current/);
  assert.match(markup(),/Appointments <span class="meta">· 2 current/);
  assert.match(markup(),/Invoices and receipts <span class="meta">· 3 current/);
  assert.match(markup(),/Past support requests · 1[\s\S]*#inbox\/closed/);
  assert.match(markup(),/Past appointments · 1[\s\S]*#appointments\/past/);
  assert.match(markup(),/Past invoices and receipts · 1[\s\S]*#billing\/paid/);
  assert.match(markup(),/Private draft/);
  assert.match(markup(),/Check email delivery/);
  assert.match(markup(),/Overdue/);
  assert.equal((markup().match(/Private intake/g)||[]).length,1);
  assert.doesNotMatch(markup(),/OTHER-TICKET|OTHER-MEETING|OTHER-INVOICE|UNASSIGNED/);
  assert.match(go('#inbox/closed'),/selected-ticket-heading[^>]*>Old page/);
  assert.match(markup(),/#clients\/one\/activity">← Back to Sample &amp; Co activity/);
  assert.match(go('#inbox/missing'),/Request unavailable/);
  assert.doesNotMatch(markup(),/id="reply-form"/);
  assert.match(go('#appointments/requested'),/#clients\/one\/activity/);
  assert.doesNotMatch(markup(),/OTHER-MEETING|Old meeting/);
  assert.match(go('#billing/due'),/#clients\/one\/activity/);
  assert.doesNotMatch(markup(),/OTHER-INVOICE|PAID-001/);
  assert.match(go('#clients/two/activity'),/OTHER-TICKET/);
  assert.doesNotMatch(markup(),/Spring hours|OPEN-001|Requested review/);
  assert.ok(requests.every(r=>!r.method));
});
