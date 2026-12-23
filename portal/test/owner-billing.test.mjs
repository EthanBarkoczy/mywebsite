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

test('a paid invoice links to its own private draft even in the focused billing view',async()=>{
  const nodes=new Map(),noop=()=>{};
  const location={hash:'#billing/invoice',replace(path){assert.fail(path);}};
  const documents=[
    {id:'invoice',clientId:'one',kind:'invoice',status:'paid',number:'INV-123'},
    {id:'wrong-client',clientId:'two',kind:'receipt',invoiceId:'invoice',status:'draft'},
    {id:'another-invoice',clientId:'one',kind:'receipt',invoiceId:'different',status:'draft'},
    {id:'correct',clientId:'one',kind:'receipt',invoiceId:'invoice',status:'draft'},
  ];
  const sandbox={
    document:{addEventListener:noop,querySelectorAll:()=>[],querySelector(sel){
      if(!nodes.has(sel)) nodes.set(sel,{addEventListener:noop,setAttribute:noop});
      return nodes.get(sel);
    }},
    window:{addEventListener:noop},location,
    async fetch(path){
      return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'owner'}}:{documents};}};
    },
  };
  await runInNewContext(app,sandbox);
  const markup=()=>nodes.get('#view').innerHTML;
  assert.match(markup(),/href="#billing\/correct">Review receipt draft/);
  assert.doesNotMatch(markup(),/href="#billing\/(?:wrong-client|another-invoice)"/);
  documents[3].status='sent';
  runInNewContext('render()',sandbox);
  assert.match(markup(),/href="#billing\/correct">Open receipt/);
  documents[0].status='sent';
  runInNewContext('render()',sandbox);
  assert.doesNotMatch(markup(),/data-invoice-receipt/);
  documents[0].status='paid';
  location.hash='#billing/correct';
  runInNewContext('render()',sandbox);
  assert.match(markup(),/href="#billing\/invoice">Original invoice INV-123/);
  location.hash='#billing/wrong-client';
  runInNewContext('render()',sandbox);
  assert.doesNotMatch(markup(),/Original invoice INV-123/);
});


test('an uncertain send leads to a focused recovery screen with the original recipient',async()=>{
  const nodes=new Map(), noop=()=>{};
  const location={hash:'#billing',replace(path){assert.fail(path);}};
  const data={
    clients:[{id:'c1',name:'Fixture',email:'updated@example.test'}],
    documents:[{id:'held',kind:'invoice',status:'draft',clientId:'c1',number:'INV-123',
      deliveryHold:true,clientSnapshot:{email:'original@example.test'}}],
  };
  const sandbox={
    document:{addEventListener:noop,querySelectorAll:()=>[],querySelector(sel){
      if(!nodes.has(sel)) nodes.set(sel,{addEventListener:noop,setAttribute:noop});
      return nodes.get(sel);
    }},
    window:{addEventListener:noop},location,
    async fetch(path){
      return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'owner'}}:data;}};
    },
  };
  await runInNewContext(app,sandbox);
  const markup=()=>nodes.get('#view').innerHTML;
  assert.match(markup(),/href="#billing\/held">Review email delivery/);
  assert.doesNotMatch(markup(),/data-command="(?:sendDoc|resolveSent|resolveNotSent)"/);
  location.hash='#billing/held';
  runInNewContext('render()',sandbox);
  assert.match(markup(),/Check Gmail Sent before retrying/);
  assert.match(markup(),/original@example.test/);
  assert.doesNotMatch(markup(),/updated@example.test|data-command="sendDoc"/);
  assert.match(markup(),/If you’re not sure, leave it paused/);
  assert.match(markup(),/data-command="resolveSent"/);
  assert.match(markup(),/data-command="resolveNotSent"/);
  data.documents[0].deliveryHold=false;
  await runInNewContext('load().then(render)',sandbox);
  assert.doesNotMatch(markup(),/Check Gmail Sent before retrying/);
  assert.match(markup(),/data-command="sendDoc"/);
});
