import {INTERVAL_MS,startTab,markCaptured,decideFinal,resetAfterReply,ownsChat,isActive} from "./core.mjs";
import {parseConversationUrl,parseDotUrl,lastUserAndFinal,sanitizedTemplate,buildPayload} from "./protocol.mjs";
import {parseProofProfile,prepareProofProfile,solvePoW} from "./pow.mjs";

import {REGISTRY,cleanTitle,mergeRegistry,detach,publicRows,reviewRisk} from "./registry.mjs";
import {agentCommand} from "./agent_native.mjs";
import {startDot,observeDot,stopDot} from "./dots_engine.mjs";

// Opt-in full reload: only the exact installed Extensions Reloader (Fixed) can ask.
// Unlike management.disable/enable, runtime.reload() re-reads this manifest.
const FULL_RELOADER_ID="hadeabikklmclilacgacokopdmbfdhbp";
const FULL_RELOAD_CHANNEL="extensions-reloader-full-v1";
const FULL_RELOAD_INSTANCE=crypto.randomUUID();
chrome.runtime.onMessageExternal?.addListener((message,sender,reply)=>{
  if(sender?.id!==FULL_RELOADER_ID||message?.channel!==FULL_RELOAD_CHANNEL)return false;
  if(message.action==="probe"){
    reply({ok:true,instance:FULL_RELOAD_INSTANCE,version:chrome.runtime.getManifest().version});
    return false;
  }
  if(message.action==="reload"){
    reply({ok:true,instance:FULL_RELOAD_INSTANCE});
    setTimeout(()=>chrome.runtime.reload(),150);
    return false;
  }
  return false;
});
const ORIGIN="https://chatgpt.com";
const STORE="lc5s_sessions";
const DOT_HIDDEN="lc5s_dots_hidden_v1";
const DOT_RUNS="lc5s_dots_runs_v1";
const SECRET="lc5s_capture";
const ACTIVE = new Set(["capturing","bootstrap-sending","waiting-final","preparing","submitting","verifying"]);
const fetchBusy = new Set();
let readsInFlight=0;
const retryDelay=n=>Math.min(60000,3000*2**Math.min(5,n));
const agentPolled=new Map();
const nativePhase=phase=>({waiting:"waiting-final",sending:"submitting",verifying:"verifying",reconciling:"verifying",
  stopped:"stopped",paused:"paused",review:"review"})[phase]||"review";
function agentView(remote,previous={}){
  if(!remote?.chat||!remote?.runId)return null;
  return {...previous,chat:remote.chat,project:remote.project,
    tabId:null,detached:true,mode:"omnimcp",runId:remote.runId,
    phase:nativePhase(remote.phase),captureReady:false,
    nextAt:remote.nextAt||null,nextPollAt:0,sent:remote.sent||0,
    reason:remote.reason||"",updatedAt:remote.updatedAt||ms()};
}
async function updateAgentFromHost(chat,remote){
  if(!remote?.chat||remote.chat!==chat)return null;
  return lock(async()=>{
    const all=await sessions(),key=detachedKey(chat),current=all[key];
    if(!current||current.mode!=="omnimcp"||current.runId!==remote.runId)return null;
    const updated=agentView(remote,current);
    all[key]=updated;await saveSessions(all);
    return publicView(updated);
  });
}
async function stopNative(chat){
  const result=await agentCommand("stop",{chat});
  if(!result.ok||!result.state)return {ok:false,error:result.error||"Native stop not confirmed"};
  return await updateAgentFromHost(chat,result.state)||{ok:false,error:"Native state changed"};
}

// Dot DM runs are tab-owned UI sessions. They do not use the ChatGPT API or
// the Project-only native worker. The content bridge sends opaque message IDs
// and short text fingerprints, never message bodies or provider credentials.
async function dotRuns(){return (await chrome.storage.local.get(DOT_RUNS))[DOT_RUNS]||{}}
const dotInProgress=s=>["waiting-final","submitting","verifying"].includes(s?.phase);
const validDotID=x=>typeof x==="string"&&x.length>=4&&x.length<=512;
function cleanDotObservation(x){
  if(!x||typeof x!=="object"||Array.isArray(x))return null;
  for(const k of ["lastSelf","lastDot"])
    if(x[k]!=null&&!validDotID(x[k]))return null;
  if(typeof x.lastDotText!=="string"||x.lastDotText.length>128)return null;
  for(const k of ["dotAfterSelf","typing","composerReady","editorEmpty",
                   "hasAttachments","completeUI","routeOk"])
    if(typeof x[k]!=="boolean")return null;
  if(x.selfIsContinue!=null&&typeof x.selfIsContinue!=="boolean")return null;
  return Object.fromEntries(["lastSelf","lastDot","lastDotText","dotAfterSelf","typing",
     "composerReady","editorEmpty","hasAttachments","completeUI","routeOk",
     "selfIsContinue"].map(k=>[k,x[k]??null]));
}
async function persistDot(all,entry){
  all[entry.chat]=entry;
  const previous=await registry();
  const hidden=(await chrome.storage.local.get(DOT_HIDDEN))[DOT_HIDDEN]||{};
  const updates={[DOT_RUNS]:all};
  if(!hidden[entry.chat]){
    previous[entry.chat]={...previous[entry.chat],chat:entry.chat,
      project:null,url:entry.url,title:entry.title,tabId:entry.tabId,
      mode:"dots",phase:entry.phase,reason:entry.reason,
      nextAt:entry.nextAt||0,runId:entry.runId||"",sent:entry.sent||0,
      startedAt:entry.startedAt||ms(),updatedAt:ms()};
    updates[REGISTRY]=previous;
  }
  await chrome.storage.local.set(updates);
}
async function stopDotForTab(tabId,reason,nextDot=null){
  return lock(async()=>{
    const all=await dotRuns();
    for(const row of Object.values(all)){
      if(row.tabId!==tabId||!dotInProgress(row))continue;
      if(nextDot&&nextDot.id===row.chat)continue;
      await persistDot(all,{...stopDot(row,reason),updatedAt:ms()});
    }
  });
}
async function respondToDot(message,sender,dot){
  const tabId=sender.tab.id;
  return lock(async()=>{
    const all=await dotRuns(),current=all[dot.id];
    const oldRows=await registry();
    const hidden=(await chrome.storage.local.get(DOT_HIDDEN))[DOT_HIDDEN]||{};
    if(message.op==="dot_leave"){
      const old=all[message.previousDotId];
      if(old?.tabId!==tabId)return {ok:false,error:"No owned Dot run to leave"};
      if(dotInProgress(old))await persistDot(all,{...stopDot(old,"Dot room changed"),updatedAt:ms()});
      return {ok:true};
    }
    if(message.op==="status"){
      if(current){
        if(current.tabId!==tabId&&dotInProgress(current))
          return {...publicView(current),ok:false,error:"Another Dot tab owns the active run"};
        return publicView(current);
      }
      const reason="Dots room ready; ON enables UI-only continuation while tab is open";
      const row={...oldRows[dot.id],chat:dot.id,project:null,url:dot.url,
        title:cleanTitle(sender.tab.title)||oldRows[dot.id]?.title||"Dot",
        phase:"stopped",tabId,mode:"dots",nextAt:0,runId:"",sent:0,
        reason,updatedAt:ms(),startedAt:oldRows[dot.id]?.startedAt||ms()};
      if(!hidden[dot.id]&&(!oldRows[dot.id]||oldRows[dot.id].url!==dot.url))
        await chrome.storage.local.set({[REGISTRY]:{...oldRows,[dot.id]:row}});
      return publicView(row);
    }
    if(message.op==="stop"){
      if(!current)return {ok:true,phase:"stopped",mode:"dots",chat:dot.id,now:ms()};
      if(current.tabId!==tabId&&dotInProgress(current))
        return {ok:false,error:"Another tab owns this Dot run"};
      const stopped={...stopDot(current,"Stopped by user"),updatedAt:ms()};
      await persistDot(all,stopped);return publicView(stopped);
    }
    if(message.op==="start"){
      const startId=message.startId,obs=cleanDotObservation(message.observation);
      if(typeof startId!=="string"||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(startId))
        return {ok:false,error:"Fresh trusted ON is required"};
      if(!obs||obs.routeOk!==true)return {ok:false,error:"Verified Dot room UI required"};
      if(current?.startId===startId)return publicView(current);
      if(dotInProgress(current)){
        if(current.tabId===tabId)return publicView(current);
        return {ok:false,error:"Dot already running in another tab"};
      }
      if(current?.phase==="review")return {ok:false,error:"Inspect uncertain send before restarting"};
      if(current?.runId&&(message.restartOf!==current.runId||message.restartPhase!==current.phase))
        return {ok:false,error:"Stale restart; fetch current Dot state and click ON"};
      if(hidden[dot.id]){
        delete hidden[dot.id];
        await chrome.storage.local.set({[DOT_HIDDEN]:hidden});
      }
      const fresh={...startDot(obs,ms(),crypto.randomUUID()),chat:dot.id,tabId,
        project:null,url:dot.url,mode:"dots",startId,
        title:cleanTitle(sender.tab.title)||oldRows[dot.id]?.title||"Dot",
        startedAt:ms(),updatedAt:ms()};
      await persistDot(all,fresh);return publicView(fresh);
    }
    if(message.op==="dot_abort"){
      if(!current||current.runId!==message.runId||current.tabId!==tabId)
        return {ok:false,error:"Stale Dot abort"};
      const stopped={...current,phase:"review",nextAt:0,
        reason:"Dot UI send was uncertain; inspect before starting again",updatedAt:ms()};
      await persistDot(all,stopped);return publicView(stopped);
    }
    if(message.op==="dot_observe"){
      if(!current||current.runId!==message.runId||current.tabId!==tabId)
        return {ok:false,error:"Stale or unowned Dot observation"};
      if(!dotInProgress(current))return publicView(current);
      const obs=cleanDotObservation(message.observation);
      if(!obs)return {ok:false,error:"Unverified Dot UI observation"};
      const outcome=observeDot(current,obs,ms());
      if(outcome.state!==current){
        await persistDot(all,{...outcome.state,updatedAt:ms()});
      }
      return {...publicView(outcome.state),action:outcome.action||null};
    }
    return {ok:false,error:"Unsupported Dot control"};
  });
}

