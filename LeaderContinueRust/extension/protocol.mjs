// Dots have their own single DM route; a Dot ID is NOT a ChatGPT
// conversation UUID and must never enter the ordinary conversation API.
export function parseDotUrl(url) {
  try {
    const u=new URL(url);
    if(u.origin!=="https://chatgpt.com")return null;
    const segments=u.pathname.split("/").filter(Boolean);
    if(segments.length!==2||segments[0]!=="dots")return null;
    const id=segments[1];
    if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}~[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))
      return null;
    return {id,project:null,kind:"dot",url:u.origin+u.pathname};
  }catch{return null;}
}

// Strict, fail-closed parsing of the currently selected user-owned conversation.
export function parseConversationUrl(url) {
  try {
    const u = new URL(url);
    // Browser-originated route URLs can carry navigation/challenge query params.
    // Only the strictly validated pathname identifies the chat; never use queries
    // or fragments to construct an outgoing API payload.
    if (u.origin !== "https://chatgpt.com") return null;
    const parts = u.pathname.split("/").filter(Boolean);
    let id, project = null;
    if (parts.length === 2 && parts[0] === "c") id = parts[1];
    else if (parts.length === 4 && parts[0] === "g" &&
      /^g-p-(?:[a-fA-F0-9]{32}(?:-[a-zA-Z0-9-]+)?|[a-zA-Z0-9]+)$/.test(parts[1]) && parts[2] === "c") {
      project = parts[1].match(/^(g-p-[a-fA-F0-9]{32})(?:-[a-zA-Z0-9-]+)?$/)?.[1] || parts[1]; id = parts[3];
    } else return null;
    if (!/^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$/.test(id)) return null;
    return { id: id.toLowerCase(), project };
  } catch { return null; }
}

function classifyFinal(msg,user){
  if(typeof msg?.id!=="string"||!msg.id)return {kind:"unknown",user};
  const c=msg.content, parts=c?.parts;
  if(c?.attachments?.length||msg.metadata?.attachments?.length)
    return {kind:"nonempty",user,messageId:msg.id};
  if(Array.isArray(parts)){
    if(parts.some(p=>typeof p==="string"?p.trim():p&&typeof p==="object"&&Object.keys(p).length))
      return {kind:"nonempty",user,messageId:msg.id};
    if(parts.every(p=>typeof p==="string")&&c.content_type==="text")
      return {kind:"empty",user,messageId:msg.id};
  }
  if(typeof c?.text==="string")return {kind:c.text.trim()?"nonempty":"empty",user,messageId:msg.id};
  return {kind:"unknown",user};
}

export function lastUserAndFinal(conversation, expectedUserId = null) {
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
    return classifyFinal(msg,user);
  }
  const mapping = conversation?.mapping;
  let node = conversation?.current_node;
  if (!mapping || typeof mapping !== "object" || typeof node !== "string") return {kind:"unknown"};
  const seen = new Set(), candidates = [];
  let user = null;
  for (let count=0; count<50000 && typeof node === "string" && !seen.has(node); count++) {
    seen.add(node);
    const item = mapping[node];
    const msg = item?.message;
    if (msg?.author?.role === "user") {
      user = msg.id || null;
      break;
    }
    if (msg?.author?.role === "assistant" && msg?.recipient === "all" &&
      (msg?.channel == null || msg.channel === "final") &&
      msg?.end_turn === true && msg?.status === "finished_successfully" &&
      !msg?.metadata?.is_visually_hidden_from_conversation) candidates.push(msg);
    node = item?.parent;
  }
  if (!user) return {kind:"unknown"};
  if (expectedUserId && user !== expectedUserId) return {kind:"other-user",user};
  if (!candidates.length) return {kind:"pending",user};
  const msg = candidates[0];
  return classifyFinal(msg,user);
}

export function sanitizedTemplate(body) {
  if (!body || typeof body !== "object" || Array.isArray(body) ||
    !Array.isArray(body.messages) || !body.messages.length) return null;
  // The prompt, raw requests, sensitive metadata and generation state never persist.
  const model = body.model;
  if (typeof model !== "string" || model.length > 128) return null;
  const copy = structuredClone(body);
  for (const key of ["messages","conversation_id","parent_message_id","client_contextual_info",
    "turn_attribution","genui_state_snapshots","supported_encodings","system_hints"]) delete copy[key];
  const encoded = JSON.stringify(copy);
  return encoded.length <= 24000 ? copy : null;
}

export function buildPayload(template, conversation, parent, messageId, projectId) {
  if (!template || !conversation || !parent || !messageId) throw Error("Missing confirmed conversation fields");
  const body = structuredClone(template);
  body.action = "next";
  body.conversation_id = conversation;
  body.parent_message_id = parent;
  if (projectId) {
    body.gizmo_id = projectId;
    body.conversation_mode = {kind:"gizmo_interaction",gizmo_id:projectId};
  }
  body.messages = [{
    id: messageId, author:{role:"user",name:null,metadata:{}},
    content:{content_type:"text",parts:["continue"]},metadata:{},
    recipient:"all",status:"finished_successfully",
    create_time:Date.now()/1000,end_turn:null,channel:null,weight:1
  }];
  return body;
}
