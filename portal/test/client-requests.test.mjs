import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../public/client.js',import.meta.url),'utf8');
test('request links show one client conversation without the intake form',async()=>{
  const view={addEventListener(){},setAttribute(){},querySelector(){}};
  const generic={addEventListener(){}};
  const location={hash:'#requests',replace(path){assert.fail(path);}};
  const data={
    tickets:[
      {id:'one/2',subject:'Update <hours>',body:'Client-visible details',status:'waiting'},
      {id:'two',subject:'Another request',body:'Another body',status:'open'},
    ],
    messages:[
      {ticketId:'one/2',body:'Visible reply'},
      {ticketId:'one/2',body:'Private owner note',internal:true},
    ],
  };
  const sandbox={URL,location,window:{addEventListener(){}},document:{
    querySelector(sel){return sel==='#view'?view:generic;},querySelectorAll(){return [];},
  },async fetch(path){
    return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'client',name:'Fixture'}}:data;}};
  }};
  await runInNewContext(app,sandbox);
  const markup=()=>view.innerHTML;
  assert.match(markup(),/href="#requests\/one%2F2"/);
  assert.match(markup(),/data-action="newTicket"/);
  assert.doesNotMatch(markup(),/Client-visible details/);
  location.hash='#requests/one%2F2';
  runInNewContext('render()',sandbox);
  assert.match(markup(),/<h1>Update &lt;hours&gt;<\/h1>/);
  assert.match(markup(),/Waiting on you/);
  assert.match(markup(),/Client-visible details[\s\S]*Visible reply/);
  assert.match(markup(),/data-action="reply"/);
  assert.doesNotMatch(markup(),/Private owner note|Another request|data-action="newTicket"/);
  location.hash='#requests/not-visible';
  runInNewContext('render()',sandbox);
  assert.match(markup(),/Request unavailable/);
  assert.doesNotMatch(markup(),/not-visible|Visible reply|Another request/);
});

test('clients can request a different time only from a visible confirmed appointment',async()=>{
  const view={addEventListener(){},setAttribute(){},querySelector(){}};
  const generic={addEventListener(){}};
  const location={hash:'#appointments',replace(path){assert.fail(path);}};
  const data={appointments:[
    {id:'booked',title:'Review <homepage>',status:'confirmed',meetingDate:'2027-01-04',meetingTime:'14:30',meetingDetails:'Private call details'},
    {id:'pending',title:'Waiting meeting',status:'requested'},
    {id:'canceled',title:'Canceled meeting',status:'canceled'},
  ]};
  const sandbox={URL,location,window:{addEventListener(){}},document:{
    querySelector(sel){return sel==='#view'?view:generic;},querySelectorAll(){return [];},
  },async fetch(path){
    return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'client',name:'Fixture'}}:data;}};
  }};
  await runInNewContext(app,sandbox);
  const markup=()=>view.innerHTML;
  assert.match(markup(),/href="#requests\/reschedule\/booked"/);
  assert.doesNotMatch(markup(),/reschedule\/(?:pending|canceled)/);
  location.hash='#requests/reschedule/booked';
  runInNewContext('render()',sandbox);
  assert.match(markup(),/Review &lt;homepage&gt;/);
  assert.match(markup(),/2:30 p\.m\. Mountain Time/);
  assert.match(markup(),/Your existing meeting stays in place/);
  assert.doesNotMatch(markup(),/Private call details/);
  for(const id of ['pending','canceled','unavailable']){
    location.hash='#requests/reschedule/'+id;
    runInNewContext('render()',sandbox);
    assert.match(markup(),/Meeting unavailable/);
    assert.doesNotMatch(markup(),/data-reschedule|Review &lt;homepage&gt;/);
  }
});
