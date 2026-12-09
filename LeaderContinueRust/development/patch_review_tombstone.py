from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/background.mjs')
s=p.read_text()
old='''  if(message.op==="status"){
    const s=(await sessions())[tabId];
    if(s&&s.chat!==currentChat.id&&isActive(s))
      return {ok:false,error:"This tab navigated to another conversation; Stop the earlier run"};
    return publicView(s);
  }'''
new='''  if(message.op==="status"){
    const all=await sessions(),s=all[tabId];
    if(s&&s.chat!==currentChat.id&&isActive(s))
      return {ok:false,error:"This tab navigated to another conversation; Stop the earlier run"};
    const tombstone=Object.values(all).find(v=>
      v.chat===currentChat.id&&v.phase==="review");
    // A tab closed during an uncertain send cannot own a visible CHECK
    // button anymore. Show its review state in the currently opened chat.
    if(tombstone && (!s || !isActive(s))) return {
      ...publicView(tombstone),tabId,reason:
        tombstone.reason+"; inspect chat, then press CHECK to reset"
    };
    return publicView(s);
  }'''
assert old in s
s=s.replace(old,new,1)
old='''      const all=await sessions();const cur=all[tabId];
      if(!cur)return publicView(null);
      const risky=["submitting","verifying"].includes(cur.phase);'''
new='''      const all=await sessions();const cur=all[tabId];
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
      if(!cur)return publicView(null);
      const risky=["submitting","verifying"].includes(cur.phase);'''
assert old in s
s=s.replace(old,new,1)
p.write_text(s)
print('Allow a reviewed closed-tab tombstone to be explicitly cleared from a new tab, never automatically')
