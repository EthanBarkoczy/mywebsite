import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext,createContext} from 'node:vm';
const code=readFileSync(new URL('../public/owner.js',import.meta.url),'utf8');

test('client billing guides the owner from next action to a scoped invoice draft',async()=>{
  const events=new Map(),nodes=new Map(),requests=[];
  const noop=()=>{};
  const location={hash:'#clients/client-a',replace(path){assert.fail(path);}};
  const sandbox=createContext({
    document:{querySelectorAll:()=>[],addEventListener(k,f){events.set(k,f);},
      querySelector(key){
        if (key==='#invoice-total') return null;
        if (!nodes.has(key)) nodes.set(key,{querySelector:()=>null,addEventListener:noop,setAttribute:noop,
          focus:noop,classList:{toggle:noop},showModal(){this.open=true;}});
        return nodes.get(key);
      }},
    window:{addEventListener:noop},location,
    async fetch(path){
      requests.push(path);
      return {ok:true,status:200,async json(){return path==='/api/me'?{user:{role:'owner',name:'Fixture'}}:{
        clients:[{id:'client-a',name:'Maple Design',status:'active'},{id:'client-b',name:'Unrelated client',status:'active'}],
        documents:[
          {id:'held',clientId:'client-a',kind:'invoice',status:'draft',number:'INV-HELD',deliveryHold:true,totalCents:4000},
          {id:'normal-draft',clientId:'client-a',kind:'invoice',status:'draft',number:'INV-DRAFT',totalCents:8000},
          {id:'receipt',clientId:'client-a',kind:'receipt',status:'draft',number:'REC-DRAFT',totalCents:5000},
          {id:'outstanding',clientId:'client-a',kind:'invoice',status:'sent',number:'INV-OPEN',totalCents:3200},
          {id:'wrong',clientId:'client-b',kind:'invoice',status:'sent',number:'INV-WRONG',totalCents:30000},
        ]
      };}};
    }
  });
  await runInNewContext(code,sandbox);
  const view=nodes.get('#view');
  assert.match(view.innerHTML,/Next billing step/);
  assert.match(view.innerHTML,/href="#billing\/held">Check email delivery/);
  assert.match(view.innerHTML,/1 unpaid invoice · \$32\.00/);
  assert.doesNotMatch(view.innerHTML,/INV-WRONG/);
  assert.match(view.innerHTML,/href="#billing\/client\/client-a"/);
  const cmd={dataset:{command:'draftClientInvoice',id:'client-a'}};
  await events.get('click')({target:{closest(sel){return sel==='[data-command]'?cmd:null;}}});
  assert.match(nodes.get('#dialog-body').innerHTML,/Bill to<\/strong><p>Maple Design<\/p>/);
  assert.match(nodes.get('#dialog-body').innerHTML,/type="hidden" name="clientId" value="client-a"/);
  assert.doesNotMatch(nodes.get('#dialog-body').innerHTML,/Unrelated client|<select[^>]*clientId/);
  location.hash='#billing/client/client-a';
  runInNewContext('render()',sandbox);
  assert.match(view.innerHTML,/Maple Design billing/);
  assert.match(view.innerHTML,/INV-DRAFT/);
  assert.doesNotMatch(view.innerHTML,/INV-WRONG/);
  location.hash='#billing/held';
  runInNewContext('render()',sandbox);
  assert.match(view.innerHTML,/href="#billing\/client\/client-a"/);
  location.hash='#overview';
  runInNewContext('render()',sandbox);
  assert.match(view.innerHTML,/Billing drafts to review/);
  assert.match(view.innerHTML,/href="#billing\/receipt"/);
  assert.match(view.innerHTML,/href="#billing\/normal-draft"/);
  assert.deepEqual(requests,['/api/me','/api/data'],'opening the draft does not write data or call billing providers');
});
