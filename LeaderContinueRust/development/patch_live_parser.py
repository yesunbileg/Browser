from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/protocol.mjs')
s=p.read_text()
needle='''export function lastUserAndFinal(conversation, expectedUserId = null) {
  const mapping = conversation?.mapping;'''
add='''export function lastUserAndFinal(conversation, expectedUserId = null) {
  // Live ChatGPT returns a chronological messages array, not legacy mapping.
  if (Array.isArray(conversation?.messages)) {
    if (conversation.page_info?.has_next_page) return {kind:"unknown"};
    const msgs=conversation.messages;
    let userIndex=-1;
    for(let i=msgs.length-1;i>=0;i--){
      if(msgs[i]?.author?.role==="user"){userIndex=i;break}
    }
    if(userIndex<0)return {kind:"unknown"};
    const user=msgs[userIndex]?.id;
    if(typeof user!=="string"||!user)return {kind:"unknown"};
    if(expectedUserId&&user!==expectedUserId)return {kind:"other-user",user};
    const finals=msgs.slice(userIndex+1).filter(m=>
      m?.author?.role==="assistant"&&m.recipient==="all"&&
      (m.channel==null||m.channel==="final")&&m.end_turn===true&&
      m.status==="finished_successfully"&&
      !m.metadata?.is_visually_hidden_from_conversation);
    if(!finals.length)return {kind:"pending",user};
    const msg=finals.at(-1);
    const content=msg?.content,parts=content?.parts;
    if(!msg?.id||content?.content_type!=="text"||
      content?.attachments?.length||msg?.metadata?.attachments?.length||
      !Array.isArray(parts)||parts.some(p=>typeof p!=="string"))
        return {kind:"unknown",user};
    return {kind:parts.join("\\n").trim()?"nonempty":"empty",
      user,messageId:msg.id};
  }
  const mapping = conversation?.mapping;'''
assert s.count(needle)==1
p.write_text(s.replace(needle,add,1))
print('Added new chronological messages parser, preserved legacy mapping mode')
