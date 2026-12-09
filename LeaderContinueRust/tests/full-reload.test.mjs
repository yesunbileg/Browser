import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../extension/background.mjs',import.meta.url),'utf8');
const begin=source.indexOf('// Opt-in full reload:');
const end=source.indexOf('const ORIGIN=',begin);
assert.ok(begin>=0 && end>begin);
const snippet=source.slice(begin,end);

function boot(){
 let listener, reloads=0;
 const callbacks=[], scheduled=[];
 const chrome={runtime:{getManifest:()=>({version:'4.7.2'}),
  onMessageExternal:{addListener(fn){listener=fn}},
  reload(){reloads++}}};
 const context={chrome,crypto:{randomUUID:()=> 'unique-worker-token'},
  setTimeout(fn,ms){scheduled.push({fn,ms});return 1;}};
 vm.runInNewContext(snippet,context);
 return {dispatch:(message,id)=>{const reply=[];const returned=listener(message,{id},v=>reply.push(v));return {reply,returned}},
  scheduled,callbacks,get reloads(){return reloads;}};
}
const good='hadeabikklmclilacgacokopdmbfdhbp';
const msg=(action)=>({channel:'extensions-reloader-full-v1',action});

test('only installed Fixed Reloader can probe or initiate full self-reload',()=>{
 const h=boot();
 const malicious=h.dispatch(msg('reload'),'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
 assert.equal(malicious.returned,false);
 assert.equal(malicious.reply.length,0);
 assert.equal(h.scheduled.length,0);
 const wrongChannel=h.dispatch({channel:'random',action:'reload'},good);
 assert.equal(wrongChannel.returned,false);
 assert.equal(h.scheduled.length,0);
 const probe=h.dispatch(msg('probe'),good);
 assert.equal(probe.reply[0].ok,true);
 assert.equal(probe.reply[0].version,'4.7.2');
 assert.equal(probe.reply[0].instance,'unique-worker-token');
 const request=h.dispatch(msg('reload'),good);
 assert.equal(request.reply[0].ok,true);
 assert.equal(request.reply[0].instance,'unique-worker-token');
 assert.equal(h.reloads,0,'reply must be delivered before reload');
 assert.equal(h.scheduled.length,1);
 assert.equal(h.scheduled[0].ms,150);
 h.scheduled[0].fn();
 assert.equal(h.reloads,1);
});
