import {parseConversationUrl} from "./protocol.mjs";
import {isActive} from "./core.mjs";

export const REGISTRY="lc5s_registry_v1";
export const reviewRisk=s=>["bootstrap-sending","preparing","submitting","verifying"].includes(s?.phase);
export function cleanTitle(value){
  if(typeof value!=="string")return "";
  const title=value.trim().replace(/^ChatGPT\s*[-–—:]\s*/i,"").replace(/\s*[-–—:]\s*ChatGPT$/i,"").trim();
  return !title||/^ChatGPT$/i.test(title)?"":title.slice(0,240);
}
export function chatUrl(s){
  const parsed=parseConversationUrl(s?.url);
  if(parsed?.id===s.chat&&parsed.project===s.project)return new URL(s.url).origin+new URL(s.url).pathname;
  const url=s?.project?"https://chatgpt.com/g/"+s.project+"/c/"+s.chat:"https://chatgpt.com/c/"+s?.chat;
  const fallback=parseConversationUrl(url);
  return fallback?.id===s?.chat&&fallback.project===s?.project?url:null;
}
export function snapshot(s,previous={}){
  const url=chatUrl(s)||previous.url||null;
  if(!url)return null;
  return {chat:s.chat,project:s.project||null,url,title:cleanTitle(s.title)||previous.title||"Untitled conversation",
    phase:s.phase,tabId:s.detached?null:s.tabId,nextAt:s.nextAt||0,reason:s.reason||"",
    runId:s.runId||"",updatedAt:s.updatedAt||0,startedAt:s.startedAt||0,sent:s.sent||0};
}
export function mergeRegistry(previous,all){
  const result={...previous};
  const best=new Map();
  for(const s of Object.values(all)){
    if(!s?.chat)continue;
    const prior=best.get(s.chat);
    const rank=x=>isActive(x)||x.phase==="review"?2:1;
    if(!prior||rank(s)>rank(prior)||(rank(s)===rank(prior)&&(s.updatedAt||0)>=(prior.updatedAt||0)))best.set(s.chat,s);
  }
  for(const s of best.values()){
    const old=result[s.chat];
    if(old&&old.runId!==s.runId&&(old.updatedAt||0)>(s.updatedAt||0))continue;
    const row=snapshot(s,old);
    if(row)result[s.chat]=row;
  }
  return result;
}
export function detach(s,now,reason="Chat tab closed"){
  if(!s)return s;
  const uncertain=reviewRisk(s)||s.phase==="review";
  return {...s,detached:true,phase:uncertain?"review":isActive(s)?"paused":s.phase,
    captureReady:false,nextAt:null,nextPollAt:0,updatedAt:now,
    reason:uncertain?reason+" during a possible send; inspect the chat before restarting":
      isActive(s)?reason+"; paused. Reopen and review the last turn to resume":s.reason};
}
export function publicRows(registry){
  return Object.values(registry).filter(r=>r&&r.chat&&r.url).sort((a,b)=>(b.startedAt||0)-(a.startedAt||0))
    .map(({chat,title,phase,tabId,nextAt,reason,sent,runId})=>({chat,title,phase,tabId,nextAt,reason,sent,runId}));
}