const bodies = new Map();
const bootstrapRequests = new Map(); // requestId -> tabId/runId only; no tokens
let stateLock=Promise.resolve();
let clockCreation=null;
const ms=()=>Date.now();
const ownClock=()=>chrome.runtime.getURL("clock.html");
function lock(operation){
  const current=stateLock.then(operation,operation);
  stateLock=current.then(()=>{},()=>{});
  return current;
}
async function sessions(){return (await chrome.storage.local.get(STORE))[STORE]||{}}
async function registry(){return (await chrome.storage.local.get(REGISTRY))[REGISTRY]||{}}
async function saveSessions(all,drop=null){
  const rows=mergeRegistry(await registry(),all);
  if(drop)delete rows[drop];
  await chrome.storage.local.set({[STORE]:all,[REGISTRY]:rows});
}
async function captures(){return (await chrome.storage.session.get(SECRET))[SECRET]||{}}
async function saveCaptures(all){await chrome.storage.session.set({[SECRET]:all})}
const detachedKey=chat=>"chat:"+chat;
function transferAway(all,cap,id,reason){
  const s=all[id];if(!s)return false;
  const key=detachedKey(s.chat);
  if(key===String(id))return false;
  const existing=all[key];
  if(existing&&existing.runId!==s.runId&&(isActive(existing)||existing.phase==="review")){
    // Never replace another active/uncertain owner with an obsolete tab row.
    delete all[id];delete cap[id];return true;
  }
  const captured=s.phase==="waiting-final"&&s.captureReady&&cap[id]?.runId===s.runId;
  const moved=captured?{...s,tabId:null,detached:true,updatedAt:ms(),
    reason:"Background active: "+reason}: {...detach(s,ms(),reason),tabId:null};
  all[key]=moved;
  if(captured)cap[key]=cap[id];else delete cap[key];
  delete all[id];delete cap[id];
  return true;
}
async function restoreAttachment(tabId,route){
  return lock(async()=>{
    const all=await sessions(),own=all[tabId],key=detachedKey(route.id),d=all[key];
    if(own&&(isActive(own)||own.phase==="review"))return;
    if(!d||d.project!==route.project||d.phase!=="waiting-final"||!d.captureReady)return;
    const cap=await captures();if(cap[key]?.runId!==d.runId)return;
    all[tabId]={...d,tabId,detached:false,updatedAt:ms(),reason:"Reattached to open chat; same background run"};
    cap[tabId]=cap[key];delete cap[key];delete all[key];
    await saveCaptures(cap);await saveSessions(all);
  });
}
async function updateCapturedRun(owner,expected,next){
  return lock(async()=>{
    const all=await sessions();
    const entry=Object.entries(all).find(([,s])=>s.runId===owner.runId&&s.chat===owner.chat);
    if(!entry||!expected.includes(entry[1].phase))return false;
    const [key,s]=entry;all[key]=next(s);await saveSessions(all);return true;
  });
}
async function pauseDetached(key,runId,expected,reason){
  return setIfCurrent(key,runId,expected,s=>({...s,phase:"paused",nextAt:null,nextPollAt:0,
    updatedAt:ms(),reason}));
}
const publicView=(s)=>s?{ok:true,tabId:s.tabId,phase:s.phase,chat:s.chat,mode:s.mode||"browser",
  interval:INTERVAL_MS,nextAt:s.nextAt||0,captureReady:!!s.captureReady,
  sent:s.sent||0,reason:s.reason||"",runId:s.runId||"",now:ms()}:
  {ok:true,phase:"idle",interval:INTERVAL_MS,captureReady:false,nextAt:0,reason:""};
