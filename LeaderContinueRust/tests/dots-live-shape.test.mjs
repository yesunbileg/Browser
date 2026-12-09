import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {startDot, observeDot} from '../extension/dots_engine.mjs';

// Replays inert DOM shapes; does not access accounts, chat messages or network.
const source=readFileSync(new URL('../extension/content.js',import.meta.url),'utf8');
const begin=source.indexOf('  function dotObservation(){');
const end=source.indexOf('  async function dotSubmit(',begin);
assert.ok(begin>0&&end>begin);
const fragment=source.slice(begin,end);
const prefix='a'.repeat(32)+'~'+'b'.repeat(32)+'~CalpicoMessage~Sentinel_';
const ids={self:prefix+'1'.repeat(32),dot:prefix+'2'.repeat(32),
  user2:prefix+'3'.repeat(32),dot2:prefix+'4'.repeat(32),
  provisional:'4632d446-5811-4fbc-b8c1-d8fc13a7260f'};
function row(id,{self=false,dot=false,text='',complete=true}={}){
  return {classList:{contains:k=>k==='self'&&self},
    hasAttribute:k=>k==='data-dot-message'&&dot,
    getAttribute:k=>k==='data-message-id'?id:null,
    querySelector:k=>k==='.message-body'?{innerText:text}:k==='button[data-action="reply"]'&&complete?{}:null};
}
function observe(rows,{typing=false,draft='',attachments=false}={}){
  const editor={isConnected:true,getAttribute:k=>k==='contenteditable'?'true':null,
    innerText:draft,parentElement:{parentElement:{parentElement:{querySelector:()=>attachments?{}:null}}}};
  const button={isConnected:true};
  const document={querySelectorAll(q){
    if(q==='article.message-row[data-message-id]')return rows;
    if(q==='[role="textbox"][aria-label="Message"]')return [editor];
    if(q==='button[aria-label="Send"]')return [button];
    if(q==='.typing-indicator, .typing-bubble')return [{getAttribute:k=>k==='data-visible'&&typing?'true':'false'}];
    throw Error('Unexpected selector '+q);
  }};
  const ctx=vm.createContext({document,routePath:()=>'/dots/account_123~test-dot'});
  vm.runInContext(fragment+'; result=dotObservation();',ctx);
  return structuredClone(ctx.result);
}
const base=()=>[row(ids.self,{self:true,text:'TEST_PROMPT'}),row(ids.dot,{dot:true,text:'QA_READY'})];

test('production Dot DOM reader yields canonical IDs and stable reply fingerprint',()=>{
  const o=observe(base());
  assert.equal(o.routeOk,true);
  assert.equal(o.lastSelf,ids.self);
  assert.equal(o.lastDot,ids.dot);
  assert.equal(o.dotAfterSelf,true);
  assert.equal(o.completeUI,true);
  assert.equal(o.editorEmpty,true);
  assert.ok(o.lastDotText.length>0);
});
test('optimistic UUID, hydrated continue, final reply, second five-second countdown',()=>{
  const rows=base();
  let s=startDot(observe(rows),1000,'run-shape');
  ({state:s}=observeDot(s,observe(rows),6000));
  assert.equal(s.phase,'submitting');
  rows.push(row(ids.provisional,{self:true,text:'',complete:false}));
  ({state:s}=observeDot(s,observe(rows),6500));
  assert.equal(s.phase,'submitting');
  assert.equal(s.sent,0);
  rows.pop();
  rows.push(row(ids.user2,{self:true,text:'continue'}));
  ({state:s}=observeDot(s,observe(rows),7100));
  assert.equal(s.phase,'verifying');
  assert.equal(s.expectedSelf,ids.user2);
  rows.push(row(ids.dot2,{dot:true,text:'QA_FIRST'}));
  ({state:s}=observeDot(s,observe(rows),8300));
  assert.equal(s.phase,'waiting-final');
  assert.equal(s.sent,1);
  assert.equal(observeDot(s,observe(rows),13299).action,null);
  assert.equal(observeDot(s,observe(rows),13300).action,'send');
});
test('typing, draft and uncommitted assistant content block auto-send',()=>{
  const rows=base(), s=startDot(observe(rows),1000,'run-block');
  assert.equal(observeDot(s,observe(rows,{typing:true}),7000).action,null);
  assert.equal(observeDot(s,observe(rows,{draft:'my draft'}),7000).action,null);
  rows[1]=row(ids.dot,{dot:true,text:'QA_READY',complete:false});
  assert.equal(observeDot(s,observe(rows),7000).action,null);
});
test('empty reply stops rather than sending another continue',()=>{
  const rows=base();
  let s=startDot(observe(rows),1000,'run-empty');
  ({state:s}=observeDot(s,observe(rows),6000));
  rows.push(row(ids.user2,{self:true,text:'continue'}));
  ({state:s}=observeDot(s,observe(rows),7000));
  rows.push(row(ids.dot2,{dot:true,text:''}));
  const r=observeDot(s,observe(rows),8000);
  assert.equal(r.action,null);
  assert.equal(r.state.phase,'stopped');
});
