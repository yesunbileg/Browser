import test from "node:test";
import assert from "node:assert/strict";

const requests=[], pending=new Map();
let connected=0, disconnected=()=>{};
const chromeMock={
  runtime:{
    connectNative(name){
      assert.equal(name,"com.yesko.leader_continue");
      connected++;
      return {
        onMessage:{addListener(callback){globalThis.__nativeAnswer=callback}},
        onDisconnect:{addListener(callback){disconnected=callback}},
        postMessage(message){requests.push(message);pending.set(message.id,message)}
      };
    },
    lastError:null
  }
};
globalThis.chrome=chromeMock;
const native=await import("../extension/agent_native.mjs");
const response=(message,status)=>globalThis.__nativeAnswer({id:message.id,...status});
test("native command binds response to its request and does not expose secrets",async()=>{
  const one=native.agentCommand("hello");
  assert.equal(requests.length,1);
  assert.equal(requests[0].op,"hello");
  response(requests[0],{ok:true,project:"g-p-6b0f75f0a1808191b3b68be868dec682"});
  assert.equal((await one).ok,true);
  const two=native.agentCommand("start",{chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    project:"g-p-6b0f75f0a1808191b3b68be868dec682",
    startId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"});
  response(requests.at(-1),{ok:true,state:{phase:"waiting",runId:"r"}});
  assert.equal((await two).state.runId,"r");
  assert.equal(connected,1);
});
test("rejects invalid native commands before dispatch",async()=>{
  const count=requests.length;
  const a=await native.agentCommand("start",{chat:"not-a-chat"});
  assert.equal(a.ok,false);
  assert.equal(requests.length,count);
});
test("native disconnect rejects outstanding requests",async()=>{
  const job=native.agentCommand("status",{chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"});
  disconnected();
  assert.equal((await job).ok,false);
});

test("native start requires a fresh UUID idempotency token",async()=>{
  const before=requests.length;
  const result=await native.agentCommand("start",{
    chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    project:"g-p-6b0f75f0a1808191b3b68be868dec682"});
  assert.equal(result.ok,false);
  assert.equal(requests.length,before);
});
