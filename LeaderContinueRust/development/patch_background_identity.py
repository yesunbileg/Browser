from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/background.mjs')
s=p.read_text()
old='''    const template=sanitizedTemplate(request);
    if(!template)return;
    const pending=sessions().then(all=>{'''
new='''    const template=sanitizedTemplate(request);
    if(!template)return;
    const user=request.messages?.find(m=>m?.author?.role==="user");
    const bootstrapUserId=typeof user?.id==="string"&&user.id.length<=256?user.id:null;
    const pending=sessions().then(all=>{'''
assert old in s;s=s.replace(old,new,1)
old='''        template,sourceProject:request.gizmo_id||null};'''
new='''        template,sourceProject:request.gizmo_id||null,bootstrapUserId};'''
assert old in s;s=s.replace(old,new,1)
old='''      if(!profile||!bearer?.startsWith("Bearer ")){
        all[info.tabId]={...cur,updatedAt:ms(),
          reason:"Request observed but the required PoW/session headers are unavailable"};'''
new='''      if(!profile||!bearer?.startsWith("Bearer ")||!snapshot.bootstrapUserId){
        all[info.tabId]={...cur,updatedAt:ms(),
          reason:!snapshot.bootstrapUserId?
            "Request observed without a user message ID; cannot verify its reply":
            "Request observed but the required PoW/session headers are unavailable"};'''
assert old in s;s=s.replace(old,new,1)
old='''        all[info.tabId]={...markCaptured(cur,ms()),nextPollAt:ms()};'''
new='''        all[info.tabId]={...markCaptured(cur,ms(),snapshot.bootstrapUserId),nextPollAt:ms()};'''
assert old in s;s=s.replace(old,new,1)
old='''    const observation=lastUserAndFinal(response);'''
new='''    const observation=lastUserAndFinal(response,current.bootstrapUserId||null);'''
assert old in s;s=s.replace(old,new,1)
p.write_text(s)
print('Real captured request user ID anchors final response verification')
