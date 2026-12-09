// Project-only native bridge. Only opaque chat IDs and control commands cross
// this boundary; no provider credentials, browser cookies, prompts, or replies.
const HOST="com.yesko.leader_continue";
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const PROJECT=/^g-p-[a-f0-9]{32}$/i;
let port=null,sequence=0;
const pending=new Map();

function disconnect(){
  port=null;
  for(const [id,p] of pending){clearTimeout(p.timeout);p.resolve({ok:false,error:"Native agent disconnected"});}
  pending.clear();
}
function connect(){
  if(port)return port;
  if(typeof chrome?.runtime?.connectNative!=="function")return null;
  try{
    const p=chrome.runtime.connectNative(HOST);
    p.onMessage.addListener(data=>{
      const wait=pending.get(data?.id);
      if(!wait)return;
      pending.delete(data.id);clearTimeout(wait.timeout);
      wait.resolve(data&&typeof data.ok==="boolean"?data:{ok:false,error:"Invalid native reply"});
    });
    p.onDisconnect.addListener(disconnect);
    port=p;
    return port;
  }catch{return null;}
}
export function agentCommand(op,params={}){
  if(!["hello","start","status","stop"].includes(op))return Promise.resolve({ok:false,error:"Invalid native command"});
  if(op!=="hello" && (typeof params.chat!=="string"||!UUID.test(params.chat)))return Promise.resolve({ok:false,error:"Invalid conversation ID"});
  if(op==="start" && (typeof params.project!=="string"||!PROJECT.test(params.project)))return Promise.resolve({ok:false,error:"Invalid Project ID"});
  if(op==="start" && (typeof params.startId!=="string"||!UUID.test(params.startId)))return Promise.resolve({ok:false,error:"Fresh start ID required"});
  if(op==="start" && (params.restartOf!==undefined||params.restartPhase!==undefined) &&
     (typeof params.restartOf!=="string"||!UUID.test(params.restartOf)||
      !["stopped","paused"].includes(params.restartPhase)))
    return Promise.resolve({ok:false,error:"Invalid prior native run fence"});
  const p=connect();
  if(!p)return Promise.resolve({ok:false,error:"Native agent unavailable"});
  const id="n"+(++sequence);
  return new Promise(resolve=>{
    const timeout=setTimeout(()=>{
      pending.delete(id);resolve({ok:false,error:"Native agent timeout"});
    },15000);
    pending.set(id,{resolve,timeout});
    try{p.postMessage({id,op,...params})}catch{
      pending.delete(id);clearTimeout(timeout);
      resolve({ok:false,error:"Native messaging failed"});
    }
  });
}
export async function agentProject(project){
  if(!project||!PROJECT.test(project))return false;
  const status=await agentCommand("hello");
  return status.ok===true&&status.project===project&&status.mode==="omnimcp-project";
}
