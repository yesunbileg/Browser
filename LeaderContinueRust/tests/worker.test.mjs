import test from "node:test";
import assert from "node:assert/strict";

const A="https://chatgpt.com/g/g-p-11111111111111111111111111111111-agents/c/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const B="https://chatgpt.com/c/bbbbbbbb-cccc-dddd-eeee-ffffffffffff";
let callback, ticks,toolbarClick,tabRemoved,tabUpdated; const toolbarMessages=[];
const sessions={}, ephemeral={};
const storage=area=>({
  async get(k){return {[k]:area[k]}},
  async set(v){Object.assign(area,structuredClone(v))}
});
const chrome={
 action:{onClicked:{addListener(f){toolbarClick=f}}},
 runtime:{id:"lc5s-test",connectNative(){return {
   onMessage:{addListener(fn){this.onNativeMessage=fn}},
   onDisconnect:{addListener(){}},postMessage(m){const callback=this.onMessage.onNativeMessage;queueMicrotask(()=>callback({id:m.id,ok:true,project:"g-p-00000000000000000000000000000000",mode:"omnimcp-project"}))}}},onMessage:{addListener(fn){callback=fn}},
   onInstalled:{addListener(){}},onStartup:{addListener(){}},
   getURL(path){return "chrome-extension://lc5s-test/"+path},
   async getContexts(){return [{documentUrl:"chrome-extension://lc5s-test/clock.html"}]}},
 storage:{local:storage(sessions),session:storage(ephemeral)},
 offscreen:{async createDocument(){}},
 alarms:{create(){},onAlarm:{addListener(f){ticks=f}}},
 tabs:{onRemoved:{addListener(fn){tabRemoved=fn}},onUpdated:{addListener(fn){tabUpdated=fn}},
  async get(id){return {id,url:[11,21,41,51,91,101,111].includes(id)?A:B}},
  async sendMessage(id,message){toolbarMessages.push({id,message});
    if(message.op==="ui_idle_check")return {ok:true,idle:globalThis.mockUiIdle!==false};
  }},
 webRequest:{onBeforeRequest:{addListener(fn){globalThis.captureBody=fn}},
   onBeforeSendHeaders:{addListener(fn){globalThis.captureHeaders=fn}},
   onCompleted:{addListener(fn){globalThis.captureDone=fn}},
   onErrorOccurred:{addListener(fn){globalThis.captureError=fn}}},
};
globalThis.chrome=chrome;
await import("../extension/background.mjs");
async function message(tabId,url,op,more={}){
 return new Promise((resolve,reject)=>{
  const output=callback({op,channel:"lc5s",...more},
    {id:"lc5s-test",tab:{id:tabId,url},url},resolve);
  if(output!==true)reject(Error("not asynchronous"));
 });
}
test("each tab Start auto captures immediately with fixed five-second interval",async()=>{
 const a=await message(11,A,"start");
 const b=await message(12,B,"start");
 assert.equal(a.phase,"capturing");
 assert.equal(a.interval,5000);
 assert.equal(a.captureReady,false);
 assert.equal(b.tabId,12);
 assert.equal(b.phase,"capturing");
 assert.equal((await message(11,A,"status")).phase,"capturing");
 assert.equal((await message(12,B,"status")).phase,"capturing");
});
test("different tab cannot send in the same chat; Stop is scoped to its tab",async()=>{
 const conflict=await message(13,A,"start");
 assert.equal(conflict.ok,false);
 assert.match(conflict.error,/already running/i);
 const stopped=await message(11,A,"stop");
 assert.equal(stopped.phase,"stopped");
 assert.equal((await message(12,B,"status")).phase,"capturing");
 assert.equal((await message(11,A,"status")).phase,"stopped");
});

