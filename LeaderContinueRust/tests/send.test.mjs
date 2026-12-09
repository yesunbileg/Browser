import test from "node:test";
import assert from "node:assert/strict";

const CHAT="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const PROJECT="g-p-11111111111111111111111111111111";
const CHAT_URL="https://chatgpt.com/g/"+PROJECT+"-agents/c/"+CHAT;
const persistent={},ephemeral={},events={};
let finalUser="old-user", finalText="prior assistant reply",sent=0,posts=[],emptyAfter=false,turnstileRequired=false,uiFallbacks=[],fullNotice=false,proofRequired=true,tabOpen=true,uiCalls=0;
const area=value=>({
 async get(k){return {[k]:value[k]}},
 async set(entries){Object.assign(value,structuredClone(entries))}
});
globalThis.chrome={
 action:{onClicked:{addListener(){}}},
 runtime:{id:"test-lc5",connectNative(){let cb;return {
   onMessage:{addListener(fn){cb=fn}},onDisconnect:{addListener(){}},
   postMessage(m){queueMicrotask(()=>cb({id:m.id,ok:true,project:"g-p-00000000000000000000000000000000",mode:"omnimcp-project"}))}}},
  getURL:p=>"chrome-extension://test-lc5/"+p,
  getContexts:async()=>[{documentUrl:"chrome-extension://test-lc5/clock.html"}],
  onMessage:{addListener:f=>events.message=f},
  onInstalled:{addListener(){}},onStartup:{addListener(){}}},
 storage:{local:area(persistent),session:area(ephemeral)},
 alarms:{create(){},onAlarm:{addListener(){}}},
 offscreen:{async createDocument(){}},
 tabs:{onRemoved:{addListener:f=>events.closed=f},onUpdated:{addListener:f=>events.updated=f},
  get:async id=>{if(!tabOpen)throw Error("tab closed");return {id,url:CHAT_URL}},
  sendMessage:async(id,m)=>{uiCalls++;if(!tabOpen)throw Error("tab closed");if(m.op==="ui_conversation_limit")return {ok:true,full:fullNotice};if(m.op==="ui_idle_check")return {ok:true,idle:true};uiFallbacks.push({id,op:m.op,chat:m.chat});return {ok:true}}},
 webRequest:{onBeforeRequest:{addListener:f=>events.beforeBody=f},
  onBeforeSendHeaders:{addListener:f=>events.beforeHead=f},
  onCompleted:{addListener:f=>events.completed=f},
  onErrorOccurred:{addListener:f=>events.networkError=f}},
};
const conv=()=>({conversation_id:CHAT,gizmo_id:PROJECT,current_node:"a-final",mapping:{
 "a-final":{parent:"u-final",message:{id:"a-final",author:{role:"assistant"},
    recipient:"all",channel:"final",end_turn:true,status:"finished_successfully",
    metadata:{},content:{content_type:"text",parts:[finalText]}}},
 "u-final":{parent:null,message:{id:finalUser,author:{role:"user"},
    content:{content_type:"text",parts:["continue"]}}}
}});
const ok=data=>new Response(JSON.stringify(data),{
 status:200,headers:{"content-type":"application/json"}});
