from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/background.mjs')
s=p.read_text()
old='''  if(requirements.force_login||requirements.turnstile?.required||requirements.turnstile_required||
    requirements.arkose?.required)throw Error("Additional human verification required");'''
new='''  if(requirements.force_login||requirements.arkose?.required)
    throw Error("Sign-in or human challenge required; inspect ChatGPT UI");
  if(requirements.turnstile?.required||requirements.turnstile_required){
    // Do not bypass Turnstile or manufacture tokens. Ask the ordinary ChatGPT
    // UI to submit the next turn using its supported, first-party flow.
    const tab=await chrome.tabs.get(s.tabId).catch(()=>null);
    const route=parseConversationUrl(tab?.url||"");
    if(!route||route.id!==s.chat||route.project!==s.project)
      throw Error("Chat tab changed before legitimate UI fallback");
    const armed=await setIfCurrent(s.tabId,s.runId,["preparing"],cur=>({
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
  }'''
assert s.count(old)==1
p.write_text(s.replace(old,new,1))
print("Server-required Turnstile now requests legitimate first-party ChatGPT UI fallback (no bypass)")
