import test from "node:test";
import assert from "node:assert/strict";
const dot="account_123~yesko-dot",uri="https://chatgpt.com/dots/"+dot;
let now=1000; const realNow=Date.now; Date.now=()=>now;
const local={},session={},events={};
const area=o=>({async get(k){return {[k]:structuredClone(o[k])}},async set(v){Object.assign(o,structuredClone(v))}});
globalThis.chrome={
 runtime:{id:"dot-live-test",getURL:p=>"chrome-extension://dot-live-test/"+p,
 onMessage:{addListener:f=>events.message=f},onInstalled:{addListener(){}},onStartup:{addListener(){}},
 connectNative(){throw Error("Dot cannot use native host")},getContexts:async()=>[{}]},
 storage:{local:area(local),session:area(session)},
 tabs:{onRemoved:{addListener:f=>events.remove=f},onUpdated:{addListener:f=>events.update=f},
 get:async id=>({id,url:uri}),query:async()=>[],
 sendMessage:async()=>({ok:true})},
 action:{onClicked:{addListener(){}}},offscreen:{createDocument:async()=>{}},
 alarms:{onAlarm:{addListener(){}},create(){}},
 webRequest:Object.fromEntries(["onBeforeRequest","onBeforeSendHeaders","onCompleted","onErrorOccurred"].map(x=>[x,{addListener(){}}]))
};
await import("../extension/background.mjs");
const prefix="a".repeat(32)+"~"+"b".repeat(32)+"~CalpicoMessage~Sentinel_";
const initialSelf=prefix+"1".repeat(32),initialDot=prefix+"2".repeat(32),
 newSelf=prefix+"3".repeat(32),newDot=prefix+"4".repeat(32);
const obs=(extra={})=>({lastSelf:initialSelf,lastDot:initialDot,lastDotText:"visible_hash",
 dotAfterSelf:true,typing:false,composerReady:true,editorEmpty:true,hasAttachments:false,completeUI:true,routeOk:true,...extra});
const call=(op,extra={})=>new Promise(resolve=>events.message({channel:"lc5s",op,...extra},
 {id:"dot-live-test",tab:{id:55,url:uri,title:"Yesko — Dot"}},resolve));
test("a real click starts Dot UI-only run then one observed reply yields one durable send",async()=>{
 const s=await call("start",{startId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",observation:obs()});
 assert.equal(s.ok,true);
 assert.equal(s.phase,"waiting-final");
 assert.equal(s.mode,"dots");
 assert.equal((await call("status")).phase,"waiting-final");
 now=5999;
 assert.equal((await call("dot_observe",{runId:s.runId,observation:obs()})).action??null,null);
 now=6000;
 const send=await call("dot_observe",{runId:s.runId,observation:obs()});
 assert.equal(send.action,"send");
 assert.equal(send.phase,"submitting");
 assert.equal((await call("dot_observe",{runId:s.runId,observation:obs()})).action??null,null);
 const ack=await call("dot_observe",{runId:s.runId,observation:obs({
    lastSelf:newSelf,selfIsContinue:true,dotAfterSelf:false})});
 assert.equal(ack.phase,"verifying");
 now=9000;
 const terminal=await call("dot_observe",{runId:s.runId,observation:obs({
    lastSelf:newSelf,lastDot:newDot,lastDotText:"",
    selfIsContinue:true,dotAfterSelf:true})});
 assert.equal(terminal.phase,"stopped");
 assert.equal(terminal.sent,1);
 assert.equal((await call("status")).phase,"stopped");
 const repeat=await call("dot_observe",{runId:s.runId,observation:obs()});
 assert.notEqual(repeat.action,"send");
});
test("Dot status/reopen is passive, replayed start cannot silently restart",async()=>{
 const s=await call("status");
 assert.equal(s.phase,"stopped");
 const attempt=await call("start",{startId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",observation:obs()});
 assert.notEqual(attempt.phase,"waiting-final");
});
test("stopping a run when tab closes is fail-closed",async()=>{
 now=10000;
 const current=await call("start",{startId:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    restartOf:(await call("status")).runId,restartPhase:"stopped",observation:obs()});
 assert.equal(current.phase,"waiting-final");
 events.remove(55);
 await new Promise(r=>setTimeout(r,5));
 assert.notEqual((await call("status")).phase,"waiting-final");
});
