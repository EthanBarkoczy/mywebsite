import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

async function renderOwner(state,hash='#clients/first'){
  const nodes=new Map(),noop=()=>{};
  const app=readFileSync(new URL('../public/owner.js',import.meta.url),'utf8');
  await runInNewContext(app,{
    document:{querySelectorAll:()=>[],addEventListener:noop,querySelector(k){
      if(!nodes.has(k)) nodes.set(k,{addEventListener:noop,setAttribute:noop,focus:noop});
      return nodes.get(k);
    }},
    window:{addEventListener:noop},location:{hash,replace(path){assert.fail(path);}},
    async fetch(url) {
      return {ok:true,status:200,async json(){return url==='/api/me'?{user:{role:'owner',name:'Fixture'}}:state;}};
    },
  });
  return nodes.get('#view').innerHTML;
}

test('client workspace shows the signed agreement and exact deposit step',async()=>{
  const state={
    clients:[{id:'first',name:'Maple Design',status:'active'}],
    documents:[{id:'invoice',kind:'invoice',clientId:'first',agreementId:'paid-agreement',status:'paid',number:'INV-P1',totalCents:1000}],
    agreements:[
      {id:'agreement',clientId:'first',version:'Website v1',signedOn:'2026-01-01',depositCents:10925,reference:'<private-file>'},
      {id:'paid-agreement',clientId:'first',version:'Website v2',depositCents:1000,reference:'Second private file'},
      {id:'no-deposit',clientId:'first',version:'Care agreement',depositCents:0,reference:'Third private file'},
      {id:'unrelated',clientId:'second',version:'Other account version',depositCents:2500}
    ],
  };
  const html=await renderOwner(state);
  assert.match(html,/Record signed agreement/);
  assert.match(html,/Prepare deposit draft/);
  assert.match(html,/Deposit \$109\.25/);
  assert.match(html,/No deposit required/);
  assert.match(html,/Deposit paid/);
  assert.match(html,/#billing\/invoice/);
  assert.match(html,/&lt;private-file&gt;/);
  assert.doesNotMatch(html,/<private-file>|Other account version/);
});

test('kickoff guidance distinguishes an unsent draft, issued invoice, recorded payment and refund',async()=>{
  const client={id:'first',name:'Fictional studio',status:'active'};
  const agreement={id:'a',clientId:'first',version:'Website scope',depositCents:10000};
  const invoice={id:'i',clientId:'first',agreementId:'a',kind:'invoice',number:'INV-FIXTURE',totalCents:10000};
  const html=async (change, agreements=[agreement],status='active')=>renderOwner({
    clients:[{...client,status}],agreements,
    documents:change?[{...invoice,...change}]:[{...invoice,clientId:'other',status:'paid'}],
    tasks:[{id:'task',clientId:'first',title:'Collect copy',status:'todo'}]
  });
  const cases=[
    [undefined,/Prepare the agreed deposit draft/],
    [{status:'draft'},/Review the unsent deposit draft/],
    [{status:'sent'},/payment is not recorded/],
    [{status:'paid'},/agreed deposit is recorded as paid/],
    [{status:'paid',refundedCents:500},/Review the deposit before kickoff/],
    [{status:'sent',deliveryHold:true},/Review the deposit before kickoff/],
    [{status:'sent',voidRequest:{pending:true}},/Review the deposit before kickoff/],
    [{status:'void'},/Review the deposit before kickoff/],
    [{status:'paid',totalCents:100},/Review the deposit before kickoff/],
  ];
  for (const [input,expected] of cases) {
    const result=await html(input);
    assert.match(result,expected);
    if (input?.status!=='paid' || input?.refundedCents || input?.totalCents)
      assert.doesNotMatch(result,/Open website checklist/);
  }
  assert.match(await html(undefined,[]),/Record the signed agreement/);
  assert.match(await html(undefined,[{...agreement,depositCents:0}]),/does not require a deposit/);
  assert.match(await html({status:'paid'},[agreement],'paused'),/Client is paused/);
  assert.match(await html({status:'paid'},[agreement,{...agreement,id:'b',depositCents:0}]),/Check which agreement applies/);
});

test('website checklist suggests an unfinished dated task for this client only',async()=>{
  const clients=[{id:'first',name:'Sample studio',status:'active'}];
  const tasks=[
    {id:'another',clientId:'other',title:'Other client task',status:'doing',due:'2026-12-01'},
    {id:'done',clientId:'first',title:'Completed task',status:'done',due:'2026-12-01'},
    {id:'undated',clientId:'first',title:'Undated task',status:'doing'},
    {id:'dated',clientId:'first',title:'<Review> first page',status:'todo',due:'2026-12-19'},
    {id:'later',clientId:'first',title:'Later task',status:'doing',due:'2026-12-22'},
  ];
  const output=await renderOwner({clients,tasks});
  assert.match(output,/aria-label="Suggested next checklist task">\s*<div>.*<h3>&lt;Review&gt; first page<\/h3>/);
  assert.match(output,/data-command="focusChecklistTask" data-id="dated"/);
  assert.doesNotMatch(output,/Other client task/);
  const complete=await renderOwner({clients,tasks:tasks.slice(0,2)});
  assert.match(complete,/All current tasks are complete/);
  assert.match(complete,/Add follow-up task/);
  assert.doesNotMatch(complete,/Suggested next checklist task/);
});

test('Today guides active launch projects to their exact prerequisite and leaves other work visible',async()=>{
  const clients=[
    {id:'first',name:'Fictional launch',status:'active'},
    {id:'other',name:'Existing care',status:'active'},
    {id:'paused',name:'Paused business',status:'paused'},
  ];
  const tasks=[
    {id:'launch1',clientId:'first',checklist:'launch',title:'Launch assets',status:'todo'},
    {id:'launch2',clientId:'first',checklist:'launch',title:'Current launch task',status:'doing'},
    {id:'launch3',clientId:'first',checklist:'launch',title:'Due launch task',status:'todo',due:'2025-01-01'},
    {id:'care1',clientId:'other',checklist:'care',title:'Care work',status:'todo'},
    {id:'paused1',clientId:'paused',checklist:'launch',title:'Paused task',status:'todo'},
  ];
  const data={clients,tasks,agreements:[],documents:[]};
  const today=()=>renderOwner(data,'#overview');
  const launch=()=>renderOwner(data,'#clients/first/kickoff');
  let output=await today();
  assert.match(output,/Fictional launch · Website launch/);
  assert.match(output,/href="#clients\/first\/kickoff">Record the signed agreement/);
  assert.match(output,/Current launch task/);
  assert.match(output,/Due launch task/);
  assert.match(output,/Care work/);
  assert.doesNotMatch(output,/Launch assets|Existing care · Website launch|Paused business · Website launch/);
  assert.match(await launch(),/id="kickoff-heading" tabindex="-1">Record the signed agreement/);
  data.agreements.push({id:'agreement',clientId:'first',version:'Fictional signed agreement',depositCents:1000});
  assert.match(await today(),/Prepare the agreed deposit draft/);
  const doc={id:'invoice',clientId:'first',agreementId:'agreement',kind:'invoice',status:'draft',totalCents:1000,number:'INV-FICTIONAL'};
  data.documents.push(doc);
  assert.match(await today(),/Review the unsent deposit draft/);
  doc.status='sent';doc.due='2099-01-01';
  output=await today();
  assert.match(output,/Waiting on launch deposits · 1/);
  assert.match(output,/Wait for the deposit/);
  doc.due='2025-01-01';
  output=await today();
  assert.match(output,/Review overdue deposit/);
  assert.doesNotMatch(output,/Review overdue invoice|Waiting on launch deposits/);
  doc.deliveryHold=true;
  output=await today();
  assert.match(output,/Check email delivery/);
  assert.doesNotMatch(output,/Fictional launch · Website launch/);
  doc.deliveryHold=false;doc.status='paid';
  output=await today();
  assert.doesNotMatch(output,/Fictional launch · Website launch/);
  assert.match(output,/Launch assets/);
  doc.refundedCents=1;
  assert.match(await today(),/Review the deposit before kickoff/);
  doc.refundedCents=0;
  data.agreements[0].depositCents=0;
  assert.doesNotMatch(await today(),/Fictional launch · Website launch/);
  data.agreements[0].depositCents=1000;
  data.careCloseouts=[{id:'closeout',clientId:'first',noticeOn:'2025-01-01',paidThrough:'2099-01-01'}];
  output=await today();
  assert.match(output,/Care closeout/);
  assert.doesNotMatch(output,/Fictional launch · Website launch/);
});