test("genuine user request automatically completes capture for only its tab",async()=>{
  const a=await message(21,A,"start");
  assert.equal(a.phase,"capturing");
  const profile=Array.from({length:25},(_,i)=>i);
  const token="gAAAAAB"+btoa(JSON.stringify(profile))+"~S";
  const body={model:"auto",gizmo_id:"g-p-11111111111111111111111111111111",
    conversation_id:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    parent_message_id:"old",messages:[{id:"bootstrap-21",author:{role:"user"},content:{parts:["THIS MUST NEVER BE SAVED"]}}]};
  const bytes=new TextEncoder().encode(JSON.stringify(body)).buffer;
  globalThis.captureBody({requestId:"real-user-21",tabId:21,method:"POST",
    requestBody:{raw:[{bytes}]}});
  await globalThis.captureHeaders({requestId:"real-user-21",tabId:21,
    requestHeaders:[{name:"Authorization",value:"Bearer mocked"},
      {name:"openai-sentinel-proof-token",value:token}]});
  for(let i=0;i<80;i++){
    if((await message(21,A,"status")).captureReady)break;
    await new Promise(r=>setTimeout(r,3));
  }
  const updated=await message(21,A,"status");
  assert.equal(updated.phase,"waiting-final");
  assert.equal(updated.captureReady,true);
  assert.equal((await message(12,B,"status")).phase,"capturing");
  const secure=(await chrome.storage.session.get("lc5s_capture")).lc5s_capture;
  assert.equal(secure[21].bearer,"Bearer mocked");
  assert.doesNotMatch(JSON.stringify(secure),/THIS MUST NEVER BE SAVED/);
});
test("completed final with zero text stops automatically without POST",async()=>{
 const calls=[];
 globalThis.fetch=async (url,config)=>{
   calls.push({url,method:config?.method});
   if(config?.method!=="GET")throw Error("No POST should be sent for empty reply");
   return new Response(JSON.stringify({
     conversation_id:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
     gizmo_id:"g-p-11111111111111111111111111111111",
     current_node:"a1",mapping:{
       a1:{parent:"u1",message:{id:"a1",author:{role:"assistant"},
         recipient:"all",channel:"final",end_turn:true,status:"finished_successfully",
         metadata:{},content:{content_type:"text",parts:[""]}}},
       u1:{parent:null,message:{id:"bootstrap-21",author:{role:"user"},content:{parts:["continue"]}}}
     }
   }),{status:200,headers:{"Content-Type":"application/json"}});
 };
 // The scheduled offscreen worker controls these checks; no page DOM required.
 await new Promise(resolve=>callback({channel:"lc5s-heartbeat"},
   {id:"lc5s-test",url:chrome.runtime.getURL("clock.html")},resolve));
 let final;
 for(let i=0;i<80;i++){
   final=await message(21,A,"status");
   if(final.phase==="stopped")break;
   await new Promise(r=>setTimeout(r,3));
 }
 assert.equal(final.phase,"stopped",JSON.stringify(final));
 assert.match(final.reason,/without any text/);
 assert.ok(calls.length>0);
 assert.equal(calls.filter(x=>x.method==="POST").length,0);
 assert.equal((await message(12,B,"status")).phase,"capturing");
});

