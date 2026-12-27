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

test('current review is guided before history and distinguishes feedback, approval and publication',async()=>{
  const view={addEventListener(){},setAttribute(){},querySelector(){}};
  const generic={addEventListener(){}};
  const location={hash:'#overview',replace(path){assert.fail(path);}};
  const ticket={id:'review',subject:'Sample preview',body:'Original request',status:'review',
    review:{id:'v2',version:2,url:'https://preview.example.test/',summary:'Current <summary>'}};
  const data={tickets:[ticket],messages:[
    {ticketId:'review',reviewId:'v1',reviewVersion:1,reviewDecision:'approved',authorRole:'client',body:'Old approval'},
    {ticketId:'review',reviewId:'v2',reviewDecision:'approved',authorRole:'owner',internal:true,body:'Private internal'},
    {ticketId:'other',reviewId:'v2',reviewDecision:'approved',authorRole:'client',body:'Different client note'},
  ]};
  const requests=[];
  const sandbox={URL,location,window:{addEventListener(){}},document:{
    querySelector(sel){return sel==='#view'?view:generic;},querySelectorAll(){return [];},
  },async fetch(path,options){
    requests.push({path,method:options?.method});
    return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'client',name:'Fixture'}}:data;}};
  }};
  await runInNewContext(app,sandbox);
  const render=()=>{runInNewContext('render()',sandbox);return view.innerHTML;};
  assert.match(view.innerHTML,/Review the current version/);
  location.hash='#requests/review';
  let markup=render();
  assert.match(markup,/Review version 2[\s\S]*Current &lt;summary&gt;[\s\S]*Open preview[\s\S]*Conversation[\s\S]*Old approval/);
  assert.match(markup,/name="reviewId" value="v2"/);
  assert.match(markup,/Optional for approval; required when requesting changes/);
  assert.match(markup,/does not publish the site, approve extra fees, or make a payment/);
  assert.doesNotMatch(markup,/Private internal|Different client note|Current <summary>/);
  data.messages.push({ticketId:'review',reviewId:'v2',reviewVersion:2,reviewDecision:'changes',authorRole:'client',body:'Change the color'});
  markup=render();
  assert.match(markup,/Changes requested for version 2/);
  assert.doesNotMatch(markup,/data-action="decideReview"/);
  ticket.review={id:'v3',version:3,url:'https://preview.example.test/new'};
  assert.match(render(),/Review version 3/);
  data.messages.push({ticketId:'review',reviewId:'v3',reviewVersion:3,reviewDecision:'approved',authorRole:'client',body:'Approved'});
  markup=render();
  assert.match(markup,/Version 3 approved[\s\S]*publication separately/);
  assert.doesNotMatch(markup,/data-action="decideReview"|Open live page/);
  ticket.status='published';ticket.publication={summary:'Live <page>',url:'https://example.test/'};
  markup=render();
  assert.match(markup,/Website change published[\s\S]*Live &lt;page&gt;[\s\S]*Open live page/);
  assert.doesNotMatch(markup,/data-action="reply"|data-action="decideReview"/);
  ticket.publication.url='javascript:alert(1)';
  assert.doesNotMatch(render(),/Open live page|javascript:/);
  ticket.status='review';ticket.review={id:'v4',version:4,url:'javascript:alert(1)'};
  markup=render();
  assert.match(markup,/Preview link unavailable[\s\S]*data-focus-reply/);
  assert.doesNotMatch(markup,/data-action="decideReview"|javascript:/);
  location.hash='#overview';
  assert.match(render(),/Ask for a working preview/);
  assert.ok(requests.every(r=>!r.method));
});

test('review recovery keeps feedback scoped, does not reselect a decision, and blocks the stale review',async()=>{
  const view={addEventListener(){},setAttribute(){},querySelector(){}};
  const generic={addEventListener(){}};
  const location={hash:'#requests/review',replace(path){assert.fail(path);}};
  const ticket={id:'review',subject:'Sample preview',body:'Original request',status:'review',
    review:{id:'v1',version:1,url:'https://preview.example.test/'}};
  const data={tickets:[ticket,{id:'other',subject:'Other request',status:'review',review:{id:'other-v1',version:1,url:'https://other.example.test/'}}],messages:[]};
  const requests=[];
  const sandbox={URL,location,window:{addEventListener(){}},document:{
    querySelector(sel){return sel==='#view'?view:generic;},querySelectorAll(){return [];},
  },async fetch(path,options){
    requests.push({path,method:options?.method});
    return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'client',name:'Fixture'}}:data;}};
  }};
  await runInNewContext(app,sandbox);
  const render=()=>{runInNewContext('render()',sandbox);return view.innerHTML;};
  runInNewContext("reviewRecoveries.set('review',{version:1,feedback:'Previously typed <text>',needsRefresh:true,uncertain:false})",sandbox);
  let markup=render();
  assert.match(markup,/Check the latest review/);
  assert.match(markup,/Your decision was not accepted/);
  assert.match(markup,/Previously typed &lt;text&gt;/);
  assert.match(markup,/data-refresh-review/);
  assert.doesNotMatch(markup,/data-action="decideReview"|data-use-feedback|Previously typed <text>/);
  location.hash='#requests/other';
  markup=render();
  assert.doesNotMatch(markup,/Previously typed|Review recovery/);
  location.hash='#requests/review';
  ticket.review={id:'v2',version:2,url:'https://preview.example.test/new'};
  runInNewContext("reviewRecoveries.get('review').needsRefresh=false",sandbox);
  markup=render();
  assert.match(markup,/Latest request loaded[\s\S]*No decision was re-sent/);
  assert.match(markup,/data-use-feedback[\s\S]*Review version 2/);
  assert.match(markup,/name="reviewId" value="v2"/);
  assert.match(markup,/name="feedback"[^>]*><\/textarea>/);
  data.messages.push({ticketId:ticket.id,reviewId:'v2',reviewDecision:'approved',authorRole:'client'});
  markup=render();
  assert.match(markup,/Version 2 approved/);
  assert.doesNotMatch(markup,/data-use-feedback|data-action="decideReview"/);
  runInNewContext("reviewRecoveries.get('review').uncertain=true; reviewRecoveries.get('review').needsRefresh=true",sandbox);
  assert.match(render(),/could not confirm whether your decision was saved/);
  assert.ok(requests.every(r=>!r.method));
});
