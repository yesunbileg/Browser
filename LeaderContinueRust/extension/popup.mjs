import {REGISTRY} from "./registry.mjs";
import {isActive} from "./core.mjs";

const $=id=>document.getElementById(id);
let rows=[],current=null,busy=false,revision=0;
const send=(op,fields={})=>chrome.runtime.sendMessage({channel:"lc5s-popup",op,...fields});
const label=r=>isActive(r)?"ON":r.phase==="review"?"CHECK":r.phase==="paused"?"PAUSED":"OFF";
const timer=r=>isActive(r)?(r.nextAt?Math.max(0,Math.ceil((r.nextAt-Date.now())/1000))+"s":"5s"):"—";
function element(tag,cls,text){
  const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;
}
function render(){
  const list=$("rows");
  list.replaceChildren();
  for(const r of rows){
    const line=element("div","row");
    const name=element("button","name",r.title);name.type="button";name.title=r.title+" — "+(r.reason||"Open chat");
    name.onclick=()=>act("open",r.chat);
    const time=element("span","timer",timer(r));time.dataset.chat=r.chat;
    const toggle=element("button","switch",label(r));toggle.type="button";toggle.title=r.reason||label(r);
    toggle.dataset.phase=label(r).toLowerCase();toggle.setAttribute("aria-label",r.title+" "+label(r));
    toggle.onclick=()=>act(isActive(r)?"off":"on",r.chat,{restartOf:r.runId,restartPhase:r.phase});
    const remove=element("button","remove","×");remove.type="button";remove.title="Remove from list";remove.setAttribute("aria-label","Remove "+r.title);
    remove.onclick=()=>act("remove",r.chat);
    for(const b of [name,toggle,remove])b.disabled=busy;
    line.append(name,time,toggle,remove);list.append(line);
  }
  $("count").textContent=rows.filter(isActive).length+" running";
  $("empty").hidden=rows.length>0;
  $("add").hidden=!current||rows.some(r=>r.chat===current.chat);
  $("add").disabled=busy;
}
async function refresh(){
  const generation=++revision;
  try{
    const [a,b]=await Promise.all([send("list"),send("current")]);
    if(generation!==revision)return;
    if(!a?.ok)throw Error(a?.error||"List unavailable");
    rows=a.rows||[];current=b?.current||null;render();
  }catch(e){$("notice").textContent=String(e?.message||e);}
}
async function act(op,chat,fields={}){
  if(busy)return;busy=true;render();$("notice").textContent="";
  try{const res=await send(op,chat?{chat,...fields}:fields);if(!res?.ok)throw Error(res?.error||"Action failed");
    $("notice").textContent=res.notice||"";
  }catch(e){$("notice").textContent=String(e?.message||e);}
  finally{busy=false;await refresh();}
}
$("add").onclick=()=>act("start-current");
chrome.storage.onChanged.addListener((changes,area)=>{if(area==="local"&&changes[REGISTRY]&&!busy)void refresh()});
setInterval(()=>{for(const n of $("rows").querySelectorAll(".timer")){
  const r=rows.find(r=>r.chat===n.dataset.chat);if(r)n.textContent=timer(r);
}},250);
void refresh();
