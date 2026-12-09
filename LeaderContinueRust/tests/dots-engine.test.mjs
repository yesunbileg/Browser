import test from "node:test";
import assert from "node:assert/strict";
import {startDot,observeDot,stopDot} from "../extension/dots_engine.mjs";

const prefix="a".repeat(32)+"~"+"b".repeat(32)+"~CalpicoMessage~Sentinel_";
const self=prefix+"1".repeat(32),dot=prefix+"2".repeat(32),
  newSelf=prefix+"3".repeat(32),newDot=prefix+"4".repeat(32),otherSelf=prefix+"5".repeat(32);
const ready=(options={})=>({lastSelf:self,lastDot:dot,lastDotText:"QA_READY",
  dotAfterSelf:true,typing:false,composerReady:true,editorEmpty:true,hasAttachments:false,
  completeUI:true,...options});

test("explicit ON with a settled visible Dot reply waits 5s then emits a single send intent",()=>{
  let state=startDot(ready(),1000,"run-1");
  assert.equal(state.phase,"waiting-final");
  let r=observeDot(state,ready(),5999);assert.equal(r.action,null);
  r=observeDot(r.state,ready(),6000);
  assert.equal(r.action,"send");
  assert.equal(r.state.phase,"submitting");
  assert.equal(observeDot(r.state,ready(),10000).action,null);
});
test("typing, changed reply, or user's unsent draft cannot trigger continue",()=>{
 let state=startDot(ready({typing:true}),1000,"run-2");
 assert.equal(observeDot(state,ready({typing:true}),40000).action,null);
 let r=observeDot(state,ready(),45000);state=r.state;
 assert.equal(observeDot(state,ready({editorEmpty:false}),51000).action,null);
 state=observeDot(state,ready({lastDotText:"changed"}),52000).state;
 assert.equal(observeDot(state,ready({lastDotText:"changed"}),56000).action,null);
 assert.equal(observeDot(state,ready({lastDotText:"changed"}),57001).action,"send");
});
test("verified new self continue followed by new Dot reply starts next countdown",()=>{
 let {state}=observeDot(startDot(ready(),1000,"run-3"),ready(),6000);
 let r=observeDot(state,ready({lastSelf:newSelf,selfIsContinue:true,dotAfterSelf:false}),6500);
 assert.equal(r.state.phase,"verifying");
 assert.equal(r.state.expectedSelf,newSelf);
 r=observeDot(r.state,ready({lastSelf:newSelf,lastDot:newDot,
  lastDotText:"QA_FIRST",dotAfterSelf:true,selfIsContinue:true}),9000);
 assert.equal(r.state.phase,"waiting-final");
 assert.equal(observeDot(r.state,ready({lastSelf:newSelf,lastDot:newDot,
  lastDotText:"QA_FIRST",dotAfterSelf:true,selfIsContinue:true}),14000).action,"send");
});
test("blank visible new Dot message stops, no fabricated empty response from missing message",()=>{
 let {state}=observeDot(startDot(ready(),1000,"run-4"),ready(),6000);
 state=observeDot(state,ready({lastSelf:newSelf,selfIsContinue:true,dotAfterSelf:false}),7000).state;
 const finished=observeDot(state,ready({lastSelf:newSelf,lastDot:newDot,lastDotText:"",
  dotAfterSelf:true,selfIsContinue:true}),8100);
 assert.equal(finished.state.phase,"stopped");
 assert.equal(finished.action,null);
 const none=observeDot(state,ready({lastSelf:newSelf,dotAfterSelf:false,selfIsContinue:true}),240000);
 assert.equal(none.state.phase,"paused");
 assert.equal(none.action,null);
});
test("route change or tab close is fail-closed and won't restart stopped run",()=>{
 const state=startDot(ready(),1000,"run-5");
 const stopped=stopDot(state,"Tab closed");
 assert.equal(stopped.phase,"stopped");
 assert.equal(observeDot(stopped,ready(),999999).action,null);
 const fail=observeDot(state,ready({routeOk:false}),8000);
 assert.equal(fail.state.phase,"paused");
 assert.equal(fail.action,null);
});
test("missing explicit message IDs or conflicting user message never send",()=>{
 let state=startDot(ready({lastDot:"",lastSelf:""}),0,"run-6");
 assert.equal(observeDot(state,ready({lastDot:"",lastSelf:""}),100000).action,null);
 state=startDot(ready(),0,"run-7");
 assert.equal(observeDot(state,ready({lastSelf:otherSelf,dotAfterSelf:false}),7000).action,null);
});

test("temporary Dots UUID must not become the confirmed user turn",()=>{
 const pending="4632d446-5811-4fbc-b8c1-d8fc13a7260f";
 let {state}=observeDot(startDot(ready(),1000,"run-new"),ready(),6000);
 let first=observeDot(state,ready({lastSelf:pending,selfIsContinue:true,dotAfterSelf:false}),6500);
 assert.equal(first.state.phase,"submitting", "A temporary UUID is not the committed message ID");
 assert.equal(first.state.sent,0);
 let confirmed=observeDot(first.state,ready({lastSelf:newSelf,selfIsContinue:true,dotAfterSelf:false}),8000);
 assert.equal(confirmed.state.phase,"verifying");
 assert.equal(confirmed.state.expectedSelf,newSelf);
 assert.equal(confirmed.state.sent,1);
 const after=observeDot(confirmed.state,ready({lastSelf:newSelf,lastDot:newDot,
   lastDotText:"DOT_QA_FIRST",dotAfterSelf:true,selfIsContinue:true}),9200);
 assert.equal(after.state.phase,"waiting-final");
 assert.equal(after.state.lastSelf,newSelf);
});

test("optimistic UUID with missing provisional text waits for canonical user ID",()=>{
 const provisional="4632d446-5811-4fbc-b8c1-d8fc13a7260f";
 let {state}=observeDot(startDot(ready(),1000,"run-pending"),ready(),6000);
 let r=observeDot(state,ready({lastSelf:provisional,selfIsContinue:false,dotAfterSelf:false}),6250);
 assert.equal(r.state.phase,"submitting");
 assert.equal(r.state.sent,0);
 r=observeDot(r.state,ready({lastSelf:newSelf,selfIsContinue:true,dotAfterSelf:false}),7250);
 assert.equal(r.state.phase,"verifying");
 assert.equal(r.state.sent,1);
 assert.equal(r.state.expectedSelf,newSelf);
});

test("a canonical non-continue user message ends in review without claiming send",()=>{
 let {state}=observeDot(startDot(ready(),1000,"run-other"),ready(),6000);
 const r=observeDot(state,ready({lastSelf:otherSelf,selfIsContinue:false,dotAfterSelf:false}),6250);
 assert.equal(r.state.phase,"review");
 assert.equal(r.state.sent,0);
 assert.equal(r.action,null);
});
