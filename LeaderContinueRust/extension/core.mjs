import {parseConversationUrl} from "./protocol.mjs";

export const INTERVAL_MS = 5000;
const active = new Set(["capturing","bootstrap-sending","waiting-final","preparing","submitting","verifying"]);
export const isActive = state => !!state && active.has(state.phase);

export function startTab({tabId,url,now,runId}) {
  if(!Number.isSafeInteger(tabId)||tabId<0 || typeof runId!=="string" || !runId)
    throw Error("Invalid tab/run identifier");
  const parsed=parseConversationUrl(url);
  if(!parsed)throw Error("Select an existing ChatGPT conversation");
  return {
    tabId,chat:parsed.id,project:parsed.project,runId,
    phase:"capturing",captureReady:false,interval:INTERVAL_MS,
    nextAt:null,finalId:null,finalUser:null,
    startedAt:now,updatedAt:now,sent:0,
    reason:"Auto capture: waiting for a genuine chat request"
  };
}
export function ownsChat(sessions,chat,otherThanTab) {
  return Object.values(sessions).some(s=>
    s && (isActive(s) || s.phase==="review") && (s.detached||s.tabId!==otherThanTab) && s.chat===chat);
}
export function markCaptured(session,now,bootstrapUserId=null) {
  if(!session || !["capturing","bootstrap-sending","waiting-final"].includes(session.phase))
    throw Error("Capture not active");
  return {...session,captureReady:true,phase:"waiting-final",
    bootstrapUserId:bootstrapUserId||null,capturedAt:now,
    bootstrapStreamCompletedAt:null,bootstrapTransportErroredAt:null,pollErrors:0,firstErrorAt:null,pendingPolls:0,finalId:null,finalUser:null,
    nextAt:null,updatedAt:now,reason:"Request captured; waiting for completed assistant text"};
}
const finalKind=reply => reply?.kind;
const prepared=(session,now)=>({...session,phase:"preparing",nextAt:null,updatedAt:now,
  reason:"Verified text reply; preparing one continue request"});

export function decideFinal(session,reply,now,ctx={}) {
  if(!session?.captureReady || session.phase!=="waiting-final")
    return {action:"wait",session};
  const kind=finalKind(reply);
  if(kind==="empty")
    return {action:"stop",session:{...session,phase:"stopped",
      nextAt:null,reason:"Assistant completed without any text",updatedAt:now}};
  // The old final remains visible while the bootstrap's UI-sent turn
  // is still generating. Only a final attached to that user ID can start
  // the five-second timer. Never schedule from the older final.
  if(kind==="other-user"&&session.bootstrapUserId&&
     now-session.capturedAt<120000)
    return {action:"wait",session:{...session,updatedAt:now,
      reason:"Waiting for the UI-sent continue's assistant final"}};
  if(kind==="unknown"||kind==="other-user"||!kind)
    return {action:"review",session:{...session,phase:"review",nextAt:null,
      reason:"Assistant reply cannot be verified safely",updatedAt:now}};
  // Some completed ChatGPT turns have no assistant final message at all.
  // Treat a pending final as truly empty ONLY after the matching UI POST
  // finished successfully AND one full five-second settlement window passed.
  if(kind==="pending"&&session.bootstrapUserId &&
     reply.user===session.bootstrapUserId &&
     Number.isFinite(session.bootstrapStreamCompletedAt) &&
     session.bootstrapStreamCompletedAt>0 &&
     now-session.bootstrapStreamCompletedAt>=INTERVAL_MS && ctx.uiIdle===true)
    return {action:"stop",session:{...session,phase:"stopped",
      nextAt:null,updatedAt:now,
      reason:"Completed UI response had no visible text"}};
  if(kind!=="nonempty")
    return {action:"wait",session:{...session,updatedAt:now,
      reason:"Assistant is still generating; no continue sent"}};
  if(typeof reply.messageId!=="string"||!reply.messageId)
    return {action:"review",session:{...session,phase:"review",nextAt:null,
      reason:"Final assistant message ID unavailable",updatedAt:now}};
  // A new assistant final reply starts a fresh five-second interval, independently
  // of the other tabs. The same final never resets the due time.
  if(session.finalId!==reply.messageId || session.nextAt===null)
    return {action:"wait",session:{...session,finalId:reply.messageId,finalUser:reply.user,
      bootstrapUserId:null,nextAt:now+INTERVAL_MS,updatedAt:now,
      reason:"Text reply completed; continue in 5 seconds"}};
  if(now<session.nextAt) return {action:"wait",session};
  return {action:"send",session:prepared(session,now)};
}
export function resetAfterReply(session,reply,now) {
  if(reply?.kind==="empty")
    return {...session,phase:"stopped",nextAt:null,updatedAt:now,
      reason:"Assistant completed without any text"};
  if(reply?.kind!=="nonempty"||!reply.messageId)
    return {...session,phase:"review",nextAt:null,updatedAt:now,
      reason:"Response delivery or final text not confirmed; no auto replay"};
  return {...session,phase:"waiting-final",captureReady:true,
    finalId:reply.messageId,finalUser:reply.user,
    nextAt:now+INTERVAL_MS,updatedAt:now,sent:session.sent+1,
    reason:"Reply completed with text; next continue in 5 seconds"};
}
