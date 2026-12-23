import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const app=readFileSync(new URL('../public/owner.js',import.meta.url),'utf8');

async function fixture() {
  const nodes=new Map(), noop=()=>{}, requests=[];
  const data={
    clients:[{id:'first',name:'Sample studio',status:'active',plan:'Care'},{id:'second',name:'Other business',status:'active'}],
    careCloseouts:[{id:'notice',clientId:'first',noticeOn:'2025-01-01',paidThrough:'2025-02-01'}],
    tasks:[],documents:[],
  };
  const sandbox={
    document:{addEventListener:noop,querySelectorAll:()=>[],querySelector(sel){
      if(!nodes.has(sel))nodes.set(sel,{addEventListener:noop,setAttribute:noop});
      return nodes.get(sel);
    }},
    window:{addEventListener:noop},location:{hash:'#clients/first',replace(path){assert.fail(path);}},
    async fetch(path,options){
      requests.push({path,method:options?.method});
      return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'owner'}}:data;}};
    },
  };
  await runInNewContext(app,sandbox);
  return {data,sandbox,requests,markup:()=>nodes.get('#view').innerHTML,
    reload:()=>runInNewContext('load().then(render)',sandbox)};
}

test('care closeout recommends renewal, handoff, billing, then access without automatic changes',async()=>{
  const f=await fixture(), x=f.data.careCloseouts[0];
  assert.match(f.markup(),/Verify that renewal will stop/);
  x.renewal={method:'manualDisabled',reference:'Sample check'};
  await f.reload();
  assert.match(f.markup(),/Prepare the website handoff/);
  f.data.tasks.push({id:'handoff',clientId:'first',sourceCareCloseoutId:'notice',title:'Private handoff',status:'todo'});
  await f.reload();
  assert.match(f.markup(),/Complete the handoff task/);
  assert.match(f.markup(),/data-command="focusChecklistTask" data-id="handoff"/);
  f.data.tasks[0].status='done';
  f.data.documents.push(
    {id:'other',number:'OTHER-INVOICE',clientId:'second',kind:'invoice',status:'sent'},
    {id:'open',number:'INV-OPEN',clientId:'first',kind:'invoice',status:'sent'},
    {id:'draft',number:'RECEIPT-DRAFT',clientId:'first',kind:'receipt',status:'draft'},
  );
  await f.reload();
  assert.match(f.markup(),/Review remaining billing documents/);
  assert.match(f.markup(),/href="#billing\/open"/);
  assert.match(f.markup(),/href="#billing\/draft"/);
  assert.doesNotMatch(f.markup(),/OTHER-INVOICE|#billing\/other/);
  f.data.documents[1].status='paid'; f.data.documents[2].status='sent';
  await f.reload();
  assert.match(f.markup(),/Review final portal access/);
  assert.match(f.markup(),/data-command="focusPortalAccess" data-id="first"/);
  assert.equal(f.data.clients[0].status,'active');
  f.data.clients[0].status='paused';
  await f.reload();
  assert.match(f.markup(),/Portal access is paused/);
  assert.ok(f.requests.every(r=>!r.method));
});

test('the last paid day is included; paused access is flagged while care is still paid',async()=>{
  const f=await fixture();
  const guide=(status,date)=>runInNewContext(`closeoutNext({id:'sample',status:${JSON.stringify(status)}},
    {paidThrough:'2026-12-23',renewal:{}},{id:'handoff',status:'done'},[],${JSON.stringify(date)})`,f.sandbox);
  assert.equal(guide('active','2026-12-23').step,'wait');
  assert.equal(guide('active','2026-12-22').step,'wait');
  assert.equal(guide('active','2026-12-24').step,'access');
  assert.match(guide('paused','2026-12-23').title,/Review access during paid care/);
});
