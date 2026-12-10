import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const app = readFileSync(new URL('../public/owner.js',import.meta.url),'utf8');

for (const available of [true,false]) test('owner Billing renders the Stripe check only when available: '+available,async () => {
  const requests = [];
  const nodes = new Map();
  const noop = () => {};
  const sandbox = {
    document:{
      addEventListener:noop, querySelectorAll:()=>[],
      querySelector(sel) {
        if (!nodes.has(sel)) nodes.set(sel,{addEventListener:noop,setAttribute:noop});
        return nodes.get(sel);
      },
    },
    window:{addEventListener:noop},location:{hash:'#billing',replace(path){assert.fail(path);}},
    async fetch(path) {
      requests.push(path);
      const payload=path==='/api/me' ? {user:{role:'owner',name:'Sample Owner'}} :
        {stripeInvoicing:false,stripeVerificationAvailable:available};
      return {ok:true,status:200,async json(){return payload;}};
    },
  };
  await runInNewContext(app,sandbox);
  assert.deepEqual(requests,['/api/me','/api/data']);
  const markup=nodes.get('#view').innerHTML;
  assert.match(markup,/Draft invoice/);
  assert.equal(markup.includes('data-command="checkStripe"'),available);
});

test('Billing shows only actions appropriate to each invoice status',async()=>{
  const nodes=new Map(), noop=()=>{};
  const invoices=[
    {id:'draft',kind:'invoice',status:'draft',number:'DRAFT'},
    {id:'sent',kind:'invoice',status:'sent',number:'ISSUED'},
    {id:'paid',kind:'invoice',status:'paid',number:'PAID',stripeInvoiceId:'in_fixture',stripeStartedAt:1,totalCents:100},
    {id:'manual',kind:'invoice',status:'paid',number:'MANUAL',totalCents:100},
    {id:'void',kind:'invoice',status:'void',number:'VOID'},
  ];
  await runInNewContext(app,{
    document:{addEventListener:noop,querySelectorAll:()=>[],querySelector(sel){
      if (!nodes.has(sel)) nodes.set(sel,{addEventListener:noop,setAttribute:noop});
      return nodes.get(sel);
    }},window:{addEventListener:noop},location:{hash:'#billing',replace(path){assert.fail(path);}},
    async fetch(path) {
      return {ok:true,status:200,async json(){return path==='/api/me'
        ? {user:{role:'owner',name:'Fixture'}}
        : {documents:invoices,stripeDashboardAccount:'acct_fixture'};}};
    }
  });
  const markup=nodes.get('#view').innerHTML;
  assert.match(markup,/Edit draft/);
  assert.match(markup,/Edit via replacement/);
  assert.match(markup,/Cancel invoice/);
  assert.match(markup,/Refund in Stripe/);
  assert.match(markup,/Record external refund/);
  assert.equal((markup.match(/data-command="replaceInvoice"/g)||[]).length,1);
  assert.equal((markup.match(/data-command="cancelInvoice"/g)||[]).length,2);
});

test('Today guides the owner to the approved request and keeps waiting work out of the action queue',async()=>{
  const nodes=new Map(), noop=()=>{};
  const ownerData={
    clients:[{id:'client',name:'Juniper'}],
    tickets:[
      {id:'approved',clientId:'client',subject:'Homepage',status:'review',review:{id:'v2'}},
      {id:'waiting',clientId:'client',subject:'About page',status:'waiting'},
    ],
    messages:[{ticketId:'approved',reviewId:'v2',reviewDecision:'approved'}],
  };
  const location={hash:'#overview',replace(path){assert.fail(path);}};
  const sandbox={
    document:{addEventListener:noop,querySelectorAll:()=>[],querySelector(sel){
      if (!nodes.has(sel)) nodes.set(sel,{addEventListener:noop,setAttribute:noop});
      return nodes.get(sel);
    }},window:{addEventListener:noop},location,
    async fetch(path) {
      return {ok:true,status:200,async json(){return path==='/api/me'
        ? {user:{role:'owner',name:'Fixture'}}
        : ownerData;}};
    }
  };
  await runInNewContext(app,sandbox);
  const today=nodes.get('#view').innerHTML;
  assert.match(today,/1 item needs your attention/);
  assert.match(today,/href="#inbox\/approved">Publish the approved change/);
  assert.match(today,/<summary>Waiting on clients · 1<\/summary>/);
  location.hash='#inbox/approved';
  runInNewContext('render()',sandbox);
  const request=nodes.get('#view').innerHTML;
  assert.match(request,/class="request-guide"[\s\S]*?data-command="publishChange"/);
  assert.match(request,/<details class="request-tools"><summary>Request details and actions<\/summary>/);
});