globalThis.fetch=async(url,options)=>{
 const path=new globalThis.URL(url).pathname;
 if(path==="/backend-api/conversations/"+CHAT)return ok(conv());
 if(path==="/backend-api/sentinel/chat-requirements/prepare")
    return ok({prepare_token:"seed-token",turnstile:{required:turnstileRequired},proofofwork:{required:proofRequired,seed:"test-seed",difficulty:"ffffffff"}});
 if(path==="/backend-api/sentinel/chat-requirements/finalize")return ok({token:"verified"});
 if(path==="/backend-api/f/conversation/prepare")return ok({conduit_token:"ready"});
 if(path==="/backend-api/f/conversation"){
   const body=JSON.parse(options.body);
   assert.equal(body.conversation_id,CHAT);
   assert.equal(body.messages[0].content.parts[0],"continue");
   sent++;
   posts.push({method:options.method,id:body.messages[0].id});
   finalUser=body.messages[0].id;
   finalText=emptyAfter?"":"confirmed reply number "+sent;
   return new Response("data: "+JSON.stringify({conversation_id:CHAT})+"\n\ndata: [DONE]\n\n",
     {status:200,headers:{"content-type":"text/event-stream"}});
 }
 throw Error("Unexpected mock HTTP "+url);
};
await import("../extension/background.mjs");
const message=(op)=>new Promise(resolve=>{
 const result=events.message({channel:"lc5s",op},
   {id:"test-lc5",tab:{id:22,url:CHAT_URL},url:CHAT_URL},resolve);
 assert.equal(result,true);
});
const beat=()=>new Promise(resolve=>{
 events.message({channel:"lc5s-heartbeat"},
   {id:"test-lc5",url:"chrome-extension://test-lc5/clock.html"},resolve);
});
async function autoCapture(){
 const body={model:"auto",conversation_id:CHAT,gizmo_id:PROJECT,
  parent_message_id:"root",messages:[{id:"bootstrap-user-22",author:{role:"user"},content:{parts:["SECRET USER INPUT"]}}]};
 const bytes=new TextEncoder().encode(JSON.stringify(body)).buffer;
 events.beforeBody({tabId:22,method:"POST",requestId:"network-22",
   requestBody:{raw:[{bytes}]}});
 const token="gAAAAAB"+btoa(JSON.stringify(Array.from({length:25},(_,i)=>i)))+"~S";
 await events.beforeHead({tabId:22,requestId:"network-22",requestHeaders:[
  {name:"authorization",value:"Bearer test"}, {name:"openai-sentinel-proof-token",value:token}
 ]});
 for(let i=0;i<70;i++){
  if((await message("status")).captureReady)return;
  await new Promise(r=>setTimeout(r,3));
 }
 throw Error("Capture was never completed");
}
async function forceDue(){
 const all=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 assert.ok(all[22]);
 all[22]={...all[22],nextAt:Date.now()-1000,nextPollAt:0};
 await chrome.storage.local.set({lc5s_sessions:all});
}
test("Start -> red capture -> real request captured -> 5s delay -> one continue",async()=>{
 assert.equal((await message("start")).phase,"capturing");
 await autoCapture();
 assert.equal((await message("status")).captureReady,true);
 assert.doesNotMatch(JSON.stringify(ephemeral),/SECRET USER INPUT/);
 await beat();
 const tooEarly=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions[22];
 assert.equal(tooEarly.phase,"waiting-final");
 assert.equal(tooEarly.nextAt,null,"Must not schedule from the previous unrelated final");
 assert.equal(sent,0);
 finalUser="bootstrap-user-22";
 finalText="First UI continue completed";
 const pending=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 pending[22].nextPollAt=0;
 await chrome.storage.local.set({lc5s_sessions:pending});
 await beat();
 const first=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions[22];
 assert.equal(first.phase,"waiting-final");
 assert.ok(first.nextAt>Date.now());
 assert.equal(sent,0);
 await forceDue();
 await beat();
 const done=(await message("status"));
 assert.equal(done.phase,"waiting-final",JSON.stringify(done));
 assert.equal(done.sent,1);
 assert.equal(sent,1);
 assert.equal(posts.length,1);
 await beat();
 assert.equal(sent,1,"no duplicate continue before next five seconds");
});
test("a completed empty textual assistant response stops without a repeat",async()=>{
 emptyAfter=true;
 await forceDue();
 await beat();
 const current=await message("status");
 assert.equal(current.phase,"stopped",JSON.stringify(current));
 assert.match(current.reason,/without any text/i);
 assert.equal(sent,2);
 await beat();
 assert.equal(sent,2);
});

test("real Turnstile requirement safely invokes ordinary ChatGPT UI fallback instead of raw POST",async()=>{
 assert.equal((await message("start")).phase,"capturing");
 await autoCapture();
 const before=sent;
 await beat();
 finalUser="bootstrap-user-22"; finalText="UI final text before fallback";
 const fresh=(await chrome.storage.local.get("lc5s_sessions")).lc5s_sessions;
 fresh[22].nextPollAt=0;
 await chrome.storage.local.set({lc5s_sessions:fresh});
 await beat();
 await forceDue();
 turnstileRequired=true;
 await beat();
 const result=await message("status");
 assert.equal(result.phase,"capturing",JSON.stringify(result));
 assert.equal(sent,before,"do not send raw HTTPS POST during Turnstile");
 assert.equal(uiFallbacks.length,1);
 assert.equal(uiFallbacks[0].id,22);
 assert.equal(uiFallbacks[0].op,"ui_fallback_continue");
 assert.equal(uiFallbacks[0].chat,CHAT);
 await beat();
 assert.equal(uiFallbacks.length,1,"no duplicate UI fallback before capture");
 turnstileRequired=false;
 await message("stop");
});