test("uncertain delivery refuses both same-tab restart and other-tab duplicate",async()=>{
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 const old=all[11];
 all[11]={...old,phase:"review",reason:"Delivery uncertain",chat:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"};
 await chrome.storage.local.set({lc5s_sessions:all});
 assert.equal((await message(11,A,"start")).ok,false);
 const other=await message(13,A,"start");
 assert.equal(other.ok,false);
 assert.match(other.error,/already running|review/i);
 assert.equal((await message(11,A,"stop")).phase,"stopped");
 assert.equal((await message(13,A,"start")).phase,"capturing");
 assert.equal((await message(13,A,"stop")).phase,"stopped");
});

test("30-second fallback alarm does not mark an active HTTPS request uncertain",async()=>{
 assert.equal((await message(31,A,"start")).phase,"capturing");
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 all[31]={...all[31],phase:"submitting",reason:"POST currently in flight"};
 await chrome.storage.local.set({lc5s_sessions:all});
 ticks({name:"lc5s-fallback"});
 await new Promise(r=>setTimeout(r,25));
 assert.equal((await message(31,A,"status")).phase,"submitting");
 await message(31,A,"stop");
 const cleanup=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 cleanup[31].phase="stopped";
 await chrome.storage.local.set({lc5s_sessions:cleanup});
});

test("toolbar button opens floating UserJS menu only on a ChatGPT conversation",async()=>{
 assert.equal(typeof toolbarClick,"function");
 await toolbarClick({id:11,url:A});
 await toolbarClick({id:12,url:"https://example.com/"});
 assert.deepEqual(toolbarMessages.filter(x=>x.message.op==="toggleMenu"),[{id:11,message:{op:"toggleMenu"}}]);
});

test("closing tab during POST preserves a review tombstone that blocks same chat elsewhere",async()=>{
 const a=await message(41,A,"start");
 assert.equal(a.phase,"capturing");
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 all[41]={...all[41],phase:"submitting",lastUserId:"outgoing-41"};
 await chrome.storage.local.set({lc5s_sessions:all});
 tabRemoved(41,{isWindowClosing:false});
 await new Promise(resolve=>setTimeout(resolve,30));
 const saved=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 const detached=Object.values(saved).find(v=>v.runId===a.runId);
 assert.equal(saved[41],undefined);
 assert.equal(detached?.phase,"review");
 assert.match(detached.reason,/tab closed|in.?flight|uncertain/i);
 const other=await message(42,A,"start");
 assert.equal(other.ok,false);
 assert.equal((await message(42,A,"status")).phase,"review");
 assert.equal((await message(42,A,"stop")).phase,"stopped");
 assert.equal((await message(42,A,"start")).phase,"capturing");
 assert.equal((await message(42,A,"stop")).phase,"stopped");
});
test("navigating away during POST preserves review instead of allowing duplicate",async()=>{
 assert.equal((await message(51,A,"start")).phase,"capturing");
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 all[51]={...all[51],phase:"verifying",lastUserId:"outgoing-51"};
 await chrome.storage.local.set({lc5s_sessions:all});
 tabUpdated(51,{url:"https://example.com"}, {id:51,url:"https://example.com"});
 await new Promise(resolve=>setTimeout(resolve,30));
 const saved=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 assert.equal(saved[51],undefined);
 assert.equal(Object.values(saved).find(v=>v.lastUserId==="outgoing-51")?.phase,"review");
 assert.equal((await message(52,A,"start")).ok,false);
 assert.equal((await message(52,A,"status")).phase,"review");
 assert.equal((await message(52,A,"stop")).phase,"stopped");
 assert.equal((await message(52,A,"start")).phase,"capturing");
 assert.equal((await message(52,A,"stop")).phase,"stopped");
});

test("UI bootstrap failure must put only the owning tab in review",async()=>{
 const run=await message(61,A,"start");
 assert.equal(run.phase,"capturing");
 const denied=await message(61,A,"bootstrap_failed",{runId:"not-current",reason:"draft exists"});
 assert.equal(denied.ok,false);
 assert.equal((await message(61,A,"status")).phase,"capturing");
 const failed=await message(61,A,"bootstrap_failed",{runId:run.runId,reason:"Composer has unsent draft"});
 assert.equal(failed.phase,"review");
 assert.match(failed.reason,/unsent draft/);
 assert.equal((await message(62,A,"start")).ok,false);
 assert.equal((await message(61,A,"stop")).phase,"stopped");
});

test("UI bootstrap intent is durably recorded before the first DOM send",async()=>{
 const started=await message(71,A,"start");
 assert.equal(started.phase,"capturing");
 const denied=await message(71,A,"bootstrap_submit_intent",{runId:"incorrect"});
 assert.equal(denied.ok,false);
 const accepted=await message(71,A,"bootstrap_submit_intent",{runId:started.runId});
 assert.equal(accepted.phase,"bootstrap-sending");
 tabRemoved(71,{isWindowClosing:false});
 await new Promise(resolve=>setTimeout(resolve,25));
 assert.equal((await message(72,A,"status")).phase,"review");
 assert.equal((await message(72,A,"start")).ok,false);
 assert.equal((await message(72,A,"stop")).phase,"stopped");
});

test("UI send with no observed network capture becomes review instead of remaining red forever",async()=>{
 const a=await message(81,A,"start");
 assert.equal(a.phase,"capturing");
 const intent=await message(81,A,"bootstrap_submit_intent",{runId:a.runId});
 assert.equal(intent.phase,"bootstrap-sending");
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 all[81].bootstrapIntentAt=Date.now()-26000;
 await chrome.storage.local.set({lc5s_sessions:all});
 await new Promise(resolve=>callback({channel:"lc5s-heartbeat"},
   {id:"lc5s-test",url:chrome.runtime.getURL("clock.html")},resolve));
 const result=await message(81,A,"status");
 assert.equal(result.phase,"review");
 assert.match(result.reason,/not captured|not observed/i);
 assert.equal((await message(81,A,"stop")).phase,"stopped");
});

test("HTTP-completed blank bootstrap STOPS instead of pending forever",async()=>{
 const started=await message(91,A,"start");
 assert.equal(started.phase,"capturing");
 const body={model:"auto",gizmo_id:"g-p-11111111111111111111111111111111",
   conversation_id:"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
   messages:[{id:"blank-91",author:{role:"user"},content:{parts:["continue"]}}]};
 const bytes=new TextEncoder().encode(JSON.stringify(body)).buffer;
 globalThis.captureBody({requestId:"ui-blank-91",tabId:91,method:"POST",requestBody:{raw:[{bytes}]}});
 const token="gAAAAAB"+btoa(JSON.stringify(Array.from({length:25},(_,i)=>i)))+"~S";
 globalThis.captureHeaders({requestId:"ui-blank-91",tabId:91,
  requestHeaders:[{name:"authorization",value:"Bearer local-test"},
    {name:"openai-sentinel-proof-token",value:token}]});
 for(let i=0;i<80;i++){
  if((await message(91,A,"status")).captureReady)break;
  await new Promise(r=>setTimeout(r,3));
 }
 assert.equal((await message(91,A,"status")).captureReady,true);
 globalThis.captureDone({requestId:"ui-blank-91",tabId:91,method:"POST",statusCode:200});
 for(let i=0;i<80;i++){
  const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
  if(all[91].bootstrapStreamCompletedAt)break;
  await new Promise(r=>setTimeout(r,3));
 }
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 assert.ok(all[91].bootstrapStreamCompletedAt,"onCompleted must persist HTTP completion");
 all[91].bootstrapStreamCompletedAt=Date.now()-6000;
 all[91].nextPollAt=0;
 await chrome.storage.local.set({lc5s_sessions:all});
 let posts=0;
 globalThis.fetch=async(url,options)=>{
  if(options.method!=="GET"){posts++;throw Error("No POST expected")}
  return new Response(JSON.stringify({conversation_id:body.conversation_id,
    gizmo_id:body.gizmo_id,current_node:"recap",messages:[
     {id:"blank-91",author:{role:"user"},content:{content_type:"text",parts:["continue"]}},
     {id:"recap",author:{role:"assistant"},recipient:"all",
      channel:null,end_turn:false,status:"finished_successfully",
      content:{content_type:"reasoning_recap",content:"hidden reasoning summary"}}
    ],page_info:{has_next_page:false}}),{
    status:200,headers:{"Content-Type":"application/json"}});
 };
 await new Promise(resolve=>callback({channel:"lc5s-heartbeat"},
  {id:"lc5s-test",url:chrome.runtime.getURL("clock.html")},resolve));
 const done=await message(91,A,"status");
 assert.equal(done.phase,"stopped",JSON.stringify(done));
 assert.match(done.reason,/no visible text/i);
 assert.equal(posts,0);
});

test("HTTP 200 stream then browser abort still verifies assistant final",async()=>{
 const a=await message(101,A,"start");
 assert.equal(a.phase,"capturing");
 const reqId="abort-101",body={
  model:"auto",conversation_id:a.chat,gizmo_id:"g-p-11111111111111111111111111111111",
  messages:[{id:"u-101",author:{role:"user"},content:{parts:["continue"]}}]
 };
 const bytes=new TextEncoder().encode(JSON.stringify(body)).buffer;
 globalThis.captureBody({requestId:reqId,tabId:101,method:"POST",
   requestBody:{raw:[{bytes}]}});
 const token="gAAAAAB"+btoa(JSON.stringify(Array.from({length:25},(_,i)=>i)))+"~S";
 globalThis.captureHeaders({requestId:reqId,tabId:101,requestHeaders:[
   {name:"authorization",value:"Bearer fake"},
   {name:"openai-sentinel-proof-token",value:token}
 ]});
 for(let i=0;i<70;i++){
  if((await message(101,A,"status")).captureReady)break;
  await new Promise(r=>setTimeout(r,3));
 }
 const beforeAbort=await message(101,A,"status");
 assert.equal(beforeAbort.phase,"waiting-final",JSON.stringify(beforeAbort));
 globalThis.captureError({requestId:reqId,tabId:101,method:"POST",error:"net::ERR_ABORTED"});
 for(let i=0;i<70;i++){
  const a=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions[101];
  if(a.bootstrapTransportErroredAt)break;
  await new Promise(r=>setTimeout(r,3));
 }
 const result=await message(101,A,"status");
 assert.equal(result.phase,"waiting-final","Unconfirmed transport error must first check stored final, not immediately REVIEW");
 assert.match(result.reason,/verif|check/i);
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 all[101].phase="stopped";await chrome.storage.local.set({lc5s_sessions:all});
});

test("aborted UI stream with no final and verified idle STOPs without duplicate",async()=>{
 const a=await message(111,A,"start");assert.equal(a.phase,"capturing");
 const chat=a.chat,project="g-p-11111111111111111111111111111111";
 const body={model:"auto",conversation_id:chat,gizmo_id:project,
   messages:[{id:"u-111",author:{role:"user"},content:{parts:["continue"]}}]};
 const bytes=new TextEncoder().encode(JSON.stringify(body)).buffer;
 const requestId="qa-empty-abort-111";
 globalThis.captureBody({requestId,tabId:111,method:"POST",requestBody:{raw:[{bytes}]}});
 const token="gAAAAAB"+btoa(JSON.stringify(Array.from({length:25},(_,i)=>i)))+"~S";
 globalThis.captureHeaders({requestId,tabId:111,requestHeaders:[
  {name:"authorization",value:"Bearer fake"},
  {name:"openai-sentinel-proof-token",value:token}
 ]});
 for(let i=0;i<50;i++){
  if((await message(111,A,"status")).captureReady)break;
  await new Promise(r=>setTimeout(r,3));
 }
 assert.equal((await message(111,A,"status")).phase,"waiting-final");
 globalThis.captureError({requestId,tabId:111,method:"POST",error:"net::ERR_ABORTED"});
 for(let i=0;i<50;i++){
  if((await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions[111].bootstrapTransportErroredAt)break;
  await new Promise(r=>setTimeout(r,3));
 }
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 assert.ok(all[111].bootstrapTransportErroredAt);
 all[111].bootstrapTransportErroredAt=Date.now()-6000;
 all[111].nextPollAt=0;
 await chrome.storage.local.set({lc5s_sessions:all});
 let posts=0;
 globalThis.fetch=async(url,opts)=>{
  if(opts.method!=="GET"){posts++;throw Error("Unexpected POST")}
  return new Response(JSON.stringify({conversation_id:chat,gizmo_id:project,
    current_node:"r",messages:[
     {id:"u-111",author:{role:"user"},content:{content_type:"text",parts:["continue"]}},
     {id:"r",author:{role:"assistant"},recipient:"all",channel:null,end_turn:false,
      status:"finished_successfully",content:{content_type:"reasoning_recap",content:""}}
    ],page_info:{has_next_page:false}}),{
    status:200,headers:{"content-type":"application/json"}});
 };
 await new Promise(resolve=>callback({channel:"lc5s-heartbeat"},
   {id:"lc5s-test",url:chrome.runtime.getURL("clock.html")},resolve));
 const result=await message(111,A,"status");
 assert.equal(result.phase,"stopped",JSON.stringify(result));
 assert.match(result.reason,/no visible text/i);
 assert.equal(posts,0);
 assert.ok(toolbarMessages.some(x=>x.id===111&&x.message.op==="ui_idle_check"));
});