async function ensureClock(){
  if(clockCreation)return clockCreation;
  clockCreation=(async()=>{
    const contexts=await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[ownClock()]});
    if(!contexts.length){
      await chrome.offscreen.createDocument({
        url:"clock.html",
        reasons:["WORKERS"],
        justification:"A dedicated Web Worker schedules 5-second per-tab continue checks while Brave is open"
      });
    }
  })();
  try{await clockCreation}catch(e){
    // A simultaneous start may have created the document already.
    const again=await chrome.runtime.getContexts({contextTypes:["OFFSCREEN_DOCUMENT"],documentUrls:[ownClock()]}).catch(()=>[]);
    if(!again.length)throw e;
  }finally{clockCreation=null}
}
async function stopAtConversationLimit(tabId,chat,runId){
  return lock(async()=>{
    const all=await sessions(),cur=all[tabId];
    if(!cur||cur.chat!==chat||cur.runId!==runId||!isActive(cur))
      return {ok:false,error:"Stale conversation limit notification"};
    const stopped={...cur,phase:"stopped",captureReady:false,nextAt:null,nextPollAt:0,
      updatedAt:ms(),reason:"Conversation maximum length reached; start a new chat"};
    all[tabId]=stopped;await saveSessions(all);
    const cap=await captures();delete cap[tabId];await saveCaptures(cap);
    return publicView(stopped);
  });
}
async function respondToTab(message,sender){
  const tabId=sender.tab?.id;
  const url=sender.tab?.url||sender.url;
  const currentChat=parseConversationUrl(url),dot=parseDotUrl(url);
  if(!Number.isInteger(tabId)||sender.id!==chrome.runtime.id)
    return {ok:false,error:"Valid ChatGPT tab required"};
  if(message.op==="dot_leave"){
    const previous=message.previousDotId;
    if(typeof previous!=="string"||!parseDotUrl("https://chatgpt.com/dots/"+previous))
      return {ok:false,error:"Invalid previous Dot room"};
    return lock(async()=>{
      const all=await dotRuns(),run=all[previous];
      if(!run||run.tabId!==tabId)return {ok:false,error:"No owned prior Dot run"};
      if(dotInProgress(run))await persistDot(all,{...stopDot(run,"Dot route changed"),updatedAt:ms()});
      return {ok:true};
    });
  }
  if(!currentChat&&!dot)return {ok:false,error:"Open an existing ChatGPT conversation"};
  if(dot)return respondToDot(message,sender,dot);
  if(message.op==="status"){
    // Native host is authoritative. Local browser storage may still say ON
    // after the host has STOPped while the tab was closed.
    const native=(await sessions())[detachedKey(currentChat.id)];
    if(native?.mode==="omnimcp"&&native.project===currentChat.project){
      const result=await agentCommand("status",{chat:currentChat.id});
      if(!result.ok||!result.state)
        return {ok:false,error:"Native status unavailable; state not safe to restart"};
      return await updateAgentFromHost(currentChat.id,result.state)||
        {ok:false,error:"Native run identity changed; inspect before restarting"};
    }
    // Reopening a conversation may reattach the exact same captured run.
    const before=await sessions();
    if(before[detachedKey(currentChat.id)]?.phase==="waiting-final")await restoreAttachment(tabId,currentChat);
    const all=await sessions(),own=all[tabId],s=own?.chat===currentChat.id?own:null;
    const detached=all[detachedKey(currentChat.id)];
    if(!s&&detached?.project===currentChat.project&&isActive(detached))return publicView(detached);
    if(own&&own.chat!==currentChat.id&&isActive(own))
      return {ok:false,error:"This tab navigated to another conversation; Stop the earlier run"};
    const tombstone=Object.values(all).find(v=>
      v.chat===currentChat.id&&v.phase==="review");
    // A tab closed during an uncertain send cannot own a visible CHECK
    // button anymore. Show its review state in the currently opened chat.
    if(tombstone && (!s || !isActive(s))) return {
      ...publicView(tombstone),tabId,reason:
        tombstone.reason+"; inspect chat, then press CHECK to reset"
    };
    const saved=(await registry())[currentChat.id];
    if((!s||!isActive(s))&&["paused","review"].includes(saved?.phase))
      return publicView({...saved,tabId});
    return publicView(s);
  }
  if(message.op==="start"&&currentChat.project){
    const handshake=await agentCommand("hello");
    if(!handshake.ok)return {ok:false,error:"Native host unavailable: "+(handshake.error||"connection failed")};
    if(handshake.mode!=="omnimcp-project")return {ok:false,error:"Native host mode unsupported"};
    if(handshake.project===currentChat.project){
    if(typeof message.startId!=="string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(message.startId))
      return {ok:false,error:"Fresh ON click required to start native agent"};
    const native=await lock(async()=>{
      const all=await sessions();
      if(Object.values(all).some(v=>v?.chat===currentChat.id&&
           (isActive(v)||v.phase==="review"))){
        const active=all[detachedKey(currentChat.id)];
        return active?.mode==="omnimcp"&&isActive(active)?publicView(active):
          {ok:false,error:"Conversation is already active or requires CHECK"};
      }
      // Consult native state before starting: cached browser STOP may be stale.
      const latest=await agentCommand("status",{chat:currentChat.id});
      if(!latest.ok)return {ok:false,error:"Native status unavailable; refusing start"};
      const prior=latest.state;
      if(prior&&prior.chat!==currentChat.id)return {ok:false,error:"Native chat mismatch"};
      if(prior?.phase==="review")return {ok:false,error:"Previous native send requires review"};
      if(prior?.phase==="paused"&&message.resumeReviewed!==true)
        return {ok:false,error:"Review the paused run before restarting"};
      const terminal=["stopped","paused"].includes(prior?.phase);
      if(terminal&&(!prior.runId||message.restartOf!==prior.runId||message.restartPhase!==prior.phase)){
        // Publish the actual terminal state so the next deliberate click can
        // acknowledge it. Never manufacture restart authority on this request.
        const previous=all[detachedKey(currentChat.id)]||{};
        const row=agentView(prior,{...previous,title:cleanTitle(sender.tab?.title)||previous.title,
          url:new URL(url).origin+new URL(url).pathname});
        if(row){all[detachedKey(currentChat.id)]=row;await saveSessions(all);}
        return {ok:false,error:"Native run changed; read its current state and click ON again"};
      }
      if(!terminal&&(message.restartOf!==undefined||message.restartPhase!==undefined))
        return {ok:false,error:"Native restart intent is no longer current"};
      const result=await agentCommand("start",{chat:currentChat.id,project:currentChat.project,
        startId:message.startId,...(terminal?{restartOf:message.restartOf,restartPhase:message.restartPhase}:{})});
      if(!result.ok||!result.state)return {ok:false,error:result.error||"Native Project mode refused"};
      const cap=await captures();
      for(const [id,old] of Object.entries(all)){
        if(old.chat===currentChat.id&&!isActive(old)&&old.phase!=="review"){
          delete all[id];delete cap[id];
        }
      }
      const row=agentView(result.state,{
        title:cleanTitle(sender.tab?.title)||"Untitled conversation",
        url:new URL(url).origin+new URL(url).pathname,
        startedAt:ms()
      });
      if(!row)return {ok:false,error:"Native response was incomplete"};
      all[detachedKey(currentChat.id)]=row;
      await saveCaptures(cap);await saveSessions(all);
      return publicView(row);
    });
    if(native.ok)await ensureClock();
    return native;
    }
  }
  if(message.op==="start"){
    const s=await lock(async()=>{
      const all=await sessions();
      const existing=all[tabId];
      const saved=(await registry())[currentChat.id];
      if(saved?.phase==="review"&&!Object.values(all).some(v=>v.chat===currentChat.id&&v.runId===saved.runId))
        return {ok:false,error:"Inspect the previous turn and acknowledge CHECK before restarting"};
      if(saved?.phase==="paused"&&message.resumeReviewed!==true)
        return {ok:false,error:"Review the last turn before resuming a closed chat"};
      if(existing&&(isActive(existing)||(existing.phase==="review"&&existing.chat===currentChat.id)))
        return {ok:false,error:existing.phase==="review"?
          "Previous continue is unverified. Inspect chat and press Stop before restarting":
          "Already running in this tab",phase:existing.phase};
      if(ownsChat(all,currentChat.id,tabId))
        return {ok:false,error:"This conversation is already running in another tab"};
      const fresh={...startTab({tabId,url,now:ms(),runId:crypto.randomUUID()}),
        title:cleanTitle(sender.tab?.title)||saved?.title||"",url:new URL(url).origin+new URL(url).pathname};
      const cap=await captures();
      for(const [id,previous] of Object.entries(all)){
        if(previous.chat===currentChat.id&&!isActive(previous)&&previous.phase!=="review"){delete all[id];delete cap[id];}
      }
      all[tabId]=fresh;
      await saveSessions(all);
      delete cap[tabId];await saveCaptures(cap);
      return publicView(fresh);
    });
    if(s.ok) {
      try{await ensureClock()}catch(e){
        await lock(async()=>{
          const all=await sessions();const cur=all[tabId];
          if(cur?.phase==="capturing"){all[tabId]={...cur,phase:"review",
            reason:"Five-second timer could not start: "+String(e.message||e),updatedAt:ms()};await saveSessions(all)}
        });
        return publicView((await sessions())[tabId]);
      }
    }
    return s;
  }
  if(message.op==="bootstrap_submit_intent"){
    return lock(async()=>{
      const all=await sessions(),s=all[tabId];
      if(!s||s.chat!==currentChat.id||s.runId!==message.runId||
        s.phase!=="capturing")return {ok:false,error:"Stale or duplicate UI submit intent"};
      const armed={...s,phase:"bootstrap-sending",updatedAt:ms(),
        bootstrapIntentAt:ms(),
        reason:"UI continue submission armed; awaiting its real request"};
      all[tabId]=armed;await saveSessions(all);return publicView(armed);
    });
  }
  if(message.op==="bootstrap_failed"){
    const reason=typeof message.reason==="string" ?
      message.reason.slice(0,240):"ChatGPT DOM bootstrap failed";
    return lock(async()=>{
      const all=await sessions(),s=all[tabId];
      if(!s||s.chat!==currentChat.id||s.runId!==message.runId||
         !["capturing","bootstrap-sending"].includes(s.phase))return {ok:false,error:"Stale bootstrap failure ignored"};
      const result={...s,phase:"review",updatedAt:ms(),nextAt:null,
        reason:"Bootstrap: "+reason+"; inspect chat before restarting"};
      all[tabId]=result;await saveSessions(all);
      const cap=await captures();delete cap[tabId];await saveCaptures(cap);
      return publicView(result);
    });
  }
  if(message.op==="conversation_limit")
    return stopAtConversationLimit(tabId,currentChat.id,message.runId);
  if(message.op==="stop"){
    const active=(await sessions())[detachedKey(currentChat.id)];
    if(active?.mode==="omnimcp"&&active.project===currentChat.project){
      return await stopNative(currentChat.id);
    }
    return lock(async()=>{
      const all=await sessions();const own=all[tabId],cur=own?.chat===currentChat.id?own:null;
      const key=detachedKey(currentChat.id),d=all[key];
      if((!cur||!isActive(cur))&&d?.project===currentChat.project&&isActive(d)){
        const risky=reviewRisk(d);
        const stopped={...d,phase:risky?"review":"stopped",captureReady:false,nextAt:null,nextPollAt:0,
          updatedAt:ms(),reason:risky?"Possible in-flight send; inspect the chat":"Background run stopped manually"};
        all[key]=stopped;
        const cap=await captures();delete cap[key];await saveCaptures(cap);await saveSessions(all);
        return publicView(stopped);
      }
      const tombstone=Object.entries(all).find(([id,v])=>
        Number(id)!==tabId&&v.chat===currentChat.id&&v.phase==="review");
      if(tombstone&&(!cur||!isActive(cur))){
        const [ownerId,previous]=tombstone;
        all[ownerId]={...previous,phase:"stopped",updatedAt:ms(),nextAt:null,
          reason:"Explicitly reset from another chat tab after review"};
        await saveSessions(all);
        return {ok:true,phase:"stopped",tabId,chat:currentChat.id,
          interval:INTERVAL_MS,nextAt:0,captureReady:false,
          reason:"Previous uncertain send reset manually",sent:0,now:ms()};
      }
      if(!cur){
        const rows=await registry(),row=rows[currentChat.id];
        if(row?.phase==="review"&&message.reviewAcknowledged===true){
          rows[currentChat.id]={...row,phase:"stopped",nextAt:0,updatedAt:ms(),reason:"Previous uncertain turn reviewed"};
          await chrome.storage.local.set({[REGISTRY]:rows});
          return publicView({...rows[currentChat.id],tabId});
        }
        return publicView(null);
      }
      const risky=["bootstrap-sending","submitting","verifying"].includes(cur.phase);
      const stopped={...cur,phase:risky?"review":"stopped",
        updatedAt:ms(),nextAt:null,
        reason:risky?"A request may already be delivered; check the chat before restarting":
          "Stopped manually"};
      all[tabId]=stopped;
      await saveSessions(all);
      const cap=await captures();delete cap[tabId];await saveCaptures(cap);
      return publicView(stopped);
    });
  }
  return {ok:false,error:"Unsupported UI command"};
}
async function controlPopup(message){
  if(message.op==="list"){
    // A popup or floating list may open before the next heartbeat. Never
    // present cached ON for native runs without asking the worker first.
    const all=await sessions();
    const activeNative=[...new Map(Object.values(all)
      .filter(s=>s?.mode==="omnimcp"&&isActive(s))
      .map(s=>[s.chat,s])).values()];
    const checks=await Promise.all(activeNative.map(s=>
      agentCommand("status",{chat:s.chat})));
    for(let i=0;i<activeNative.length;i++){
      const r=checks[i];
      if(!r.ok||!r.state||!(await updateAgentFromHost(activeNative[i].chat,r.state)))
        return {ok:false,error:"Native worker status unavailable; cannot show cached ON"};
    }
    return {ok:true,rows:publicRows(await registry())};
  }
  if(message.op==="current"){
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const route=parseConversationUrl(tab?.url||"")||parseDotUrl(tab?.url||"");
    return {ok:true,current:route?{chat:route.id,title:cleanTitle(tab.title)||"Untitled conversation"}:null};
  }
  if(message.op==="start-current"){
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const dot=parseDotUrl(tab?.url||"");
    if(dot){
      // In the popup "Add" is only list registration for a Dot, never START.
      return lock(async()=>{
        const rows=await registry(),hidden=(await chrome.storage.local.get(DOT_HIDDEN))[DOT_HIDDEN]||{};
        delete hidden[dot.id];
        rows[dot.id]={...rows[dot.id],chat:dot.id,project:null,url:dot.url,
          title:cleanTitle(tab?.title)||"Dot",phase:"stopped",tabId:tab.id,
          mode:"dots",nextAt:0,reason:"Automatic Dot send requires verified final",
          runId:"",sent:0,startedAt:ms(),updatedAt:ms()};
        await chrome.storage.local.set({[REGISTRY]:rows,[DOT_HIDDEN]:hidden});
        return {ok:true,notice:"Dot added to list; automatic sending is disabled"};
      });
    }
    if(!parseConversationUrl(tab?.url||""))return {ok:false,error:"Open an existing ChatGPT chat first"};
    return await chrome.tabs.sendMessage(tab.id,{op:"popup_start"});
  }
  const row=(await registry())[message.chat];
  if(!row)return {ok:false,error:"Chat no longer exists in this list"};
  const dotRow=parseDotUrl(row.url);
  if(dotRow){
    if(dotRow.id!==row.chat)return {ok:false,error:"Dot identity mismatch"};
    if(message.op==="on"){
      const tabs=await chrome.tabs.query({url:"https://chatgpt.com/*"});
      const tab=tabs.find(t=>parseDotUrl(t.url||"")?.id===dotRow.id);
      if(!tab)return {ok:false,error:"Open the Dot room, then use its ON control"};
      await chrome.tabs.update(tab.id,{active:true});
      if(row.phase==="review"||row.phase==="paused")
        return {ok:true,notice:"Dot opened. Review the last turn, then use its ON/CHECK control."};
      return await chrome.tabs.sendMessage(tab.id,{op:"popup_start",
        restartOf:message.restartOf,restartPhase:message.restartPhase});
    }
    if(message.op==="open"){
      const tabs=await chrome.tabs.query({url:"https://chatgpt.com/*"});
      const tab=tabs.find(t=>parseDotUrl(t.url||"")?.id===dotRow.id);
      if(tab)await chrome.tabs.update(tab.id,{active:true});
      else await chrome.tabs.create({url:dotRow.url,active:true});
      return {ok:true,notice:"Dot opened."};
    }
    if(message.op==="off"||message.op==="remove"){
      return lock(async()=>{
        const rows=await registry(),cur=rows[dotRow.id];
        if(!cur||parseDotUrl(cur.url)?.id!==dotRow.id)
          return {ok:false,error:"Dot no longer exists in this list"};
        const runs=await dotRuns(),running=runs[dotRow.id];
        if(running){
          const stopped=dotInProgress(running)?
            {...stopDot(running,"Stopped from popup"),updatedAt:ms()}:running;
          if(stopped.phase==="review"&&message.op==="remove")
            return {ok:false,error:"Inspect the possible Dot send before removing"};
          if(stopped!==running)await persistDot(runs,stopped);
        }
        if(message.op==="remove"){
          delete rows[dotRow.id];
          // Remember intentional X removal: an open Dot tab polls status.
          // Its next status must not silently recreate the deleted row.
          const hidden=(await chrome.storage.local.get(DOT_HIDDEN))[DOT_HIDDEN]||{};
          await chrome.storage.local.set({[REGISTRY]:rows,
            [DOT_HIDDEN]:{...hidden,[dotRow.id]:true}});
        }else{
          rows[dotRow.id]={...cur,phase:"stopped",nextAt:0};
          await chrome.storage.local.set({[REGISTRY]:rows});
        }
        return {ok:true};
      });
    }
    return {ok:false,error:"Unsupported Dot command"};
  }
  if(message.op==="on"||message.op==="open"){
    const tabs=await chrome.tabs.query({url:"https://chatgpt.com/*"});
    const tab=tabs.find(t=>parseConversationUrl(t.url||"")?.id===row.chat&&
      parseConversationUrl(t.url||"")?.project===row.project&&t.id===row.tabId)||
      tabs.find(t=>parseConversationUrl(t.url||"")?.id===row.chat&&parseConversationUrl(t.url||"")?.project===row.project);
    if(tab){
      await chrome.tabs.update(tab.id,{active:true});
      if(message.op==="on"&&row.phase!=="review"&&row.phase!=="paused"){
        return await chrome.tabs.sendMessage(tab.id,{op:"popup_start",
          restartOf:message.restartOf,restartPhase:message.restartPhase});
      }
    }else{
      const route=parseConversationUrl(row.url);
      if(!route||route.id!==row.chat||route.project!==row.project)return {ok:false,error:"Chat URL unavailable"};
      await chrome.tabs.create({url:row.url,active:true});
    }
    return {ok:true,notice:row.phase==="review"||row.phase==="paused"?
      "Chat opened. Review the last turn, then use its ON/CHECK control.":"Chat opened. Use ON in the chat."};
  }
  if(message.op==="off"||message.op==="remove"){
    const active=(await sessions())[detachedKey(message.chat)];
    if(active?.mode==="omnimcp"){
      const stopped=await stopNative(message.chat);
      if(!stopped.ok)return stopped;
      if(message.op==="remove"&&stopped.phase==="review")
        return {ok:false,error:"Inspect the uncertain native send before removing"};
    }
    return lock(async()=>{
      const all=await sessions(),rows=await registry(),current=rows[message.chat];
      if(!current)return {ok:false,error:"Chat no longer exists"};
      const matches=Object.entries(all).filter(([,s])=>s.chat===message.chat);
      const uncertain=matches.some(([,s])=>reviewRisk(s)||s.phase==="review")||current.phase==="review";
      const cap=await captures();
      for(const [id,s] of matches){
        delete cap[id];
        if(message.op==="remove"&&!uncertain)delete all[id];
        else if(s.phase!=="review"){
          all[id]={...s,phase:uncertain?"review":"stopped",captureReady:false,nextAt:null,nextPollAt:0,
            updatedAt:ms(),reason:uncertain?"Possible in-flight send; inspect chat before restarting":"Stopped from popup"};
        }
      }
      if(!matches.length){
        if(uncertain)return {ok:false,error:"Review the chat before removing"};
        if(message.op==="remove")delete rows[message.chat];
        else rows[message.chat]={...current,phase:"stopped",nextAt:0,reason:"Stopped from popup",updatedAt:ms()};
        await chrome.storage.local.set({[REGISTRY]:rows});
      }else{
        await saveSessions(all,message.op==="remove"&&!uncertain?message.chat:null);
        await saveCaptures(cap);
      }
      return uncertain?{ok:false,error:"Stopped further sends. Inspect the possible in-flight turn before removing."}:{ok:true};
    });
  }
  return {ok:false,error:"Unsupported popup command"};
}
chrome.action.onClicked.addListener(async tab=>{
  if(!Number.isInteger(tab?.id) ||
     (!parseConversationUrl(tab.url||"")&&!parseDotUrl(tab.url||"")))return;
  try{await chrome.tabs.sendMessage(tab.id,{op:"toggleMenu"})}catch{}
});
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if(message?.channel==="lc5s-panel"&&sender.id===chrome.runtime.id&&Number.isInteger(sender.tab?.id)&&(sender.frameId===0||sender.frameId===undefined)){
    const route=parseConversationUrl(sender.tab.url||sender.url||"")||
      parseDotUrl(sender.tab.url||sender.url||"");
    if(!route){reply({ok:false,error:"Open an existing ChatGPT chat first"});return false;}
    const valid=["list","open","on","off","remove"].includes(message.op);
    if(!valid){reply({ok:false,error:"Unsupported panel command"});return false;}
    const job=message.op==="list"?controlPopup(message).then(result=>({...result,current:{chat:route.id,title:cleanTitle(sender.tab.title)||"Current chat"}})):controlPopup(message);
    job.then(reply).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true;
  }
  if(message?.channel==="lc5s-popup"&&sender.id===chrome.runtime.id&&sender.url===chrome.runtime.getURL("popup.html")){
    controlPopup(message).then(reply).catch(e=>reply({ok:false,error:String(e?.message||e)}));return true;
  }
  if(message?.channel==="lc5s"&&["status","start","stop","bootstrap_failed","bootstrap_submit_intent","conversation_limit",
    "dot_observe","dot_abort","dot_leave"].includes(message.op)){
    respondToTab(message,sender).then(reply).catch(e=>reply({ok:false,error:String(e?.message||e)}));
    return true;
  }
  // Offscreen messages cannot impersonate user tab commands.
  if(message?.channel==="lc5s-heartbeat" && sender.id===chrome.runtime.id &&
    sender.url===ownClock()){
    tickAll().then(()=>reply({ok:true})).catch(()=>reply({ok:false}));
    return true;
  }
  return false;
});

