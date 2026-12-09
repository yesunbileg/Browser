"use strict";
const $=id=>document.getElementById(id);
const names={a:"Audio",t:"Thumbnail + Audio",v:"MP4",h:"HD"};
const BASE="http://127.0.0.1:47862";
const ask=(u,m="GET")=>new Promise(resolve=>{
  try{chrome.runtime.sendMessage({u,m},r=>resolve(chrome.runtime.lastError?{ok:false,t:chrome.runtime.lastError.message}:r||{ok:false,t:"No response"}));}
  catch(e){resolve({ok:false,t:e.message});}
});
const busy=s=>/^(downloading|queued|stopping|pausing)/.test(s);
const fmt=n=>n>=1e9?(n/1e9).toFixed(2)+" GB":n>=1e6?(n/1e6).toFixed(2)+" MB":(n/1000).toFixed(1)+" KB";
let view="catalog",last=null,files=[],libraryBytes=0,lastKey="",inFlight=false,refreshAgain=false,lastLibrary=0;
const metadata=new Map(),thumbs=new Map();
let openMenu="",editing=false,currentPlaylist=null,collections=[],deleting=false,dialogMode="",pendingMove=[],pendingDelete=[];
const selected=new Set();
const itemKey=j=>j.id+"/"+j.format;
const currentCollection=()=>collections.find(x=>x.id===currentPlaylist);
function validKey(k){return typeof k==="string"&&/^[\w-]{11}\/[atvh]$/.test(k);}
function cleanCollections(value){
  if(!Array.isArray(value))return [];
  return value.filter(x=>x&&typeof x.id==="string"&&/^pl-[a-f0-9-]{36}$/.test(x.id)&&typeof x.name==="string"&&Array.isArray(x.items)).map(x=>({id:x.id,name:x.name.slice(0,30),items:[...new Set(x.items.filter(validKey))]}));
}
async function saveCollections(){
  try{await chrome.storage.local.set({localPlaylists:collections});renderCollections();return true;}
  catch(e){msg("Playlist could not be saved: "+e.message);return false;}
}
let catalogSignature="";
function renderCollections(){
  const sig=JSON.stringify([collections,files.map(itemKey)]);if(sig===catalogSignature)return;catalogSignature=sig;
  const root=$("playlistCards");root.replaceChildren();
  const existing=new Set(files.map(itemKey));
  for(const p of collections){
    const b=button("",()=>{currentPlaylist=p.id;navigate("library",true);},"folder");
    const thumb=elem("span",undefined,"folder-thumb"),info=elem("span",undefined,"folder-info");
    thumb.append(leoIcon("product-playlist"));info.append(elem("span",p.name,"folder-name"),elem("span",p.items.filter(k=>existing.has(k)).length+" items","muted"));
    b.append(thumb,info,leoIcon("carat-right"));root.append(b);
  }
}
function edit(on){editing=on;selected.clear();openMenu="";renderLibrary();}
function visibleFiles(){
  const q=$("search").value.trim().toLowerCase(),f=$("filter").value,order=$("sort").value,p=currentCollection();
  const list=files.filter(j=>(!p||p.items.includes(itemKey(j)))&&(!q||j.id.toLowerCase().includes(q)||title(j.id).toLowerCase().includes(q))&&(!f||j.format===f));
  list.sort((a,b)=>p?p.items.indexOf(itemKey(a))-p.items.indexOf(itemKey(b)):order==="size"?b.bytes-a.bytes:order==="id"?a.id.localeCompare(b.id):b.modified-a.modified);
  return list;
}
function updateSelection(list=visibleFiles()){
  const keys=new Set(list.map(itemKey));for(const k of selected)if(!keys.has(k))selected.delete(k);
  $("selectedCount").textContent=selected.size+" selected";
  $("selectAll").textContent=list.length&&selected.size===list.length?"Deselect all":"Select all";
  $("selectAll").disabled=!list.length||deleting;
  for(const id of ["moveSelected","removeSelected","deleteSelected"])$(id).disabled=!selected.size||deleting;
  $("removeSelected").hidden=!currentCollection();
  $("deleteSelected").textContent=currentCollection()?"Delete files":"Remove";
  $("doneEdit").disabled=deleting;
}
function toggleSelected(k){if(deleting)return;if(selected.has(k))selected.delete(k);else selected.add(k);renderLibrary();}
function askPlaylist(mode,keys=[]){
  dialogMode=mode;pendingMove=[...keys];const p=currentCollection();
  $("dialogTitle").textContent=mode==="move"?"Move to playlist":mode==="rename"?"Rename playlist":"New playlist";
  $("playlistNameLabel").hidden=$("playlistName").hidden=mode==="move";
  $("destinationLabel").hidden=$("destination").hidden=mode!=="move";
  $("playlistName").required=mode!=="move";$("playlistName").value=mode==="rename"?p?.name||"":"";
  $("destination").replaceChildren();
  for(const c of collections.filter(c=>c.id!==currentPlaylist)){const o=elem("option",c.name);o.value=c.id;$("destination").append(o);}
  const o=elem("option","＋ New playlist");o.value="new";$("destination").append(o);
  $("confirmDialog").textContent=mode==="move"?"Move":"Save";$("playlistDialog").showModal();
}
async function deleteFiles(keys){
  if(deleting||!keys.length)return;pendingDelete=[...new Set(keys)].filter(validKey);
  $("deleteDescription").textContent="Permanently delete "+pendingDelete.length+" selected saved format"+(pendingDelete.length===1?"":"s")+"?";
  $("deleteDialog").showModal();
}
async function runDelete(keys){
  deleting=true;updateSelection();let ok=0,failed=[];const removed=new Set();
  for(const k of keys){const r=await ask("/remove/"+k,"POST");if(r.ok&&r.t==="ok"){ok++;removed.add(k);}else failed.push(r.t||"Core unavailable");}
  files=files.filter(j=>!removed.has(itemKey(j)));
  for(const p of collections)p.items=p.items.filter(k=>!removed.has(k));
  if(removed.size){await saveCollections();await chrome.storage.local.set({libraryRevision:Date.now()}).catch(()=>{});}
  for(const k of removed)selected.delete(k);
  for(const [id,pending] of thumbs){if(!files.some(j=>j.id===id&&j.format==="t")){thumbs.delete(id);pending.then(url=>{if(url)URL.revokeObjectURL(url);});}}
  deleting=false;lastLibrary=0;renderLibrary();await refresh(true);
  msg(ok+" format"+(ok===1?"":"s")+" deleted."+(failed.length?" "+failed.length+" failed: "+[...new Set(failed)].join("; "):""));
}
async function reorder(k,delta){
  const p=currentCollection();if(!p||deleting)return;const i=p.items.indexOf(k),j=i+delta;if(i<0||j<0||j>=p.items.length)return;
  [p.items[i],p.items[j]]=[p.items[j],p.items[i]];await saveCollections();renderLibrary();
}
function msg(s){$("notice").hidden=!s;$("notice").textContent=s;$("notice").className="message";}
function elem(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function button(text,action,cls){const e=elem("button",text,cls);e.type="button";e.onclick=e2=>{if(e2.isTrusted)action();};return e;}
function leoIcon(name){const e=elem("span",undefined,"leo-icon");e.dataset.icon=name;e.setAttribute("aria-hidden","true");return e;}
function setIcon(e,name){if(e.firstElementChild?.dataset.icon===name)return;e.replaceChildren(leoIcon(name));}
function safeId(id){return typeof id==="string"&&/^[\w-]{11}$/.test(id);}
function title(id){return metadata.get(id)?.title||id;}
async function readMetadata(){
  const keys=[...new Set([...files.map(x=>x.id),...(last?.jobs||[]).map(x=>x.id)])].filter(safeId);
  if(!keys.length)return;
  try{const values=await chrome.storage.local.get(keys.map(id=>"media:"+id));for(const id of keys){const data=values["media:"+id];if(typeof data?.title==="string"&&data.title.trim())metadata.set(id,{title:data.title.slice(0,300)});}}catch{}
}
function info(s){
  const m=s.match(/(\d+)\/(\d+)/),parts=s.split("|"),stage=parts[0];
  return {label:stage.replace(/\b\d+\/\d+\b/,x=>x.split("/").map(n=>fmt(Number(n))).join(" / "))+(parts[1]?" · "+fmt(Number(parts[1]))+"/s":"")+(parts[2]?" · "+parts[2]+"s remaining":""),ratio:m&&Number(m[2])>0?Math.min(1,Number(m[1])/Number(m[2])):null};
}
function empty(root,text){const box=elem("div",undefined,"empty");box.append(elem("span","▤","empty-icon"),elem("div",text));root.replaceChildren(box);}
function coverFor(id,node){
  if(!files.some(x=>x.id===id&&x.format==="t"))return;
  let pending=thumbs.get(id);
  if(!pending){
    pending=(async()=>{const r=await ask("/has/"+id);if(!r.ok)return null;try{const d=JSON.parse(r.t);if(!d.formats?.includes("t")||!(/^[0-9a-f]{32}$/.test(d.token)))return null;const res=await fetch(BASE+"/m/"+d.token+"/"+id+"/t/cover",{signal:AbortSignal.timeout(5000)});if(!res.ok||!/^image\/(jpeg|png|webp)$/.test(res.headers.get("content-type")||""))return null;const blob=await res.blob();return blob.size<=8*1024*1024?URL.createObjectURL(blob):null;}catch{return null;}})();
    thumbs.set(id,pending);
  }
  pending.then(url=>{if(url&&node.isConnected){const img=elem("img");img.alt="";img.src=url;img.onerror=()=>img.remove();node.append(img);}else if(!url&&thumbs.get(id)===pending)thumbs.delete(id);});
}
function mediaRow(j,{job=false}={}){
  const row=elem("article",undefined,"media-row"),thumb=elem("div",undefined,"thumb");
  row.dataset.key=itemKey(j);row.dataset.video=j.id;row.dataset.format=j.format;
  thumb.append(leoIcon(j.format==="a"||j.format==="t"?"file-audio":"file-video"));
  if(!job){const bars=elem("span",undefined,"playing-bars");for(let i=0;i<4;i++)bars.append(elem("i"));bars.hidden=true;const progress=elem("span",undefined,"played-progress");progress.hidden=true;progress.append(elem("i"));thumb.append(bars,progress);}
  thumb.setAttribute("aria-hidden","true");
  const details=elem("div",undefined,"media-info"),link=elem("a",title(j.id),"media-name");
  link.href="https://www.youtube.com/watch?v="+encodeURIComponent(j.id);link.target="_blank";link.rel="noopener";
  const meta=elem("div",undefined,"media-details");
  meta.append(elem("span",names[j.format]||j.format,"format-label"),elem("span",job?info(j.status).label:"✓ "+fmt(j.bytes)));
  details.append(link,meta);row.append(thumb,details);
  queueMicrotask(()=>coverFor(j.id,thumb));return row;
}
async function control(j,action){
  if(action==="cancel"&&!confirm("Delete incomplete files for "+title(j.id)+" / "+names[j.format]+"? Finished media is protected."))return;
  const r=await ask(action==="resume"?"/dl/"+j.id+"/"+j.format:"/ctl/"+j.id+"/"+j.format+"/"+action,"POST");
  if(!r.ok||r.t.startsWith("error"))msg(r.t||"Core unavailable");else msg("");
  lastKey="";await refresh();
}
function renderJobs(data){
  last=data;$("counts").textContent=data.active+" active · "+data.queued+" queued";
  $("jobsSummary").textContent=$("counts").textContent;$("limit").value=String(data.limit);
  $("pauseAll").disabled=$("stopAll").disabled=!data.jobs.some(j=>busy(j.status));
  const root=$("joblist");
  if(!data.jobs.length){if(!root.querySelector(".empty"))empty(root,"No pending downloads.");return;}
  root.querySelector(".empty")?.remove();const keep=new Set();
  for(const j of data.jobs){
    const k=itemKey(j),p=info(j.status);keep.add(k);
    let box=[...root.children].find(e=>e.dataset.job===k);
    if(!box){box=elem("div");box.dataset.job=k;box.append(mediaRow(j,{job:true}));const controls=elem("div",undefined,"job-controls");controls.append(elem("progress"));controls.append(elem("div",undefined,"job-actions"));box.append(controls);root.append(box);}
    box.querySelector(".media-name").textContent=title(j.id);const label=box.querySelector(".media-details span:last-child");if(label.textContent!==p.label)label.textContent=p.label;
    const bar=box.querySelector("progress");bar.max=1;bar.hidden=p.ratio===null;if(p.ratio!==null)bar.value=p.ratio;bar.setAttribute("aria-label","Download stage progress");
    const state=/^(pausing|stopping)/.test(j.status)?"stopping":busy(j.status)?"busy":"retry",actions=box.querySelector(".job-actions");
    if(actions.dataset.state!==state){actions.dataset.state=state;actions.replaceChildren();if(state==="busy")actions.append(button("Pause",()=>control(j,"pause")),button("Stop",()=>control(j,"stop")));else if(state==="retry")actions.append(button("Resume / Retry",()=>control(j,"resume")),button("Delete partial",()=>control(j,"cancel")));}
  }
  for(const e of [...root.children])if(!keep.has(e.dataset.job))e.remove();
}
let dragState=null,menuAnchor=null,menuPopup=null,now=null,playerBusy=false,seeking=false;let queue=null,shuffle=false,queueRepeat=false,changingTrack=false,volumeEditing=false;
function closeRowMenu(restore=false){
  if(!menuPopup)return;const a=menuAnchor,p=menuPopup;menuPopup=null;menuAnchor=null;
  if(p.matches(":popover-open"))p.hidePopover();p.remove();a?.setAttribute("aria-expanded","false");if(restore&&a?.isConnected)a.focus();
}
function showRowMenu(anchor,j,keys=[itemKey(j)]){
  if(menuAnchor===anchor){closeRowMenu(true);return;}
  closeRowMenu();const key=itemKey(j),pop=elem("div",undefined,"leo-row-menu");pop.setAttribute("popover","auto");pop.setAttribute("role","menu");
  function action(label,icon,fn){const b=button(label,()=>{closeRowMenu();fn();});b.append(leoIcon(icon));b.setAttribute("role","menuitem");pop.append(b);}
  action("Open YouTube","play-filled",()=>chrome.tabs.create({url:"https://www.youtube.com/watch?v="+encodeURIComponent(j.id)}));
  action("Move video","folder-exchange",()=>askPlaylist("move",keys));
  action("Delete selected video formats","trash",()=>deleteFiles(keys));
  action("Copy video ID","check-circle-outline",async()=>{try{await navigator.clipboard.writeText(j.id);msg("Video ID copied.");}catch{msg(j.id);}});
  document.body.append(pop);menuAnchor=anchor;menuPopup=pop;anchor.setAttribute("aria-expanded","true");
  pop.addEventListener("toggle",e=>{if(e.newState==="closed"&&menuPopup===pop)closeRowMenu();});
  pop.showPopover();const a=anchor.getBoundingClientRect(),r=pop.getBoundingClientRect();
  pop.style.left=Math.max(4,Math.min(innerWidth-r.width-4,a.right-r.width))+"px";
  const bottom=a.bottom+4;pop.style.top=(bottom+r.height<=innerHeight?bottom:Math.max(4,a.top-r.height-4))+"px";
  pop.addEventListener("keydown",e=>{const items=[...pop.querySelectorAll("button")];if(e.key==="Escape"){e.preventDefault();closeRowMenu(true);}else if(["ArrowDown","ArrowUp","Home","End"].includes(e.key)){e.preventDefault();const i=items.indexOf(document.activeElement);items[e.key==="Home"?0:e.key==="End"?items.length-1:(i+(e.key==="ArrowDown"?1:-1)+items.length)%items.length]?.focus();}});
  pop.querySelector("button")?.focus({preventScroll:true});
}
function updatePlayingRows(){
  for(const row of document.querySelectorAll("#savedlist .media-row")){
    const f=now?.format||"";
    const active=!!now&&row.dataset.video===now.id&&(row.dataset.formats||row.dataset.format).split(",").includes(f);for(const chip of row.querySelectorAll(".format-chip"))chip.classList.toggle("playing",active&&chip.dataset.format===f);
    row.classList.toggle("now-playing",active);
    const bars=row.querySelector(".playing-bars"),bar=row.querySelector(".played-progress");
    if(bars)bars.hidden=!active||now.paused;
    if(bar){bar.hidden=!active||!(now.duration>0);if(active&&now.duration>0)bar.firstElementChild.style.width=Math.min(100,now.time/now.duration*100)+"%";}
  }
}
function startDrag(e,row,key){
  if(!e.isTrusted||e.button!==0||deleting||dragState||!currentCollection())return;
  e.preventDefault();
  const root=$("savedlist"),pointer=e.pointerId,start=e.clientY,collection=currentCollection().id;
  let started=false,target=null;
  dragState={key};
  const move=ev=>{
    if(ev.pointerId!==pointer)return;
    const dy=ev.clientY-start;if(!started&&Math.abs(dy)<10)return;started=true;
    ev.preventDefault();row.classList.add("dragging");row.style.transform="translateY("+dy+"px)";
    const siblings=[...root.querySelectorAll(".media-row")].filter(x=>x!==row);
    for(const r of siblings)r.classList.remove("drop-before","drop-after");
    target=siblings.find(r=>ev.clientY<r.getBoundingClientRect().top+r.getBoundingClientRect().height/2);
    if(target)target.classList.add("drop-before");else siblings.at(-1)?.classList.add("drop-after");
  };
  const finish=async ev=>{
    if(ev.pointerId!==undefined&&ev.pointerId!==pointer)return;
    if(ev.type==="keydown"&&ev.key!=="Escape")return;
    window.removeEventListener("pointermove",move,true);window.removeEventListener("pointerup",finish,true);window.removeEventListener("pointercancel",finish,true);window.removeEventListener("blur",finish,true);window.removeEventListener("keydown",finish,true);
    row.style.transform="";row.classList.remove("dragging");for(const r of root.children)r.classList.remove("drop-before","drop-after");
    const p=currentCollection();dragState=null;
    if(started&&ev.type==="pointerup"&&p?.id===collection){const id=key.split("/")[0],moving=p.items.filter(k=>k.startsWith(id+"/")),order=p.items.filter(k=>!k.startsWith(id+"/"));let i=target?order.findIndex(k=>k.startsWith(target.dataset.video+"/")):order.length;if(i<0)i=order.length;order.splice(i,0,...moving);p.items=order;await saveCollections();}
    renderLibrary();
  };
  window.addEventListener("pointermove",move,{capture:true,passive:false});window.addEventListener("pointerup",finish,true);window.addEventListener("pointercancel",finish,true);window.addEventListener("blur",finish,true);window.addEventListener("keydown",finish,true);
}
function grouped(list){
  const map=new Map();for(const j of list){if(!map.has(j.id))map.set(j.id,[]);map.get(j.id).push(j);}return [...map.values()];
}
let librarySignature="";
function renderLibrary(){
  if(dragState)return;
  const list=visibleFiles(),p=currentCollection(),groups=grouped(list);
  const summary=new Set(files.map(j=>j.id)).size+" videos · "+files.length+" formats · "+fmt(libraryBytes);
  $("librarySummary").textContent=summary;$("savedSummary").textContent=p?groups.length+" videos · "+list.length+" formats":summary;
  renderCollections();if(view!=="library")return;
  $("heading").textContent=p?.name||"All saved media";
  $("editBar").hidden=!editing;$("editLibrary").hidden=editing;
  $("renamePlaylist").hidden=$("deletePlaylist").hidden=!p||editing;$("sort").hidden=!!p;updateSelection(list);
  const signature=JSON.stringify([currentPlaylist,editing,deleting,list.map(j=>[itemKey(j),j.bytes,title(j.id)]),[...selected].sort()]);
  if(signature===librarySignature&&$("savedlist").children.length)return;
  librarySignature=signature;closeRowMenu();
  const root=$("savedlist");root.replaceChildren();if(!groups.length){empty(root,"No saved media matches your search.");return;}
  for(const g of groups){
    const j=g.find(x=>x.format==="t")||g[0],keys=g.map(itemKey),row=mediaRow(j);
    row.dataset.formats=g.map(x=>x.format).join(",");row.dataset.key=keys[0];row.dataset.keys=JSON.stringify(keys);
    const details=row.querySelector(".media-details");details.replaceChildren();
    const link=row.querySelector(".media-name");link.onclick=e=>{if(!e.isTrusted)return;e.preventDefault();if(editing){toggleGroup(keys);}else startQueue(j.id);};
    const chips=elem("div",undefined,"format-chips");details.append(chips);
    for(const x of g){const k=itemKey(x),chip=button(names[x.format],()=>{if(editing)toggleSelected(k);else playFormat(x);},"format-chip");
      chip.title=names[x.format]+" · "+fmt(x.bytes);chip.dataset.format=x.format;
      if(editing){chip.setAttribute("aria-pressed",String(selected.has(k)));chip.disabled=deleting;}chips.append(chip);}
    if(editing){
      row.classList.add("editing");row.classList.toggle("selected",keys.some(k=>selected.has(k)));
      const check=elem("input");check.type="checkbox";check.className="select-media";check.checked=keys.every(k=>selected.has(k));check.indeterminate=!check.checked&&keys.some(k=>selected.has(k));check.disabled=deleting;
      check.setAttribute("aria-label","Select all formats for "+title(j.id));check.onchange=()=>toggleGroup(keys);row.prepend(check);
      if(p){const handle=button("",()=>{},"drag-handle");setIcon(handle,"drag");handle.setAttribute("aria-label","Drag to reorder; arrow keys move video");handle.onpointerdown=e=>startDrag(e,row,keys[0]);handle.onkeydown=e=>{if(e.key==="ArrowUp"||e.key==="ArrowDown"){e.preventDefault();reorderVideo(j.id,e.key==="ArrowUp"?-1:1);}};row.append(handle);}
    }else{
      const menu=button("",()=>showRowMenu(menu,j,keys),"row-menu");setIcon(menu,"more-horizontal");menu.setAttribute("aria-label","More options for "+title(j.id));menu.setAttribute("aria-expanded","false");row.append(menu);
    }
    root.append(row);
  }
  updatePlayingRows();
}
function toggleGroup(keys){if(deleting)return;const remove=keys.every(k=>selected.has(k));for(const k of keys)remove?selected.delete(k):selected.add(k);renderLibrary();}
async function reorderVideo(id,delta){
  const p=currentCollection();if(!p||deleting)return;const order=[...new Set(p.items.map(k=>k.split("/")[0]))],i=order.indexOf(id),j=i+delta;if(i<0||j<0||j>=order.length)return;
  [order[i],order[j]]=[order[j],order[i]];p.items=order.flatMap(id=>p.items.filter(k=>k.startsWith(id+"/")));await saveCollections();renderLibrary();
}
async function refresh(forceLibrary=false){
  if(inFlight){refreshAgain=true;if(forceLibrary)lastLibrary=0;return;}inFlight=true;
  try{
    const r=await ask("/jobs");if(!r.ok)throw Error(r.t||"Core unavailable");const data=JSON.parse(r.t);
    if(!Array.isArray(data.jobs))throw Error("Unexpected core response");
    const transitioned=last&&(last.active!==data.active||last.queued!==data.queued);
    const needLibrary=forceLibrary||!lastLibrary||transitioned||((view==="catalog"||view==="library")&&Date.now()-lastLibrary>15000);
    if(needLibrary){const l=await ask("/library");if(!l.ok)throw Error(l.t||"Library unavailable");const d=JSON.parse(l.t);files=d.files.filter(x=>safeId(x.id)&&Object.hasOwn(names,x.format));libraryBytes=d.uniqueBytes;lastLibrary=Date.now();}
    last=data;await readMetadata();$("health").textContent="Online";$("dot").dataset.online="true";
    renderJobs(data);if(!deleting&&(needLibrary||view==="catalog"))renderLibrary();
  }catch(e){$("health").textContent="Unavailable";$("dot").dataset.online="false";msg(String(e)+" — Reload extension if the worker has changed.");}
  finally{inFlight=false;if(refreshAgain){refreshAgain=false;queueMicrotask(()=>refresh());}}
}
function navigate(next,keepPlaylist=false){
  if(!["catalog","jobs","library","settings"].includes(next))return;
  if(deleting||dragState)return;
  closeRowMenu();librarySignature="";
  if(!keepPlaylist)currentPlaylist=null;editing=false;selected.clear();
  view=next;openMenu="";$("newPlaylist").hidden=view!=="catalog";$("heading").textContent={catalog:"LocalYoutube",jobs:"Downloads",library:"Saved media",settings:"Settings"}[view];$("back").hidden=view==="catalog";
  for(const section of document.querySelectorAll("main>section"))section.hidden=section.id!==view;
  if(view==="library")renderLibrary();refresh(view==="library");
}
for(const tab of document.querySelectorAll("[data-view]"))tab.onclick=()=>navigate(tab.dataset.view);
$("back").onclick=()=>navigate("catalog");$("settingsButton").onclick=()=>navigate(view==="settings"?"catalog":"settings");
$("refresh").onclick=()=>refresh();$("refreshLibrary").onclick=()=>refresh(true);
$("newPlaylist").onclick=()=>askPlaylist("new");
$("editLibrary").onclick=()=>edit(true);$("doneEdit").onclick=()=>edit(false);
$("selectAll").onclick=()=>{const list=visibleFiles();if(selected.size===list.length)selected.clear();else for(const j of list)selected.add(itemKey(j));renderLibrary();};
$("moveSelected").onclick=()=>askPlaylist("move",[...selected]);
$("removeSelected").onclick=async()=>{const p=currentCollection();if(!p||!selected.size)return;if(!confirm("Remove "+selected.size+" items from this playlist? Local files stay saved."))return;p.items=p.items.filter(k=>!selected.has(k));selected.clear();await saveCollections();renderLibrary();};
$("deleteSelected").onclick=()=>deleteFiles([...selected]);
$("renamePlaylist").onclick=()=>askPlaylist("rename");
$("deletePlaylist").onclick=async()=>{const p=currentCollection();if(!p||!confirm("Delete playlist "+p.name+"? Local files stay saved."))return;collections=collections.filter(c=>c.id!==p.id);await saveCollections();navigate("catalog");};
$("cancelDialog").onclick=()=>$("playlistDialog").close();
$("playlistForm").onsubmit=async e=>{
  e.preventDefault();const mode=dialogMode,name=$("playlistName").value.trim();
  if(mode==="move"){
    const destination=$("destination").value;
    if(destination==="new"){dialogMode="move-new";$("dialogTitle").textContent="New destination playlist";$("playlistNameLabel").hidden=$("playlistName").hidden=false;$("playlistName").required=true;$("destinationLabel").hidden=$("destination").hidden=true;$("confirmDialog").textContent="Create and move";$("playlistName").focus();return;}
    const p=collections.find(c=>c.id===destination);if(!p)return;
    p.items=[...new Set([...p.items,...pendingMove])];const old=currentCollection();if(old&&old!==p)old.items=old.items.filter(k=>!pendingMove.includes(k));
  }else{
    if(!name||name.length>30)return;
    if(mode==="rename"){const p=currentCollection();if(p)p.name=name;}
    else{const p={id:"pl-"+crypto.randomUUID(),name,items:mode==="move-new"?[...pendingMove]:[]};collections.push(p);if(mode==="move-new"){const old=currentCollection();if(old)old.items=old.items.filter(k=>!pendingMove.includes(k));}}
  }
  $("playlistDialog").close();pendingMove=[];selected.clear();await saveCollections();renderLibrary();
};
$("cancelDelete").onclick=()=>$("deleteDialog").close();
$("deleteForm").onsubmit=e=>{e.preventDefault();$("deleteDialog").close();const keys=pendingDelete;pendingDelete=[];void runDelete(keys);};
chrome.storage.local.get("localPlaylists").then(d=>{collections=cleanCollections(d.localPlaylists);renderLibrary();}).catch(()=>{});
for(const id of ["pauseAll","stopAll"])$(id).onclick=async()=>{
  const r=await ask("/all/"+(id==="pauseAll"?"pause":"stop"),"POST");if(!r.ok||r.t.startsWith("error"))msg(r.t||"Core unavailable");else msg("");lastKey="";refresh();
};
for(const id of ["search","filter","sort"])$(id).addEventListener(id==="search"?"input":"change",renderLibrary);
$("mode").onchange=()=>chrome.storage.local.set({playbackMode:$("mode").value});
$("limit").onchange=async()=>{const r=await ask("/limit/"+$("limit").value,"POST");if(!r.ok||r.t!=="ok")msg(r.t||"Core unavailable");lastKey="";refresh();};
$("diagnostic").onclick=async()=>{const d={extension:chrome.runtime.getManifest().version,core:$("health").textContent,active:last?.active??null,queued:last?.queued??null,limit:last?.limit??null,playback:$("mode").value};try{await navigator.clipboard.writeText(JSON.stringify(d,null,2));msg("Diagnostics copied.");}catch{msg(JSON.stringify(d,null,2));}};
chrome.storage.local.get("playbackMode").then(d=>{if([...$("mode").options].some(x=>x.value===d.playbackMode))$("mode").value=d.playbackMode;}).catch(()=>{});
chrome.storage.onChanged.addListener((changes,area)=>{if(area!=="local")return;if(changes.localPlaylists&&!deleting){collections=cleanCollections(changes.localPlaylists.newValue);if(currentPlaylist&&!currentCollection())navigate("catalog");else renderLibrary();}if(changes.playbackMode&&[...$("mode").options].some(x=>x.value===changes.playbackMode.newValue))$("mode").value=changes.playbackMode.newValue;if(Object.keys(changes).some(k=>k.startsWith("media:"))){lastKey="";refresh(true);}});
for(const [id,name] of [["back","arrow-left"],["settingsButton","settings"],["newPlaylist","add-circle-filled"]])setIcon($(id),name);
for(const [selector,name] of [["[data-view=library] .folder-thumb","history"],["[data-view=jobs] .folder-thumb","download"]])setIcon(document.querySelector(selector),name);
for(const e of document.querySelectorAll(".chevron"))setIcon(e,"carat-right");
refresh(true);let lastPoll=0;
const timer=setInterval(()=>{if(!document.hidden&&(last?.active||last?.queued||Date.now()-lastPoll>3000)){lastPoll=Date.now();refresh();}},1000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh(true);});
window.addEventListener("pagehide",()=>{clearInterval(timer);for(const pending of thumbs.values())pending.then(url=>{if(url)URL.revokeObjectURL(url);});},{once:true});


