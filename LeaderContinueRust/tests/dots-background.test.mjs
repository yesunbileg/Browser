import test from "node:test";
import assert from "node:assert/strict";
const id="account_123~yesko-dot";
const dotUrl="https://chatgpt.com/dots/"+id;
const store={},session={},listeners={};
let nativeCalls=0,networkCalls=0,tabActions=0;
const area=o=>({
  async get(key){return {[key]:structuredClone(o[key])};},
  async set(fields){Object.assign(o,structuredClone(fields));}
});
globalThis.chrome={
 runtime:{id:"dots-safe-test",getURL:p=>"chrome-extension://dots-safe-test/"+p,
  onMessage:{addListener:f=>listeners.message=f},
  onInstalled:{addListener(){}},onStartup:{addListener(){}},
  connectNative(){nativeCalls++;throw Error("native is forbidden for Dot")},
  getContexts:async()=>[{}]},
 storage:{local:area(store),session:area(session)},
 tabs:{onRemoved:{addListener(){}},onUpdated:{addListener(){}},
   get:async id=>({id,url:dotUrl}),
   query:async q=>q?.active?[{id:55,url:dotUrl,title:"Yesko — Dot"}]:[],
   update:async()=>{tabActions++;},
   create:async()=>{tabActions++;},sendMessage:async()=>({ok:false})},
 action:{onClicked:{addListener(){}}},
 offscreen:{createDocument:async()=>{}},
 alarms:{onAlarm:{addListener(){}},create(){}},
 webRequest:Object.fromEntries(["onBeforeRequest","onBeforeSendHeaders","onCompleted","onErrorOccurred"]
  .map(n=>[n,{addListener(){networkCalls++;}}]))
};
await import("../extension/background.mjs");
const fromTab=(op,uri=dotUrl)=>new Promise(resolve=>listeners.message(
 {channel:"lc5s",op,startId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},
 {id:"dots-safe-test",tab:{id:55,url:uri,title:"Yesko — Dot"}},resolve));
const fromPopup=(op,chat=id)=>new Promise(resolve=>listeners.message(
 {channel:"lc5s-popup",op,chat},
 {id:"dots-safe-test",url:"chrome-extension://dots-safe-test/popup.html"},resolve));

test("Dots page is recognized and listed without sending or starting native agent",async()=>{
 const first=await fromTab("status");
 assert.equal(first.ok,true);
 assert.equal(first.phase,"stopped");
 assert.equal(first.mode,"dots");
 assert.match(first.reason,/UI-only continuation/i);
 assert.equal(store.lc5s_registry_v1[id].url,dotUrl);
 const listing=await fromPopup("list");
 assert.equal(listing.ok,true);
 assert.equal(listing.rows.find(r=>r.chat===id).phase,"stopped");
 assert.equal(nativeCalls,0);
 assert.equal(tabActions,0);
});
test("Dots cannot fall through to ChatGPT or native continue",async()=>{
 const result=await fromTab("start");
 assert.equal(result.ok,false);
 assert.match(result.error,/Verified Dot room UI required/i);
 const popup=await fromPopup("on");
 assert.equal(popup.ok,false);
 assert.match(popup.error,/Open the Dot room/i);
 assert.equal(nativeCalls,0);
 assert.equal(tabActions,0);
 assert.equal((await fromTab("status")).phase,"stopped");
});
test("removing a Dot list row persists until explicit Add, without starting automation",async()=>{
 assert.equal((await fromPopup("remove")).ok,true);
 assert.equal(store.lc5s_registry_v1[id],undefined);
 await fromTab("status");
 assert.equal(store.lc5s_registry_v1[id],undefined,"status polling must not undo X");
 const added=await fromPopup("start-current");
 assert.equal(added.ok,true);
 assert.match(added.notice,/automatic sending is disabled/i);
 assert.equal(store.lc5s_registry_v1[id].phase,"stopped");
 assert.equal(nativeCalls,0);
});
test("Dots home and unknown dot paths cannot acquire an active session",async()=>{
 assert.equal((await fromTab("start","https://chatgpt.com/dots/home")).ok,false);
 assert.equal((await fromTab("status","https://chatgpt.com/dots/unknown")).ok,false);
 assert.equal(nativeCalls,0);
 assert.equal(store.lc5s_sessions,undefined);
});
