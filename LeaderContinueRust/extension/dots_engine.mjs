// Conservative Dot-DM-only state machine. Never infers a Dot endpoint or
// uses ChatGPT conversation UUID transport. Observations contain no message text
// except an in-memory short visible reply used to detect stable changes.
const idOk=x=>typeof x==="string"&&x.length>=4&&x.length<=512;
// The Dot UI first creates an optimistic UUID, then replaces it with a
// committed Calpico/Sentinel message ID. Never bind a run to the temporary ID.
const committed=x=>typeof x==="string"&&
  /^[a-f0-9]{32}~[a-f0-9]{32}~CalpicoMessage~Sentinel_[a-f0-9]{32}$/i.test(x);
const ready=o=>o&&o.routeOk!==false&&o.completeUI===true&&
  o.dotAfterSelf===true&&committed(o.lastSelf)&&committed(o.lastDot)&&
  o.typing===false&&o.composerReady===true&&o.editorEmpty===true&&
  o.hasAttachments===false&&typeof o.lastDotText==="string";
const noop=s=>({state:s,action:null});
export function startDot(obs,now,runId){
  if(!idOk(runId))throw Error("Run identity required");
  return {runId,phase:"waiting-final",sent:0,
    lastSelf:committed(obs?.lastSelf)?obs.lastSelf:null,
    lastDot:ready(obs)?obs.lastDot:null,
    lastText:ready(obs)?obs.lastDotText:null,
    nextAt:ready(obs)?now+5000:0,attemptedAt:0,
    expectedSelf:null,reason:"Waiting for stable visible Dot reply"};
}
export function stopDot(s,reason="Stopped by user"){
  const uncertain=s?.phase==="submitting"||s?.phase==="verifying";
  return {...s,phase:uncertain?"review":"stopped",nextAt:0,
    reason:uncertain?"Possible send; inspect Dot before restarting":reason};
}
export function observeDot(s,o,now){
  if(!s||!["waiting-final","submitting","verifying"].includes(s.phase))return noop(s);
  if(o?.routeOk===false)return noop({...s,phase:"paused",nextAt:0,reason:"Dot route changed"});
  if(s.phase==="waiting-final"){
    if(s.lastSelf&&committed(o?.lastSelf)&&o.lastSelf!==s.lastSelf)
      return noop({...s,phase:"paused",nextAt:0,reason:"New user message requires review"});
    if(!ready(o))return noop({...s,nextAt:0,reason:"Waiting for visible idle Dot final and empty composer"});
    if(s.lastDot!==o.lastDot||s.lastText!==o.lastDotText||!s.nextAt)
      return noop({...s,lastSelf:o.lastSelf,lastDot:o.lastDot,lastText:o.lastDotText,
        nextAt:now+5000,reason:"Dot reply changed; settling for five seconds"});
    if(now<s.nextAt)return noop(s);
    // Explicit non-empty message required for auto-continue. A visible empty
    // Dot message is a terminal case, not a trigger for a new send.
    if(!o.lastDotText.trim())return noop({...s,phase:"stopped",nextAt:0,reason:"Visible Dot reply is empty"});
    return {action:"send",state:{...s,phase:"submitting",nextAt:0,
      attemptedAt:now,reason:"Recorded UI send intent; waiting for exact user continue"}};
  }
  if(s.phase==="submitting"){
    if(o?.lastSelf!==s.lastSelf&&idOk(o?.lastSelf)){
      // Optimistic IDs can appear before the message body is hydrated; never
      // judge their text or bind them as the confirmed sent message.
      if(!committed(o.lastSelf))return noop(s);
      if(o.selfIsContinue!==true)
        return noop({...s,phase:"review",reason:"Different user message appeared after send intent"});
      return noop({...s,phase:"verifying",expectedSelf:o.lastSelf,
        sent:s.sent+1,attemptedAt:now,reason:"Confirmed new user continue; waiting for Dot reply"});
    }
    if(now-s.attemptedAt>30000)
      return noop({...s,phase:"review",reason:"Cannot confirm user continue after UI click"});
    return noop(s);
  }
  // Verifying response to the exact message sent by this run.
  if(committed(o?.lastSelf)&&o.lastSelf!==s.expectedSelf)
    return noop({...s,phase:"paused",reason:"Another user message superseded continue"});
  if(ready(o)&&o.lastSelf===s.expectedSelf&&o.lastDot!==s.lastDot){
    if(!o.lastDotText.trim())
      return noop({...s,phase:"stopped",nextAt:0,reason:"Visible empty Dot message"});
    return noop({...s,phase:"waiting-final",lastSelf:o.lastSelf,
      lastDot:o.lastDot,lastText:o.lastDotText,nextAt:now+5000,
      expectedSelf:null,reason:"New Dot reply; waiting five seconds"});
  }
  if(now-s.attemptedAt>180000)
    return noop({...s,phase:"paused",reason:"No verified Dot message; no automatic retry"});
  return noop(s);
}
