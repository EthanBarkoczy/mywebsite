import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const app = readFileSync(new URL('../public/client.js', import.meta.url), 'utf8');
const stripe = 'https://invoice.stripe.com/i/sample?a=one&b=two';
const invoice = (id, status, stripeInvoiceUrl) => ({id, kind:'invoice', number:id, totalCents:12000, status, stripeInvoiceUrl});
const docs = [
  invoice('INV-OPEN', 'sent', stripe),
  invoice('INV-PAID', 'paid', stripe),
  invoice('INV-MANUAL', 'sent'),
  invoice('INV-LOOKALIKE', 'sent', 'https://invoice.stripe.com.invalid/i/sample'),
  invoice('INV-HTTP', 'sent', 'http://invoice.stripe.com/i/sample'),
  invoice('INV-CREDENTIALS', 'sent', 'https://user@invoice.stripe.com/i/sample'),
  {...invoice('REC-01', 'sent', stripe), kind:'receipt'},
];

test('the client Billing view offers Stripe only on an unpaid Stripe invoice', async () => {
  let rendered;
  const view = {addEventListener(){}, setAttribute(){}, querySelector(){}, set innerHTML(value){rendered=value;}};
  const generic = {addEventListener(){}};
  const requests = [];
  const sandbox = {
    URL, window:{addEventListener(){}}, location:{hash:'#billing', replace(path){assert.fail(path);}},
    document:{querySelector(sel){return sel==='#view' ? view : generic;}, querySelectorAll(){return [];}},
    async fetch(path) {
      requests.push(path);
      const payload = path==='/api/me' ? {user:{role:'client',name:'Sample'}} : {documents:docs};
      return {ok:true, status:200, async json(){return payload;}};
    },
  };
  await runInNewContext(app, sandbox);
  assert.deepEqual(requests,['/api/me','/api/data']);
  assert.match(rendered, /Pay invoice INV-OPEN on Stripe/);
  assert.match(rendered, /href="https:\/\/invoice\.stripe\.com\/i\/sample\?a=one&amp;b=two"/);
  assert.equal((rendered.match(/>Pay invoice<\/a>/g)||[]).length, 1);
  for (const {id} of docs) assert.ok(rendered.includes('href="/document/'+id+'"'));
});
