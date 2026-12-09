import test from "node:test";
import assert from "node:assert/strict";
const A="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",B="bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
const origin="chrome-extension://popup-test/";
const state={},ephemeral={},events={},tabmap=new Map(),delegations=[];
const url=id=>"https://chatgpt.com/c/"+id;
const storage=o=>({async get(k){return {[k]:structuredClone(o[k])}},async set(v){Object.assign(o,structuredClone(v))}});
let current=1;
tabmap.set(1,{id:1,url:url(A),title:"Continue chat review"});
tabmap.set(2,{id:2,url:url(B),title:"Memory migration"});
globalThis.chrome={
  action:{onClicked:{addListener(){}}},
  runtime:{id:"popup-test",getURL:p=>origin+p,getContexts:async()=>[{}],onMessage:{addListener:f=>events.msg=f},onInstalled:{addListener(){}},onStartup:{addListener(){}}},
  storage:{local:storage(state),session:storage(ephemeral)},
  offscreen:{async createDocument(){}},
  alarms:{create(){},onAlarm:{addListener(){}}},
  tabs:{onRemoved:{addListener:f=>events.close=f},onUpdated:{addListener:f=>events.update=f},
    async get(id){if(!tabmap.has(id))throw Error("missing");return tabmap.get(id)},
    async query(q){return q.active?[tabmap.get(current)].filter(Boolean):[...tabmap.values()]},
    async update(id){current=id;return tabmap.get(id)},
    async create(p){const id=99;const t={id,...p,title:"Continue chat review"};tabmap.set(id,t);current=id;return t},
    async sendMessage(id,m){delegations.push({id,op:m.op});return {ok:true}}},
  webRequest:Object.fromEntries(["onBeforeRequest","onBeforeSendHeaders","onCompleted","onErrorOccurred"].map(k=>[k,{addListener(){}}]))
};
await import("../extension/background.mjs");
const call=(m,sender)=>new Promise(resolve=>{if(!events.msg(m,sender,resolve))resolve({ok:false,ignored:true})});
const tab=(id,op,extra={})=>call({channel:"lc5s",op,...extra},{id:"popup-test",tab:tabmap.get(id)});
const popup=(op,extra={})=>call({channel:"lc5s-popup",op,...extra},{id:"popup-test",url:origin+"popup.html"});
const rows=async()=>Object.fromEntries((await popup("list")).rows.map(r=>[r.chat,r]));
const settle=()=>new Promise(r=>setTimeout(r,20));
test("global list uses titles, survives close and scopes controls to conversation",async()=>{
  assert.equal((await tab(1,"start")).phase,"capturing");
  assert.equal((await tab(2,"start")).phase,"capturing");
  let list=await rows();assert.equal(list[A].title,"Continue chat review");assert.equal(list[B].title,"Memory migration");
  tabmap.delete(1);events.close(1);await settle();
  list=await rows();assert.equal(list[A].phase,"paused");assert.equal(list[A].tabId,null);assert.equal(list[B].phase,"capturing");
  assert.equal((await popup("on",{chat:A})).ok,true);
  assert.equal(tabmap.get(99).url,url(A));
  assert.equal((await tab(99,"start")).ok,false);
  assert.equal((await tab(99,"start",{resumeReviewed:true})).phase,"capturing");
  list=await rows();assert.equal(Object.keys(list).length,2);assert.equal(list[A].tabId,99);
  assert.equal((await popup("off",{chat:B})).ok,true);
  list=await rows();assert.equal(list[B].phase,"stopped");assert.equal(list[A].phase,"capturing");
  assert.equal((await popup("on",{chat:B})).ok,true);assert.deepEqual(delegations.at(-1),{id:2,op:"popup_start"});
  assert.equal((await popup("remove",{chat:B})).ok,true);
  list=await rows();assert.equal(Object.keys(list).length,1);assert.equal(list[A].phase,"capturing");
  assert.equal((await call({channel:"lc5s-popup",op:"off",chat:A},{id:"popup-test",url:url(A)})).ignored,true);
});
test("X cannot erase an uncertain send; preserves review",async()=>{
  const a=await tab(99,"status");
  assert.equal((await tab(99,"bootstrap_submit_intent",{runId:a.runId})).phase,"bootstrap-sending");
  assert.equal((await popup("remove",{chat:A})).ok,false);
  assert.equal((await rows())[A].phase,"review");
  assert.equal((await tab(99,"stop")).phase,"stopped");
  assert.equal((await popup("remove",{chat:A})).ok,true);
  assert.equal(Object.keys(await rows()).length,0);
});

test("floating panel uses the same registry and rejects unauthorized senders",async()=>{
  const sender={id:"popup-test",tab:tabmap.get(2),frameId:0};
  assert.equal((await tab(2,"start")).phase,"capturing");
  const panel=await call({channel:"lc5s-panel",op:"list"},sender);
  assert.equal(panel.ok,true);
  assert.equal(panel.current.chat,B);
  assert.equal(panel.rows.find(r=>r.chat===B).title,"Memory migration");
  assert.equal((await call({channel:"lc5s-panel",op:"off",chat:B},{...sender,frameId:1})).ignored,true);
  assert.equal((await call({channel:"lc5s-panel",op:"off",chat:B},{...sender,id:"unknown"})).ignored,true);
  assert.equal((await call({channel:"lc5s-panel",op:"off",chat:B},sender)).ok,true);
  assert.equal((await rows())[B].phase,"stopped");
});

test("captured chat survives same-tab PWA navigation; new chat can run independently; reopening restores original run",async()=>{
  const a="11111111-bbbb-cccc-dddd-eeeeeeeeeeee",b="22222222-bbbb-cccc-dddd-eeeeeeeeeeee",id=123;
  tabmap.set(id,{id,url:url(a),title:"Captured chat"});
  const start=await tab(id,"start");assert.equal(start.phase,"capturing");
  const all=state.lc5s_sessions;
  all[id]={...all[id],phase:"waiting-final",captureReady:true,nextAt:Date.now()+5000,bootstrapUserId:"u-original"};
  ephemeral.lc5s_capture={...(ephemeral.lc5s_capture||{}),[id]:{runId:start.runId,fixture:"session-only"}};
  tabmap.set(id,{id,url:url(b),title:"New PWA chat"});
  events.update(id,{url:url(b)},tabmap.get(id));await settle();
  assert.equal((await rows())[a].phase,"waiting-final");
  assert.equal(state.lc5s_sessions[id],undefined);
  assert.equal((await tab(id,"start")).phase,"capturing");
  assert.equal((await rows())[b].phase,"capturing");
  assert.equal(ephemeral.lc5s_capture["chat:"+a].fixture,"session-only");
  tabmap.set(124,{id:124,url:url(a),title:"Captured chat"});
  const restored=await tab(124,"status");
  assert.equal(restored.runId,start.runId);
  assert.equal(restored.phase,"waiting-final");
  assert.equal(restored.captureReady,true);
  assert.equal(state.lc5s_sessions["chat:"+a],undefined);
  assert.equal(ephemeral.lc5s_capture[124].fixture,"session-only");
  assert.equal((await rows())[b].phase,"capturing");
  await popup("off",{chat:a});await popup("off",{chat:b});
  assert.equal((await rows())[a].phase,"stopped");
});