async function recover(){
  await lock(async()=>{
    const all=await sessions(),cap=await captures();let dirty=false;
    for(const [id,s] of Object.entries(all)){
      if(!isActive(s))continue;
      if(s.mode==="omnimcp")continue;
      if(!s.detached){
        const tab=await chrome.tabs.get(Number(id)).catch(()=>null);
        const route=parseConversationUrl(tab?.url||"");
        if(!route||route.id!==s.chat||route.project!==s.project){
          transferAway(all,cap,id,"Chat tab unavailable after browser restart");
          dirty=true;continue;
        }
      }
      if(s.detached&&s.phase==="waiting-final"&&cap[id]?.runId!==s.runId){
        all[id]={...s,phase:"paused",captureReady:false,nextAt:null,nextPollAt:0,updatedAt:ms(),
          reason:"Browser session capture expired; reopen the chat to resume"};
        dirty=true;continue;
      }
      if(["bootstrap-sending","preparing","submitting","verifying"].includes(s.phase)){
        all[id]={...s,phase:"review",nextAt:null,
          reason:"Background restarted during a possible send; never automatically replay",
          updatedAt:ms()};
        dirty=true;
      }
    }
    if(dirty)await saveCaptures(cap);
    if(dirty||Object.keys(all).length)await saveSessions(all);
    const dots=await dotRuns();
    for(const row of Object.values(dots)){
      if(!dotInProgress(row))continue;
      const tab=Number.isInteger(row.tabId)?await chrome.tabs.get(row.tabId).catch(()=>null):null;
      const route=parseDotUrl(tab?.url||"");
      if(route?.id===row.chat)continue;
      const uncertain=row.phase==="submitting"||row.phase==="verifying";
      await persistDot(dots,{...row,phase:uncertain?"review":"paused",nextAt:0,updatedAt:ms(),
        reason:uncertain?"Dot tab unavailable after restart during possible send; inspect before restarting":
          "Dot tab unavailable after browser restart; review and click ON to resume"});
    }
  });
  const all=await sessions();
  if(Object.values(all).some(isActive))await ensureClock();
}
chrome.runtime.onInstalled.addListener(()=>{void recover().catch(console.error)});
chrome.runtime.onStartup.addListener(()=>{void recover().catch(console.error)});

