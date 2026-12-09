from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/core.mjs')
s=p.read_text()
old='export function markCaptured(session,now) {'
new='export function markCaptured(session,now,bootstrapUserId=null) {'
assert old in s;s=s.replace(old,new,1)
old='''  return {...session,captureReady:true,phase:"waiting-final",
    nextAt:null,updatedAt:now,reason:"Request captured; waiting for completed assistant text"};'''
new='''  return {...session,captureReady:true,phase:"waiting-final",
    bootstrapUserId:bootstrapUserId||null,capturedAt:now,
    nextAt:null,updatedAt:now,reason:"Request captured; waiting for completed assistant text"};'''
assert old in s;s=s.replace(old,new,1)
old='''  if(kind==="unknown"||kind==="other-user"||!kind)
    return {action:"review",session:{...session,phase:"review",nextAt:null,
      reason:"Assistant reply cannot be verified safely",updatedAt:now}};'''
new='''  // The old final remains visible while the bootstrap's UI-sent turn
  // is still generating. Only a final attached to that user ID can start
  // the five-second timer. Never schedule from the older final.
  if(kind==="other-user"&&session.bootstrapUserId&&
     now-session.capturedAt<120000)
    return {action:"wait",session:{...session,updatedAt:now,
      reason:"Waiting for the UI-sent continue's assistant final"}};
  if(kind==="unknown"||kind==="other-user"||!kind)
    return {action:"review",session:{...session,phase:"review",nextAt:null,
      reason:"Assistant reply cannot be verified safely",updatedAt:now}};'''
assert old in s;s=s.replace(old,new,1)
old='''    return {action:"wait",session:{...session,finalId:reply.messageId,finalUser:reply.user,
      nextAt:now+INTERVAL_MS,updatedAt:now,
      reason:"Text reply completed; continue in 5 seconds"}};'''
new='''    return {action:"wait",session:{...session,finalId:reply.messageId,finalUser:reply.user,
      bootstrapUserId:null,nextAt:now+INTERVAL_MS,updatedAt:now,
      reason:"Text reply completed; continue in 5 seconds"}};'''
assert old in s;s=s.replace(old,new,1)
p.write_text(s)
print('Pinned initial UI bootstrap to its user ID; old final cannot start the timer')
