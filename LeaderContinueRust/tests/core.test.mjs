import test from "node:test";
import assert from "node:assert/strict";
import {
  INTERVAL_MS, startTab, markCaptured, decideFinal, resetAfterReply, ownsChat
} from "../extension/core.mjs";
const A="https://chatgpt.com/g/g-p-11111111111111111111111111111111-agents/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const B="https://chatgpt.com/c/bbbbbbbb-cccc-dddd-eeee-ffffffffffff";

test("Start immediately enters red capture state; no slider or API key",()=>{
 const a=startTab({tabId:7,url:A,now:1000,runId:"run7"});
 assert.equal(INTERVAL_MS,5000);
 assert.equal(a.phase,"capturing");
 assert.equal(a.captureReady,false);
 assert.equal(a.nextAt,null);
 assert.equal(a.tabId,7);
 assert.equal(a.project,"g-p-11111111111111111111111111111111");
});
test("capture never starts a POST; final nonempty first seen schedules at +5sec",()=>{
 const a=markCaptured(startTab({tabId:7,url:A,now:1000,runId:"run7"}),2000);
 assert.equal(a.phase,"waiting-final");
 assert.equal(a.captureReady,true);
 const pending=decideFinal(a,{kind:"pending"},6000);
 assert.equal(pending.action,"wait");
 const first=decideFinal(a,{kind:"nonempty",user:"u",messageId:"m1"},6000);
 assert.equal(first.action,"wait");
 assert.equal(first.session.nextAt,11000);
 const early=decideFinal(first.session,{kind:"nonempty",user:"u",messageId:"m1"},10999);
 assert.equal(early.action,"wait");
 const due=decideFinal(first.session,{kind:"nonempty",user:"u",messageId:"m1"},11000);
 assert.equal(due.action,"send");
 assert.equal(due.session.phase,"preparing");
});
test("empty final immediately STOPS; missing final does NOT count as empty",()=>{
 const a=markCaptured(startTab({tabId:2,url:B,now:0,runId:"run2"}),100);
 assert.equal(decideFinal(a,{kind:"pending"},6000).action,"wait");
 const empty=decideFinal(a,{kind:"empty",user:"u",messageId:"m1"},6000);
 assert.equal(empty.action,"stop");
 assert.equal(empty.session.phase,"stopped");
 const unknown=decideFinal(a,{kind:"unknown"},6000);
 assert.equal(unknown.action,"review");
});
test("completed reply starts a NEW 5sec wait, and duplicates are forbidden",()=>{
 const s=markCaptured(startTab({tabId:3,url:B,now:0,runId:"run3"}),100);
 const next=resetAfterReply(s,{kind:"nonempty",user:"u2",messageId:"new-final"},30000);
 assert.equal(next.phase,"waiting-final");
 assert.equal(next.nextAt,35000);
 assert.equal(decideFinal(next,{kind:"nonempty",user:"u2",messageId:"new-final"},34999).action,"wait");
 assert.equal(decideFinal(next,{kind:"nonempty",user:"u2",messageId:"new-final"},35000).action,"send");
 const empty=resetAfterReply(s,{kind:"empty",user:"u2",messageId:"new-final"},30000);
 assert.equal(empty.phase,"stopped");
});
test("tabs own independent states; same chat across two tabs is conflict",()=>{
 const one=startTab({tabId:5,url:A,now:1000,runId:"x"});
 const two=startTab({tabId:6,url:B,now:1000,runId:"y"});
 assert.notEqual(one.chat,two.chat);
 assert.equal(ownsChat({5:one,6:two},one.chat,7),true);
 assert.equal(ownsChat({5:one,6:two},two.chat,7),true);
 assert.equal(ownsChat({5:one,6:two},two.chat,6),false);
});

test("uncertain prior send locks the same chat across tabs",()=>{
 const a=startTab({tabId:5,url:A,now:0,runId:"x"});
 const unknown={...a,phase:"review",reason:"Possible earlier send"};
 assert.equal(ownsChat({5:unknown},a.chat,6),true);
 assert.equal(ownsChat({5:unknown},a.chat,5),false);
});

test("Captured UI continue waits for its own final instead of an older user reply",()=>{
 const before=startTab({tabId:8,url:A,now:0,runId:"bootstrap"});
 const captured=markCaptured(before,100,"bootstrap-user-8");
 const result=decideFinal(captured,{kind:"other-user",user:"old-user"},5000);
 assert.equal(result.action,"wait");
 assert.equal(result.session.nextAt,null);
 assert.equal(result.session.phase,"waiting-final");
 const finished=decideFinal(result.session,{kind:"nonempty",user:"bootstrap-user-8",messageId:"assistant-new"},6000);
 assert.equal(finished.action,"wait");
 assert.equal(finished.session.nextAt,11000);
});

test("HTTP stream completes with no assistant final: stop after five-second settle",()=>{
 const started=markCaptured(startTab({tabId:2,url:B,now:0,runId:"blank"}),1000,"bootstrap-user");
 const done={...started,bootstrapStreamCompletedAt:2000};
 assert.equal(decideFinal(done,{kind:"pending",user:"bootstrap-user"},6999).action,"wait");
 assert.equal(decideFinal(done,{kind:"pending",user:"bootstrap-user"},7000).action,"wait");
 const verdict=decideFinal(done,{kind:"pending",user:"bootstrap-user"},7000,{uiIdle:true});
 assert.equal(verdict.action,"stop");
 assert.equal(verdict.session.phase,"stopped");
 assert.match(verdict.session.reason,/no (visible )?text|without any text/i);
});
test("a completed stream is not proof of blank when the current user differs",()=>{
 const started=markCaptured(startTab({tabId:2,url:B,now:0,runId:"blank"}),1000,"bootstrap-user");
 const done={...started,bootstrapStreamCompletedAt:2000};
 assert.notEqual(decideFinal(done,{kind:"other-user",user:"prior-user"},9000).action,"stop");
});

test("new capture clears stale completion markers from previous UI turn",()=>{
 const first=markCaptured(startTab({tabId:9,url:B,now:0,runId:"reuse"}),1000,"one");
 const previous={...first,phase:"capturing",bootstrapStreamCompletedAt:2000,finalId:"old-final",finalUser:"one"};
 const next=markCaptured(previous,4000,"two");
 assert.equal(next.bootstrapStreamCompletedAt,null);
 assert.equal(next.finalId,null);
 assert.equal(next.finalUser,null);
 assert.equal(next.bootstrapUserId,"two");
});