// Capturing a normal request is only possible AFTER the user presses Start.
// Neither request content nor raw user text is retained.
const POST={urls:[ORIGIN+"/backend-api/f/conversation"],types:["xmlhttprequest","other"]};
chrome.webRequest.onBeforeRequest.addListener(info=>{
  if(info.method!=="POST"||info.tabId<0)return;
  const raw=info.requestBody?.raw;
  if(!Array.isArray(raw)||!raw.length||!raw.every(part=>part?.bytes))return;
  try{
    let total=0;
    for(const part of raw){
      total+=part.bytes.byteLength;
      if(total>128000)return;
    }
    const bytes=new Uint8Array(total);
    let offset=0;
    for(const part of raw){
      const chunk=new Uint8Array(part.bytes);
      bytes.set(chunk,offset);
      offset+=chunk.byteLength;
    }
    const request=JSON.parse(new TextDecoder().decode(bytes));
    if(typeof request.conversation_id!=="string")return;
    const template=sanitizedTemplate(request);
    if(!template)return;
    const user=request.messages?.find(m=>m?.author?.role==="user");
    const bootstrapUserId=typeof user?.id==="string"&&user.id.length<=256?user.id:null;
    const pending=sessions().then(all=>{
      const s=all[info.tabId];
      if(!s||!["capturing","bootstrap-sending"].includes(s.phase)||s.chat!==request.conversation_id)return null;
      return {tabId:info.tabId,runId:s.runId,chat:s.chat,project:s.project,
        template,sourceProject:request.gizmo_id||null,bootstrapUserId};
    }).catch(()=>null);
    if(bodies.size>=32)bodies.clear();
    bodies.set(info.requestId,pending);
  }catch{}
},POST,["requestBody"]);