test("terminal conversation limit wins over an older text reply and sends nothing",async()=>{
 assert.equal((await message("start")).phase,"capturing");
 await autoCapture();
 finalUser="bootstrap-user-22";finalText="completed text";
 const fresh=persistent.lc5s_sessions;
 fresh[22].nextPollAt=0;
 await beat();await forceDue();
 const before=sent,uiBefore=uiFallbacks.length;
 fullNotice=true;
 await beat();
 const result=await message("status");
 assert.equal(result.phase,"stopped",JSON.stringify(result));
 assert.match(result.reason,/maximum length/i);
 assert.equal(result.captureReady,false);
 assert.equal(sent,before);
 assert.equal(uiFallbacks.length,uiBefore);
 await beat();
 assert.equal(sent,before);
 fullNotice=false;
});

const detachedKey="chat:"+CHAT;
const detached=()=>persistent.lc5s_sessions[detachedKey];
async function waitDetached(){
 for(let i=0;i<100;i++){if(detached())return;await new Promise(r=>setTimeout(r,3))}
 throw Error("No detached session");
}
async function scheduleDetached(){
 finalUser="bootstrap-user-22";finalText="Confirmed captured response";
 persistent.lc5s_sessions[detachedKey].nextPollAt=0;
 await beat();
 assert.equal(detached().phase,"waiting-final");
 assert.ok(detached().nextAt>Date.now());
}
async function startAndDetach(navigate=false){
 tabOpen=true;emptyAfter=false;proofRequired=false;turnstileRequired=false;
 assert.equal((await message("start")).phase,"capturing");
 await autoCapture();
 const run=persistent.lc5s_sessions[22].runId;
 if(navigate)events.updated(22,{url:"https://chatgpt.com/c/bbbbbbbb-cccc-dddd-eeee-ffffffffffff"},{id:22,url:"https://chatgpt.com/c/bbbbbbbb-cccc-dddd-eeee-ffffffffffff"});
 else {tabOpen=false;events.closed(22)}
 await waitDetached();
 assert.equal(persistent.lc5s_sessions[22],undefined);
 assert.equal(detached().runId,run);
 assert.equal(detached().phase,"waiting-final");
 assert.equal(detached().captureReady,true);
 assert.equal(ephemeral.lc5s_capture[detachedKey].runId,run);
 assert.equal(ephemeral.lc5s_capture[22],undefined);
}
test("captured run keeps polling after tab closes, and continues if mock server requires no verification",async()=>{
 await startAndDetach();
 const n=sent,calls=uiCalls;
 await scheduleDetached();
 detached().nextAt=Date.now()-1;detached().nextPollAt=0;
 await beat();
 assert.equal(sent,n+1);assert.equal(uiCalls,calls);
 assert.equal(detached().phase,"waiting-final");
 assert.equal(detached().captureReady,true);
 await beat();assert.equal(sent,n+1);
 // Explicit blank final for the same user stops the detached run.
 finalText="";detached().nextPollAt=0;
 await beat();assert.equal(detached().phase,"stopped");
 assert.equal(sent,n+1);
});
test("PWA route change preserves capture and pauses only when server asks for verification",async()=>{
 await startAndDetach(true);
 const n=sent,calls=uiCalls;
 await scheduleDetached();
 detached().nextAt=Date.now()-1;detached().nextPollAt=0;
 turnstileRequired=true;
 await beat();
 assert.equal(detached().phase,"paused");
 assert.match(detached().reason,/verification/i);
 assert.equal(sent,n);assert.equal(uiCalls,calls);
 assert.ok(ephemeral.lc5s_capture[detachedKey]);
 await beat();assert.equal(sent,n);
});
