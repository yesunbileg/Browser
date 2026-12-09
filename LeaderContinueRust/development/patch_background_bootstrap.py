from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/background.mjs')
s=p.read_text()
s=s.replace('''  sent:s.sent||0,reason:s.reason||"",now:ms()}:''','''  sent:s.sent||0,reason:s.reason||"",runId:s.runId||"",now:ms()}:''',1)
needle='''  if(message.op==="stop"){
    return lock(async()=>{'''
branch='''  if(message.op==="bootstrap_failed"){
    const reason=typeof message.reason==="string" ?
      message.reason.slice(0,240):"ChatGPT DOM bootstrap failed";
    return lock(async()=>{
      const all=await sessions(),s=all[tabId];
      if(!s||s.chat!==currentChat.id||s.runId!==message.runId||
         s.phase!=="capturing")return {ok:false,error:"Stale bootstrap failure ignored"};
      const result={...s,phase:"review",updatedAt:ms(),nextAt:null,
        reason:"Bootstrap: "+reason+"; inspect chat before restarting"};
      all[tabId]=result;await saveSessions(all);
      const cap=await captures();delete cap[tabId];await saveCaptures(cap);
      return publicView(result);
    });
  }
'''
assert needle in s;s=s.replace(needle,branch+needle,1)
old='''if(message?.channel==="lc5s"&&["status","start","stop"].includes(message.op)){'''
new='''if(message?.channel==="lc5s"&&["status","start","stop","bootstrap_failed"].includes(message.op)){'''
assert old in s;s=s.replace(old,new,1)
old='''    const all=await sessions();if(!all[tabId])return;
    delete all[tabId];await saveSessions(all);'''
new='''    const all=await sessions(),s=all[tabId];if(!s)return;
    if(["preparing","submitting","verifying"].includes(s.phase)){
      all[tabId]={...s,phase:"review",nextAt:null,updatedAt:ms(),
        reason:"Tab closed during in-flight continue; inspect the chat before restarting"};
    }else delete all[tabId];
    await saveSessions(all);'''
assert old in s;s=s.replace(old,new,1)
old='''    all[tabId]={...s,phase:"stopped",nextAt:null,reason:"Tab navigated to another conversation"};'''
new='''    const risky=["preparing","submitting","verifying"].includes(s.phase);
    all[tabId]={...s,phase:risky?"review":"stopped",nextAt:null,
      reason:risky?"Tab navigated away during in-flight continue; inspect chat before restarting":
        "Tab navigated to another conversation"};'''
assert old in s;s=s.replace(old,new,1)
p.write_text(s)
print('Background bootstrap failure handler and risky tab close/navigation review tombstone implemented')