chrome.webRequest.onBeforeSendHeaders.addListener(info=>{
  const pending=bodies.get(info.requestId);
  bodies.delete(info.requestId);
  if(!pending)return;
  void (async()=>{
    const snapshot=await pending;
    if(!snapshot||snapshot.tabId!==info.tabId)return;
    const head=Object.fromEntries((info.requestHeaders||[])
      .filter(x=>x.name&&typeof x.value==="string")
      .map(x=>[x.name.toLowerCase(),x.value]));
    const profile=parseProofProfile(head["openai-sentinel-proof-token"]);
    const bearer=head.authorization;
    const tab=await chrome.tabs.get(info.tabId).catch(()=>null);
    const route=parseConversationUrl(tab?.url||"");
    if(!route||route.id!==snapshot.chat||route.project!==snapshot.project
       ||snapshot.sourceProject!==snapshot.project)return;
    await lock(async()=>{
      const all=await sessions();
      const cur=all[info.tabId];
      if(!cur||cur.runId!==snapshot.runId||!["capturing","bootstrap-sending"].includes(cur.phase))return;
      if(!profile||!bearer?.startsWith("Bearer ")||!snapshot.bootstrapUserId){
        all[info.tabId]={...cur,updatedAt:ms(),
          reason:!snapshot.bootstrapUserId?
            "Request observed without a user message ID; cannot verify its reply":
            "Request observed but the required PoW/session headers are unavailable"};
      }else{
        const secrets=await captures();
        secrets[info.tabId]={runId:cur.runId,template:snapshot.template,profile,
          bearer,accountId:head["chatgpt-account-id"]||"",
          deviceId:head["oai-device-id"]||""};
        await saveCaptures(secrets);
        all[info.tabId]={...markCaptured(cur,ms(),snapshot.bootstrapUserId),nextPollAt:ms()};
        bootstrapRequests.set(info.requestId,{tabId:info.tabId,runId:cur.runId,chat:cur.chat});
      }
      await saveSessions(all);
    });
  })().catch(()=>{});
},POST,["requestHeaders","extraHeaders"]);

// HTTP-completed means the actual UI conversation response ended. It does
// NOT mean a final assistant text message exists (empty replies may emit only
// a reasoning_recap). Settle for 5s and confirm against the same user turn.
chrome.webRequest.onCompleted.addListener(info=>{
  const owner=bootstrapRequests.get(info.requestId);
  bootstrapRequests.delete(info.requestId);
  if(!owner)return;
  if(info.statusCode!==200){
    void updateCapturedRun(owner,["waiting-final"],s=>({
      ...s,phase:"review",nextAt:null,updatedAt:ms(),
      reason:"UI conversation transport ended with HTTP "+info.statusCode+"; inspect chat before restarting"
    })).catch(()=>{});
    return;
  }
  void updateCapturedRun(owner,["waiting-final"],s=>({
    ...s,bootstrapStreamCompletedAt:ms(),nextPollAt:ms(),updatedAt:ms(),
    reason:"UI response stream completed; checking for final assistant text"
  })).catch(()=>{});
},POST);
chrome.webRequest.onErrorOccurred.addListener(info=>{
  const owner=bootstrapRequests.get(info.requestId);
  bootstrapRequests.delete(info.requestId);
  if(!owner)return;
  // Brave can abort an already-HTTP-200 streaming request after the first-party
  // UI commits its final answer. Do not declare uncertain delivery before
  // reading the conversation for that exact user ID.
  void updateCapturedRun(owner,["waiting-final"],s=>({
    ...s,bootstrapTransportErroredAt:ms(),nextPollAt:ms(),updatedAt:ms(),
    reason:"UI transport ended; checking the actual stored assistant final"
  })).catch(()=>{});
},POST);

