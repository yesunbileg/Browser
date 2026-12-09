import test from "node:test";
import assert from "node:assert/strict";

const project="g-p-6b0f75f0a1808191b3b68be868dec682";
const chat="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const other="bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
const url=id=>`https://chatgpt.com/g/${project}-agents/c/${id}`;
const store={},session={},events={},sent=[];
const area=v=>({async get(k){return {[k]:structuredClone(v[k])}},async set(p){Object.assign(v,structuredClone(p))}});
let hostPhase="waiting",hostNext=Date.now()+5000,hostSent=0;
let portMsg=null,portDisconnect=null;
const nativePort={
  onMessage:{addListener(f){portMsg=f}},
  onDisconnect:{addListener(f){portDisconnect=f}},
  postMessage(m){
    sent.push(m.op);
    let result;
    const state={chat,project,runId:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",phase:hostPhase,
      nextAt:hostNext,updatedAt:Date.now(),sent:hostSent,reason:"Native agent active"};
    if(m.op==="hello")result={ok:true,project,mode:"omnimcp-project"};
    else if(m.op==="start")result={ok:true,state};
    else if(m.op==="status")result={ok:true,state};
    else if(m.op==="stop"){hostPhase="stopped";result={ok:true,state:{...state,phase:hostPhase,nextAt:0}};}
    queueMicrotask(()=>portMsg({id:m.id,...result}));
  }
};
globalThis.chrome={
 runtime:{id:"native-scope-test",getURL:p=>"chrome-extension://native-scope-test/"+p,
  connectNative:()=>nativePort, getContexts:async()=>[{}],
  onMessage:{addListener:f=>events.message=f},onInstalled:{addListener(){}},onStartup:{addListener(){}}},
 storage:{local:area(store),session:area(session)},
 action:{onClicked:{addListener(){}}},
 offscreen:{createDocument:async()=>{}},
 alarms:{onAlarm:{addListener(){}},create(){}},
 tabs:{onRemoved:{addListener:f=>events.closed=f},onUpdated:{addListener:f=>events.updated=f},
  get:async id=>({id,url:url(chat)}),query:async()=>[],sendMessage:async()=>({ok:true})},
 webRequest:Object.fromEntries(["onBeforeRequest","onBeforeSendHeaders","onCompleted","onErrorOccurred"].map(n=>[n,{addListener(){}}]))
};
await import("../extension/background.mjs");
const call=(op,id=41,chatId=chat,extra={})=>new Promise(resolve=>events.message(
 {channel:"lc5s",op,...(op==="start"?{startId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"}:{}),...extra},{id:"native-scope-test",tab:{id,url:url(chatId),title:"Project QA"}},resolve));
const beat=()=>new Promise(resolve=>events.message(
 {channel:"lc5s-heartbeat"},{id:"native-scope-test",url:chrome.runtime.getURL("clock.html")},resolve));
const panelList=()=>new Promise(resolve=>events.message(
 {channel:"lc5s-panel",op:"list"},{id:"native-scope-test",frameId:0,
 tab:{id:95,url:url(chat),title:"Project QA"}},resolve));
test("Project starts native worker without captured webRequest, survives tab close, updates status and stops",async()=>{
 const first=await call("start");
 assert.equal(first.phase,"waiting-final");
 assert.equal(first.captureReady,false);
 assert.deepEqual(sent,["hello","status","start"]);
 assert.equal(store.lc5s_sessions["chat:"+chat].mode,"omnimcp");
 events.closed(41);await new Promise(r=>setTimeout(r,5));
 assert.equal(store.lc5s_sessions["chat:"+chat].phase,"waiting-final");
 hostSent=2;hostNext=Date.now()+4500;
 await beat();
 assert.equal(store.lc5s_sessions["chat:"+chat].sent,2);
 assert.equal((await call("status")).phase,"waiting-final");
 const stopped=await call("stop");
 assert.equal(stopped.phase,"stopped");
 assert.ok(sent.includes("stop"));
 assert.equal(store.lc5s_sessions["chat:"+chat].phase,"stopped");
});

test("active same-tab browser run refuses native cutover to prevent a duplicate",async()=>{
 const existing={tabId:51,chat:other,project,runId:"browser-run",phase:"waiting-final",
   captureReady:true,updatedAt:Date.now(),title:"Legacy browser",url:url(other)};
 store.lc5s_sessions[51]=existing;
 const before=sent.filter(x=>x==="start").length;
 const result=await call("start",51,other);
 assert.equal(result.ok,false);
 assert.equal(sent.filter(x=>x==="start").length,before);
 delete store.lc5s_sessions[51];
});

test("Project native host unavailable refuses UI fallback before any bootstrap",async()=>{
  portDisconnect();
  const original=chrome.runtime.connectNative;
  chrome.runtime.connectNative=()=>{throw Error("host not found")};
  const before=sent.length;
  const result=await call("start",101,other);
  assert.equal(result.ok,false);
  assert.match(result.error,/native|unavailable/i);
  assert.equal(sent.length,before);
  chrome.runtime.connectNative=original;
});

test('reopening a completed native chat reads STOP from host instead of cached ON',async()=>{
 const saved=store.lc5s_sessions['chat:'+chat];
 store.lc5s_sessions['chat:'+chat]={...saved,phase:'waiting-final',nextAt:Date.now()+5000};
 hostPhase='stopped';hostNext=0;
 const before=sent.filter(x=>x==='start').length;
 const result=await call('status',95);
 assert.equal(result.phase,'stopped','host STOP must override stale extension state');
 assert.equal(store.lc5s_sessions['chat:'+chat].phase,'stopped');
 await call('status',95);await beat();
 assert.equal(sent.filter(x=>x==='start').length,before,'passive reopen must not start a run');
});
test('floating or popup chat list refreshes native STOP instead of showing cached ON',async()=>{
 const key='chat:'+chat;
 const old=store.lc5s_sessions[key];
 store.lc5s_sessions[key]={...old,phase:'waiting-final',nextAt:Date.now()+5000};
 store.lc5s_registry_v1[chat]={...store.lc5s_registry_v1[chat],phase:'waiting-final'};
 hostPhase='stopped';hostNext=0;
 const starts=sent.filter(op=>op==='start').length;
 const list=await panelList();
 assert.equal(list.ok,true);
 assert.equal(list.rows.find(r=>r.chat===chat)?.phase,'stopped');
 assert.equal(store.lc5s_sessions[key].phase,'stopped');
 assert.equal(sent.filter(op=>op==='start').length,starts);
});
test('delayed START must not acquire a fresh terminal fence in background',async()=>{
 hostPhase='stopped';hostNext=0;
 const before=sent.filter(op=>op==='start').length;
 const id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const stale=await call('start',95,chat,{startId:id});
 assert.equal(stale.ok,false);
 assert.equal(sent.filter(op=>op==='start').length,before);
 const row=await call('status',95);
 assert.equal(row.phase,'stopped');
 const wrong=await call('start',95,chat,{startId:id,restartOf:row.runId,restartPhase:'paused'});
 assert.equal(wrong.ok,false);
 assert.equal(sent.filter(op=>op==='start').length,before);
 const fresh=await call('start',95,chat,{startId:id,restartOf:row.runId,restartPhase:'stopped'});
 assert.equal(fresh.ok,true);
 assert.equal(sent.filter(op=>op==='start').length,before+1);
});
