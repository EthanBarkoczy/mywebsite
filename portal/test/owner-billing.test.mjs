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
