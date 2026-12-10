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