// Native YouTube playback controls: no second player, no media copies.

const clock=n=>Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0");
const targetParam=new URLSearchParams(location.search).get("targetTab");
const pinnedTab=targetParam!==null&&/^\d+$/.test(targetParam)&&Number.isSafeInteger(Number(targetParam))?Number(targetParam):null;
async function managerTarget(){
  if(targetParam!==null){
    if(pinnedTab===null)return null;
    try{
      const tab=await chrome.tabs.get(pinnedTab);
      const r=await chrome.tabs.sendMessage(pinnedTab,{kind:"lyt-surface"});
      return r?.surface==="pwa"||r?.surface==="browser"?tab:null;
    }catch{return null;}
  }
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});return tab||null;
}
async function playerMessage(action,extra={}){
  try{
    const tab=await managerTarget();
    if(!Number.isInteger(tab?.id))return null;
    if(action!=="state"&&(!now||now.tabId!==tab.id))return null;
    const r=await chrome.tabs.sendMessage(tab.id,{kind:"lyt-player",action,id:now?.id,...extra});
    return r?.ok?{...r,tabId:tab.id}:null;
  }catch{return null;}
}
async function openTrack(id,tabId,format){
  if(!safeId(id)||!Number.isInteger(tabId))return false;
  try{if(format&&(format==="auto"||Object.hasOwn(names,format)))await chrome.storage.local.set({playbackMode:format});await chrome.tabs.update(tabId,{url:"https://www.youtube.com/watch?v="+id});return true;}catch(e){msg("Could not open media: "+e.message);return false;}
}
async function startQueue(id,format){
  if(changingTrack)return;
  try{
    const tab=await managerTarget();
    if(!Number.isInteger(tab?.id))return;
    const ids=grouped(visibleFiles()).map(g=>g[0].id);if(!ids.includes(id))return;
    queue={ids,tabId:tab.id,id,history:[id],visited:new Set([id]),pendingUntil:Date.now()+15000};
    changingTrack=true;
    if(now?.id===id&&now.tabId===tab.id){if(format)await chrome.storage.local.set({playbackMode:format});else if(!now.format)await chrome.storage.local.set({playbackMode:"auto"});}
    else if(!await openTrack(id,tab.id,format||"auto"))queue=null;
  }catch(e){msg("Could not start queue: "+e.message);queue=null;}
  finally{changingTrack=false;}
}
async function playFormat(j){await startQueue(j.id,j.format);}
function activeQueue(){return !!queue&&!!now&&queue.tabId===now.tabId&&queue.id===now.id;}
async function stepTrack(delta,automatic=false){
  if(changingTrack||!now)return;
  if(!activeQueue()){if(!automatic)await playerAction(delta>0?"next":"previous");return;}
  const available=queue.ids.filter(id=>files.some(j=>j.id===id));
  const next=LocalQueue.next(queue,available,delta,shuffle,queueRepeat);
  if(!next)return;
  if(next===now.id){
    if(automatic&&queueRepeat){await playerMessage("seek",{time:0});if(now.paused)await playerMessage("toggle");}
    return;
  }
  changingTrack=true;const old=queue.id;queue.id=next;queue.pendingUntil=Date.now()+15000;
  if(await openTrack(next,now.tabId)){LocalQueue.record(queue,next,delta,shuffle);}
  else queue.id=old;
  changingTrack=false;
}
async function updatePlayer(){
  if(document.hidden||playerBusy)return;
  playerBusy=true;
  try{
    const r=await playerMessage("state");now=r;$("miniPlayer").hidden=!r;
    updatePlayingRows();if(!r)return;
    if(queue&&queue.tabId===r.tabId&&queue.id===r.id)queue.pendingUntil=0;
    else if(queue&&Date.now()>queue.pendingUntil)queue=null;
    $("nowTitle").textContent=r.title;$("nowState").textContent=r.status;
    setIcon($("togglePlayback"),r.paused?"play-filled":"pause-filled");$("togglePlayback").setAttribute("aria-label",r.paused?"Play":"Pause");
    setIcon($("toggleMute"),r.muted?"volume-off":"volume-on");$("toggleMute").setAttribute("aria-label",r.muted?"Unmute":"Mute");
    if(!volumeEditing)$("volume").value=String(r.volume??1);
    $("shuffle").setAttribute("aria-pressed",String(shuffle));
    $("repeat").setAttribute("aria-pressed",String(activeQueue()?queueRepeat:r.loop));
    $("shuffle").disabled=!activeQueue();
    if(r.ended&&queue?.id===r.id&&queue.tabId===r.tabId&&!r.loop)void stepTrack(1,true);
    $("currentTime").textContent=clock(r.time);$("duration").textContent=clock(r.duration);
    $("seek").disabled=!(r.duration>0);
    if(!seeking){$("seek").max=String(r.duration||1);$("seek").value=String(r.time);}
  }finally{playerBusy=false;}
}
async function playerAction(action,extra={}){const r=await playerMessage(action,extra);if(!r)msg("Current YouTube player is unavailable.");await updatePlayer();}
$("togglePlayback").onclick=e=>{if(e.isTrusted)playerAction("toggle");};
$("toggleMute").onclick=e=>{if(e.isTrusted)playerAction("mute");};
$("seek").addEventListener("input",()=>{seeking=true;$("currentTime").textContent=clock(Number($("seek").value));});
$("seek").addEventListener("change",e=>{const time=Number($("seek").value);seeking=false;if(e.isTrusted)playerAction("seek",{time});});
$("seek").addEventListener("pointercancel",()=>{seeking=false;});
$("previous").onclick=e=>{if(e.isTrusted)stepTrack(-1);};
$("next").onclick=e=>{if(e.isTrusted)stepTrack(1);};
$("shuffle").onclick=e=>{if(e.isTrusted){shuffle=!shuffle;$("shuffle").setAttribute("aria-pressed",String(shuffle));}};
$("repeat").onclick=e=>{if(e.isTrusted){if(activeQueue()){queueRepeat=!queueRepeat;$("repeat").setAttribute("aria-pressed",String(queueRepeat));}else playerAction("repeat");}};
$("volume").oninput=()=>{volumeEditing=true;};
$("volume").onchange=e=>{volumeEditing=false;if(e.isTrusted)playerAction("volume",{value:Number($("volume").value)});};
$("volume").onpointercancel=()=>{volumeEditing=false;};
updatePlayer();const playerTimer=setInterval(updatePlayer,1000);
window.addEventListener("pagehide",()=>clearInterval(playerTimer),{once:true});