async function request(path, body, bearer, headers={}){
  const response=await fetch(ORIGIN+path,{
    method:body===undefined?"GET":"POST",
    headers:{"Authorization":bearer,"Accept":"application/json",
      ...(body===undefined?{}:{"Content-Type":"application/json"}),...headers},
    body:body===undefined?undefined:JSON.stringify(body),
    cache:"no-store",credentials:"include",redirect:"error",
    signal:AbortSignal.timeout(60000)
  });
  if(!response.ok){const e=Error("ChatGPT HTTPS "+response.status+" ("+path+")");e.status=response.status;throw e;}
  return response;
}
const MAX_JSON=64*1024*1024;
async function jsonRequest(path,body,bearer,headers={}){
  const r=await request(path,body,bearer,headers);
  const type=(r.headers.get("content-type")||"").toLowerCase();
  if(type&&!type.includes("json"))throw Error("Expected JSON, got "+type.split(";")[0]+" (login or browser challenge?)");
  if(Number(r.headers.get("content-length"))>MAX_JSON)throw Error("Conversation exceeds 64MiB safety limit");
  if(!r.body)throw Error("Empty HTTP JSON response");
  let bytes=0,txt="";
  const rd=r.body.getReader(),decoder=new TextDecoder();
  try{
    for(;;){
      const item=await rd.read();if(item.done)break;
      bytes+=item.value.byteLength;
      if(bytes>MAX_JSON)throw Error("Conversation exceeds 64MiB safety limit");
      txt+=decoder.decode(item.value,{stream:true});
    }
    txt+=decoder.decode();
  }catch(e){await rd.cancel().catch(()=>{});throw e}
  const result=JSON.parse(txt);
  if(!result||typeof result!=="object"||Array.isArray(result))throw Error("Invalid ChatGPT JSON");
  return result;
}
const extraHeaders=c=>({
  ...(c.accountId?{"chatgpt-account-id":c.accountId}:{}),
  ...(c.deviceId?{"oai-device-id":c.deviceId}:{})
});
async function streamDone(response,chat){
  if(!response.body)throw Error("Response stream missing");
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let buffer="",total=0,done=false;
  try{
    for(;;){
      const part=await reader.read();if(part.done)break;
      total+=part.value.byteLength;
      if(total>16*1024*1024)throw Error("Stream safety size exceeded");
      buffer+=decoder.decode(part.value,{stream:true});
      if(buffer.length>500000)throw Error("SSE event too large");
      let end;
      while((end=buffer.indexOf("\n"))>=0){
        const line=buffer.slice(0,end).trim();buffer=buffer.slice(end+1);
        if(!line.startsWith("data:"))continue;
        const data=line.slice(5).trim();
        if(data==="[DONE]"){done=true;break}
        const event=JSON.parse(data);
        const nested=event?.v && typeof event.v==="object"?event.v:{};
        if((event.conversation_id||nested.conversation_id) &&
          (event.conversation_id||nested.conversation_id)!==chat)
          throw Error("Stream belongs to another chat");
        if(event.error||nested.error||event.type==="error")throw Error("Generation error");
      }
      if(done)break;
    }
  }finally{await reader.cancel().catch(()=>{})}
  if(!done)throw Error("Stream ended without final completion");
}
async function setIfCurrent(tabId,runId,expected,next){
  return lock(async()=>{
    const all=await sessions();
    const s=all[tabId];
    if(!s||s.runId!==runId||!expected.includes(s.phase))return false;
    all[tabId]=typeof next==="function"?next(s):next;
    await saveSessions(all);
    return true;
  });
}
async function submitContinue(s,cap,conversation,key=s.tabId){
  const chat=s.chat,head=extraHeaders(cap);
  const user=lastUserAndFinal(conversation);
  if(user.kind!=="nonempty")throw Error("Previous final text not confirmed");
  const body=buildPayload(cap.template,chat,conversation.current_node,crypto.randomUUID(),s.project);
  const requirements=await jsonRequest("/backend-api/sentinel/chat-requirements/prepare",
    {p:prepareProofProfile(cap.profile)},cap.bearer,head);
  if(s.detached&&(requirements.force_login||requirements.arkose?.required||
    requirements.turnstile?.required||requirements.turnstile_required||requirements.proofofwork?.required)){
    await pauseDetached(key,s.runId,["preparing"],"Server verification requires the normal ChatGPT UI; reopen the chat");
    return null;
  }
  if(requirements.force_login||requirements.arkose?.required)
    throw Error("Sign-in or human challenge required; inspect ChatGPT UI");
  if(requirements.turnstile?.required||requirements.turnstile_required){
    // Do not bypass Turnstile or manufacture tokens. Ask the ordinary ChatGPT
    // UI to submit the next turn using its supported, first-party flow.
    const tab=await chrome.tabs.get(s.tabId).catch(()=>null);
    const route=parseConversationUrl(tab?.url||"");
    if(!route||route.id!==s.chat||route.project!==s.project)
      throw Error("Chat tab changed before legitimate UI fallback");
    const armed=await setIfCurrent(key,s.runId,["preparing"],cur=>({
      ...cur,phase:"capturing",captureReady:false,bootstrapUserId:null,
      bootstrapStreamCompletedAt:null,finalId:null,finalUser:null,nextAt:null,
      updatedAt:ms(),reason:"Turnstile is required; using normal ChatGPT UI for continue"
    }));
    if(!armed)return null;
    try{
      const answer=await chrome.tabs.sendMessage(s.tabId,{
        op:"ui_fallback_continue",runId:s.runId,chat:s.chat
      });
      if(!answer?.ok)throw Error("ChatGPT UI unavailable for fallback");
    }catch{
      await setIfCurrent(s.tabId,s.runId,["capturing","bootstrap-sending"],cur=>({
        ...cur,phase:"review",nextAt:null,updatedAt:ms(),
        reason:"Normal ChatGPT UI could not handle server verification; inspect chat before restarting"
      }));
    }
    return null;
  }
  const proof=await solvePoW(requirements.proofofwork,cap.profile);
  if(!requirements.prepare_token)throw Error("Missing requirements prepare token");
  const finalized=await jsonRequest("/backend-api/sentinel/chat-requirements/finalize",
    {prepare_token:requirements.prepare_token,...(proof?{proofofwork:proof.token}:{})},cap.bearer,head);
  if(!finalized.token)throw Error("Required verification token unavailable");
  const proofHeaders={...head,"openai-sentinel-chat-requirements-token":finalized.token,
    ...(proof?{"openai-sentinel-proof-token":proof.token}:{})};
  const prepared=await jsonRequest("/backend-api/f/conversation/prepare",body,cap.bearer,proofHeaders);
  if(!prepared.conduit_token)throw Error("Conduit token missing");
  // Persist the intent BEFORE POST; if interrupted the request is never retried.
  const allowed=await setIfCurrent(key,s.runId,["preparing"],nowState=>({
    ...nowState,phase:"submitting",updatedAt:ms(),lastUserId:body.messages[0].id,
    reason:"One continue submitted; waiting for final response"
  }));
  if(!allowed)return null;
  const response=await request("/backend-api/f/conversation",body,cap.bearer,{
    ...proofHeaders,"x-conduit-token":prepared.conduit_token,"Accept":"text/event-stream"
  });
  await streamDone(response,chat);
  if(!await setIfCurrent(key,s.runId,["submitting"],v=>({
    ...v,phase:"verifying",updatedAt:ms(),reason:"Confirming final assistant text"
  })))return null;
  let final;
  for(let n=0;n<5;n++){
    const checked=await jsonRequest("/backend-api/conversations/"+chat,undefined,cap.bearer,head);
    if(checked.conversation_id!==chat || (s.project&&checked.gizmo_id!==s.project))
      throw Error("Conversation/project changed after send");
    final=lastUserAndFinal(checked,body.messages[0].id);
    if(["nonempty","empty"].includes(final.kind))return final;
    await new Promise(r=>setTimeout(r,1000));
  }
  throw Error("Final response text was not confirmed; no replay");
}
async function checkTab(tabId){
  tabId=String(tabId);
  if(fetchBusy.has(tabId))return;
  fetchBusy.add(tabId);
  let checkedRun=null,readOnly=false;
  try{
    const all=await sessions(),s=all[tabId];
    if(!s||s.phase!=="waiting-final"||!s.captureReady||
      ms()<(s.nextPollAt||0))return;
    checkedRun=s.runId;
    const secret=(await captures())[tabId];
    if(!secret||secret.runId!==s.runId){
      await setIfCurrent(tabId,s.runId,["waiting-final"],cur=>({
        ...cur,phase:cur.detached?"paused":"review",captureReady:false,nextAt:null,reason:"Capture expired; previous turn not verified, inspect chat before restarting"
      }));return;
    }
    // Check the cheap composer state before downloading a potentially huge chat.
    // An unavailable UI is not evidence of completion or of an empty reply.
    const ui=s.detached?null:await chrome.tabs.sendMessage(s.tabId,{op:"ui_idle_check",chat:s.chat,runId:s.runId}).catch(()=>null);
    if(ui?.ok&&ui.full){await stopAtConversationLimit(tabId,s.chat,s.runId);return;}
    if(ui?.ok&&ui.idle===false){
      await setIfCurrent(tabId,s.runId,["waiting-final"],cur=>({...cur,
        nextPollAt:ms()+5000,reason:"Waiting for ChatGPT UI to become idle"}));return;
    }
    const headers=extraHeaders(secret);
    // Serialise this tab's polls; keep multi-tab requests independent.
    const started=await setIfCurrent(tabId,s.runId,["waiting-final"],cur=>({
      ...cur,nextPollAt:ms()+5000,updatedAt:ms()
    }));
    if(!started)return;
    if(readsInFlight>=3)return;
    let response;
    readOnly=true;
    readsInFlight++;
    try{response=await jsonRequest("/backend-api/conversations/"+s.chat,
      undefined,secret.bearer,headers);}finally{readsInFlight--;}
    readOnly=false;
    if(response.conversation_id!==s.chat||(s.project&&response.gizmo_id!==s.project))
      throw Error("Conversation/project identity mismatch");
    const current=(await sessions())[tabId];
    if(current?.runId!==s.runId||current.phase!=="waiting-final")return;
    const expectedUser=current.bootstrapUserId||(current.detached?current.finalUser:null)||null;
    const observation=lastUserAndFinal(response,expectedUser);
    let decision=decideFinal({...current,title:cleanTitle(response.title)||current.title,pollErrors:0,firstErrorAt:null},observation,ms(),{uiIdle:ui?.ok===true&&ui.idle===true});
    // A missing final cannot be proved blank from a closed tab. Pause only
    // when this specific completed/aborted turn needs a UI observation.
    const endAt=current.bootstrapStreamCompletedAt||current.bootstrapTransportErroredAt;
    if(current.detached&&observation.kind==="pending"&&observation.user===expectedUser&&endAt&&ms()-endAt>=180000){
      decision={action:"pause",session:{...current,phase:"paused",nextAt:null,nextPollAt:0,
        updatedAt:ms(),reason:"Final text remains unverified; reopen the chat to confirm completion"}};
    }
    // A Chrome network-aborted stream can still have a completed, blank
    // first-party reply. Verify the exact user turn in GET + ask the real UI
    // whether generation has ended before marking it intentionally empty.
    if(!current.detached&&decision.action==="wait"&&observation.kind==="pending"&&
       observation.user===current.bootstrapUserId&&
       current.bootstrapTransportErroredAt>0&&
       ms()-current.bootstrapTransportErroredAt>=5000){
      let idle=false,checkSucceeded=false;
      try{
        const ui=await chrome.tabs.sendMessage(s.tabId,{
          op:"ui_idle_check",chat:s.chat,runId:s.runId
        });
        checkSucceeded=ui?.ok===true;
        idle=checkSucceeded&&ui.idle===true;
      }catch{}
      if(idle){
        decision={action:"stop",session:{...current,phase:"stopped",nextAt:null,
          updatedAt:ms(),reason:"Completed ChatGPT UI reply had no visible text"}};
      } else if(ms()-current.bootstrapTransportErroredAt>=180000){
        decision={action:"review",session:{...current,phase:"review",nextAt:null,
          updatedAt:ms(),reason:"UI reply completion was not verified; inspect chat before restarting"}};
      }
    }
    if(decision.action==="send"){
      // A visible terminal notice takes precedence over an older text final.
      const ui=s.detached?null:await chrome.tabs.sendMessage(s.tabId,{op:"ui_conversation_limit",chat:s.chat})
        .catch(()=>null);
      if(ui?.ok&&ui.full){
        await stopAtConversationLimit(tabId,s.chat,s.runId);
        return;
      }
      // Only one submitted turn for this tab. Other tabs remain independent.
      const ready=await setIfCurrent(tabId,s.runId,["waiting-final"],decision.session);
      if(!ready)return;
      const final=await submitContinue(s,secret,response,tabId);
      if(final)await setIfCurrent(tabId,s.runId,["verifying"],cur=>({
        ...resetAfterReply(cur,final,ms()),nextPollAt:ms()+5000
      }));
    }else{
      await setIfCurrent(tabId,s.runId,["waiting-final"],cur=>({
        ...decision.session,pendingPolls:observation.kind==="pending"?(cur.pendingPolls||0)+1:0,
        nextPollAt:decision.action==="wait"?
          Math.max(ms()+1000,decision.session.nextAt||ms()+Math.min(30000,retryDelay(cur.pendingPolls||0))):0
      }));
    }
  }catch(e){
    const all=await sessions(),cur=all[tabId];
    if(cur?.runId===checkedRun&&cur.phase==="waiting-final"&&readOnly&&
       (e?.status===429||e?.status>=500||e?.name==="TypeError"||e?.name==="TimeoutError"||e?.name==="AbortError")&&
       ms()-(cur.firstErrorAt||ms())<900000){
      await setIfCurrent(tabId,checkedRun,["waiting-final"],v=>({...v,
        pollErrors:(v.pollErrors||0)+1,firstErrorAt:v.firstErrorAt||ms(),
        nextPollAt:ms()+retryDelay(v.pollErrors||0),reason:"Temporary read failure; retrying without sending"}));
    }else if(cur?.runId===checkedRun&&cur.detached&&["waiting-final","preparing"].includes(cur.phase)&&[401,403].includes(e?.status)){
      await pauseDetached(tabId,checkedRun,[cur.phase],"Server authorization requires the normal ChatGPT UI; reopen the chat");
    }else if(cur?.runId===checkedRun&&ACTIVE.has(cur.phase))
      await setIfCurrent(tabId,cur.runId,[cur.phase],v=>({
        ...v,phase:"review",nextAt:null,nextPollAt:0,updatedAt:ms(),
        reason:"Stopped to prevent duplicate requests: "+String(e?.message||"unknown transport failure")
      }));
  }finally{fetchBusy.delete(tabId)}
}
async function tickAll(){
  const nativeRows=Object.values(await sessions()).filter(s=>
    s?.mode==="omnimcp"&&isActive(s)&&
    ms()-(agentPolled.get(s.chat)||0)>=2000);
  await Promise.all(nativeRows.map(async s=>{
    agentPolled.set(s.chat,ms());
    const remote=await agentCommand("status",{chat:s.chat});
    if(remote.ok&&remote.state)await updateAgentFromHost(s.chat,remote.state);
  }));
  const all=await sessions();
  await Promise.all(Object.keys(all).filter(id=>
    all[id]?.phase==="bootstrap-sending" && all[id].bootstrapIntentAt &&
    ms()-all[id].bootstrapIntentAt>=25000).map(id=>
    setIfCurrent(id,all[id].runId,["bootstrap-sending"],cur=>({
      ...cur,phase:"review",nextAt:null,updatedAt:ms(),
      reason:"UI continue may have been submitted but its request was not captured; inspect chat, no automatic retry"
    }))));
  await Promise.all(Object.keys(all).filter(id=>all[id]?.phase==="waiting-final")
    .sort((a,b)=>(all[a].nextPollAt||0)-(all[b].nextPollAt||0))
    .map(id=>checkTab(id)));
}
chrome.tabs.onRemoved.addListener(tabId=>{
  void stopDotForTab(tabId,"Dot tab closed").catch(()=>{});
  void lock(async()=>{
    const all=await sessions(),cap=await captures();
    if(!transferAway(all,cap,tabId,"Chat tab closed"))return;
    await saveCaptures(cap);await saveSessions(all);
  });
});
chrome.tabs.onUpdated.addListener((tabId,change,tab)=>{
  if(!change.url&&!change.title)return;
  if(change.url)void stopDotForTab(tabId,"Dot tab navigated away",
    parseDotUrl(change.url)).catch(()=>{});
  void lock(async()=>{
    const dotTarget=parseDotUrl(tab?.url||change.url||"");
    if(dotTarget&&(change.title||tab?.title)){
      const title=cleanTitle(change.title||tab?.title);
      if(title){
        const dots=await dotRuns(),dotEntry=dots[dotTarget.id];
        if(dotEntry?.tabId===tabId&&dotEntry.title!==title){
          await persistDot(dots,{...dotEntry,title,updatedAt:ms()});
        }else{
          const rows=await registry(),hidden=(await chrome.storage.local.get(DOT_HIDDEN))[DOT_HIDDEN]||{};
          if(!hidden[dotTarget.id]&&rows[dotTarget.id]&&rows[dotTarget.id].title!==title){
            rows[dotTarget.id]={...rows[dotTarget.id],title,updatedAt:ms()};
            await chrome.storage.local.set({[REGISTRY]:rows});
          }
        }
      }
    }
    const all=await sessions(),s=all[tabId];if(!s||s.detached)return;
    const target=parseConversationUrl(tab?.url||change.url||s.url);
    if(target?.id===s.chat&&target.project===s.project){
      const title=cleanTitle(change.title||tab?.title);
      if(title&&title!==s.title){all[tabId]={...s,title};await saveSessions(all);}
      return;
    }
    if(!change.url)return;
    const cap=await captures();
    if(!transferAway(all,cap,tabId,"Chat tab navigated away"))return;
    await saveCaptures(cap);await saveSessions(all);
  });
});
chrome.alarms.onAlarm.addListener(alarm=>{
  if(alarm.name!=="lc5s-fallback")return;
  void sessions().then(async all=>{if(Object.values(all).some(isActive)){await ensureClock();await tickAll();}}).catch(()=>{});
});
chrome.alarms.create("lc5s-fallback",{periodInMinutes:0.5});

// A cold service-worker start is the crash recovery boundary.
void recover().catch(()=>{});
