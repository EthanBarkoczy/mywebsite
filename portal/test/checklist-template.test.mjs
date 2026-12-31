import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checklistOptions} from '../checklists.mjs';

test('starter preview keys preserve launch/handoff and renew care only by studio month',()=>{
  const lookup=(date,key)=>checklistOptions(date).find(choice=>choice.key===key);
  const december=lookup('2026-12-31','care');
  const january=lookup('2027-01-01','care');
  assert.equal(december.month,'2026-12');
  assert.equal(january.month,'2027-01');
  assert.equal(december.items.length,6);
  assert.deepEqual(december.items,lookup('2026-12-01','care').items);
  assert.ok(january.items.every(item=>!december.items.some(old=>old.templateKey===item.templateKey)));
  for(const key of ['launch','handoff']){
    assert.deepEqual(lookup('2026-12-31',key),lookup('2027-01-01',key));
  }
  const both=lookup('2026-12-31','both');
  assert.deepEqual(both.items,[...lookup('2026-12-31','launch').items,...december.items]);
  assert.equal(new Set(both.items.map(item=>item.templateKey)).size,14);
});
