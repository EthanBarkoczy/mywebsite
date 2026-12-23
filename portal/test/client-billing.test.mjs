import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {documentHtml} from '../documents.mjs';

const app = readFileSync(new URL('../public/client.js', import.meta.url), 'utf8');
const stripe = 'https://invoice.stripe.com/i/sample?a=one&b=two';
const invoice = (id, status, stripeInvoiceUrl) => ({id, kind:'invoice', number:id, totalCents:12000, status, stripeInvoiceUrl});
const docs = [
  {...invoice('INV-OPEN', 'sent', stripe),due:'2026-12-20'},
  {...invoice('INV-PAUSED', 'sent', stripe), paymentPaused:true},
  {...invoice('INV-PAID', 'paid', stripe),clientId:'one'},
  invoice('INV-MANUAL', 'sent'),
  invoice('INV-LOOKALIKE', 'sent', 'https://invoice.stripe.com.invalid/i/sample'),
  invoice('INV-HTTP', 'sent', 'http://invoice.stripe.com/i/sample'),
  invoice('INV-CREDENTIALS', 'sent', 'https://user@invoice.stripe.com/i/sample'),
  {...invoice('REC-01', 'sent', stripe), kind:'receipt',clientId:'one',invoiceId:'INV-PAID'},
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
  assert.match(rendered, /Review invoice INV-OPEN on Stripe/);
  assert.match(rendered, /href="https:\/\/invoice\.stripe\.com\/i\/sample\?a=one&amp;b=two"/);
  assert.equal((rendered.match(/>Review on Stripe<\/a>/g)||[]).length, 1);
  assert.match(rendered, /Balance shown in Flourish<\/span><strong>\$120\.00/);
  assert.match(rendered, /Due Dec 20, 2026/);
  assert.match(rendered, /No due date listed/);
  assert.match(rendered, /Invoice history/);
  assert.match(rendered,/Original invoice: <a class="text-link" href="\/document\/INV-PAID">INV-PAID/);
  assert.match(rendered, /Originally paid/);
  assert.match(rendered, /Payment is paused/);
  assert.match(rendered, /does not start automatic payments/);
  for (const {id} of docs) assert.ok(rendered.includes('href="/document/'+id+'"'));
  runInNewContext("data.documents=data.documents.filter(d=>d.status==='paid'||d.kind==='receipt'); render()",sandbox);
  assert.match(rendered,/No open invoices\./);
  assert.match(rendered,/Invoice history/);
  assert.doesNotMatch(rendered,/No invoices yet/);
});

test('printable invoice explains only the relevant amount and payment path', () => {
  const doc = {...docs[0],lines:[{description:'Sample service',quantity:1,unitCents:12000}]};
  const client = {name:'Sample Client',email:'client@example.test'};
  const issuer = {name:'Flourish Web Studio',instructions:'Ask Flourish for bank details.'};
  const view = patch=>documentHtml({...doc,...patch},client,issuer,false);
  const issued = view({});
  assert.match(issued,/Balance shown in Flourish: \$120\.00/);
  assert.match(issued,/Due Dec 20, 2026/);
  assert.match(issued,/Review this invoice on Stripe/);
  assert.match(view({due:''}),/See Stripe for the due date/);
  assert.match(view({stripeInvoiceUrl:null,due:''}),/No due date listed/);
  assert.match(view({stripeInvoiceUrl:'https://invoice.stripe.com.invalid/i/sample'}),/Ask Flourish for bank details/);
  assert.doesNotMatch(view({stripeInvoiceUrl:'https://invoice.stripe.com.invalid/i/sample'}),/Review this invoice on Stripe/);
  assert.match(view({voidRequest:'cancelInvoice'}),/Payment paused/);
  assert.doesNotMatch(view({voidRequest:'cancelInvoice'}),/Review this invoice on Stripe/);
  assert.match(view({status:'paid'}),/No further payment is due/);
  for (const status of ['paid','draft','void']) assert.doesNotMatch(view({status}),/Payment summary|Review this invoice on Stripe/);
});
