from pathlib import Path
root=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension')
p=root/'core.mjs';s=p.read_text()
old='const active = new Set(["capturing","waiting-final","preparing","submitting","verifying"]);'
new='const active = new Set(["capturing","bootstrap-sending","waiting-final","preparing","submitting","verifying"]);'
assert old in s;s=s.replace(old,new)
old='if(!session || !["capturing","waiting-final"].includes(session.phase))'
new='if(!session || !["capturing","bootstrap-sending","waiting-final"].includes(session.phase))'
assert old in s;s=s.replace(old,new)
p.write_text(s)
p=root/'background.mjs';s=p.read_text()
old='const ACTIVE = new Set(["capturing","waiting-final","preparing","submitting","verifying"]);'
new='const ACTIVE = new Set(["capturing","bootstrap-sending","waiting-final","preparing","submitting","verifying"]);'
assert old in s;s=s.replace(old,new)
old='''  if(message.op==="bootstrap_failed"){'''
new='''  if(message.op==="bootstrap_submit_intent"){
    return lock(async()=>{
      const all=await sessions(),s=all[tabId];
      if(!s||s.chat!==currentChat.id||s.runId!==message.runId||
        s.phase!=="capturing")return {ok:false,error:"Stale or duplicate UI submit intent"};
      const armed={...s,phase:"bootstrap-sending",updatedAt:ms(),
        reason:"UI continue submission armed; awaiting its real request"};
      all[tabId]=armed;await saveSessions(all);return publicView(armed);
    });
  }
  if(message.op==="bootstrap_failed"){'''
assert old in s;s=s.replace(old,new,1)
old='s.phase!=="capturing")return {ok:false,error:"Stale bootstrap failure ignored"};'
new='!["capturing","bootstrap-sending"].includes(s.phase))return {ok:false,error:"Stale bootstrap failure ignored"};'
assert old in s;s=s.replace(old,new,1)
old='["status","start","stop","bootstrap_failed"]'
new='["status","start","stop","bootstrap_failed","bootstrap_submit_intent"]'
assert old in s;s=s.replace(old,new,1)
old='const risky=["submitting","verifying"].includes(cur.phase);'
new='const risky=["bootstrap-sending","submitting","verifying"].includes(cur.phase);'
assert old in s;s=s.replace(old,new,1)
old='["preparing","submitting","verifying"].includes(s.phase)'
new='["bootstrap-sending","preparing","submitting","verifying"].includes(s.phase)'
assert s.count(old)>=3;s=s.replace(old,new)
old='s.phase!=="capturing"||s.chat!==request.conversation_id'
new='!["capturing","bootstrap-sending"].includes(s.phase)||s.chat!==request.conversation_id'
assert old in s;s=s.replace(old,new,1)
old='cur.runId!==snapshot.runId||cur.phase!=="capturing"'
new='cur.runId!==snapshot.runId||!["capturing","bootstrap-sending"].includes(cur.phase)'
assert old in s;s=s.replace(old,new,1)
p.write_text(s)
print('First DOM submit intent persisted before click and treated as risky in stop/restart/tab close')
