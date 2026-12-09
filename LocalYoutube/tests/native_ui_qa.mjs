import assert from "node:assert/strict";
const base="http://127.0.0.1:49261";
const t=(await(await fetch(base+"/json/list")).json()).find(x=>x.type==="page"&&x.url.endsWith("/manager.html"));
const w=new WebSocket(t.webSocketDebuggerUrl);await new Promise((r,j)=>{w.onopen=r;w.onerror=j});let i=0;
const call=(method,params={})=>new Promise((r,j)=>{const id=++i;const f=e=>{const d=JSON.parse(e.data);if(d.id===id){w.removeEventListener("message",f);d.error?j(Error(JSON.stringify(d.error))):r(d.result)}};w.addEventListener("message",f);w.send(JSON.stringify({id,method,params}))});
const ev=async expression=>{const r=await call("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(expression){for(let i=0;i<40;i++){if(await ev(expression))return;await sleep(100)}throw Error("wait "+expression)}
async function pos(sel){const p=await ev("(()=>{const e=document.querySelector("+JSON.stringify(sel)+");if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");if(!p)throw Error("missing "+sel);return p;}
async function click(sel){let p=await pos(sel);await call("Input.dispatchMouseEvent",{type:"mouseMoved",...p});await sleep(120);p=await pos(sel);for(const type of ["mousePressed","mouseReleased"])await call("Input.dispatchMouseEvent",{type,...p,button:"left",clickCount:1});await sleep(100);}
try {
 await wait("document.querySelector('#health').textContent==='Online'");
 await call("Emulation.setDeviceMetricsOverride",{width:320,height:800,deviceScaleFactor:1,mobile:false});
 await click("[data-view=library]");await wait("document.querySelectorAll('#savedlist .media-row').length>=3");
 const tokens=await ev("({page:getComputedStyle(document.documentElement).getPropertyValue('--page').trim(),menu:getComputedStyle(document.documentElement).getPropertyValue('--leo-duration-m').trim(),icon:getComputedStyle(document.querySelector('.thumb .leo-icon')).maskImage,rows:document.querySelectorAll('#savedlist .media-row').length})");
 assert.equal(tokens.menu,"200ms");assert.match(tokens.icon,/brave-leo/);console.log("PASS pinned token and icon",tokens);
 await click(".row-menu");await wait("!!document.querySelector('.leo-row-menu:popover-open')");
 const motion=await ev("(()=>{const el=document.querySelector('.leo-row-menu');const s=getComputedStyle(el);return {duration:s.animationDuration,easing:s.animationTimingFunction,radius:s.borderRadius,items:el.querySelectorAll('button').length}})()");
 assert.equal(motion.duration,"0.2s");assert.equal(motion.radius,"12px");console.log("PASS floating menu",motion);
 await call("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowDown",code:"ArrowDown"});assert.equal(await ev("document.activeElement.textContent"),"Move");
 await call("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape"});await wait("!document.querySelector('.leo-row-menu')");
 console.log("PASS keyboard navigation and Escape");
 await ev("(async()=>{const items=[...document.querySelectorAll('#savedlist .media-row')].slice(0,3).map(x=>x.dataset.key);await chrome.storage.local.set({localPlaylists:[{id:'pl-'+crypto.randomUUID(),name:'QA drag',items}]});return items.length})()");
 await click("#back");await wait("!!document.querySelector('#playlistCards button')");await click("#playlistCards button");await wait("document.querySelectorAll('#savedlist .media-row').length===3");await click("#editLibrary");
 const before=await ev("[...document.querySelectorAll('#savedlist .media-row')].map(x=>x.dataset.key)");
 await call("Emulation.setDeviceMetricsOverride",{width:360,height:1100,deviceScaleFactor:1,mobile:false});await sleep(250);await ev("window.scrollTo(0,0)");const a=await pos(".drag-handle"),b=await pos("#savedlist .media-row:nth-child(3)");await call("Input.dispatchMouseEvent",{type:"mouseMoved",...a});await sleep(100);
 await call("Input.dispatchMouseEvent",{type:"mousePressed",...a,button:"left",buttons:1,clickCount:1});
 for(let i=1;i<=6;i++){await call("Input.dispatchMouseEvent",{type:"mouseMoved",x:a.x,y:a.y+(b.y+30-a.y)*i/6,buttons:1});await sleep(40);}
 await call("Input.dispatchMouseEvent",{type:"mouseReleased",x:a.x,y:b.y+30,button:"left",buttons:0,clickCount:1});await sleep(500);
 const after=await ev("[...document.querySelectorAll('#savedlist .media-row')].map(x=>x.dataset.key)");
 assert.equal(after[2],before[0]);assert.equal(after[0],before[1]);console.log("PASS drag reorder persisted");
 const stored=await ev("(async()=>{const d=await chrome.storage.local.get('localPlaylists');return d.localPlaylists[0].items})()");assert.deepEqual(stored,after);
 await click("#doneEdit");await call("Emulation.setDeviceMetricsOverride",{width:280,height:800,deviceScaleFactor:1,mobile:false});
 const width=await ev("({viewport:innerWidth,scroll:document.documentElement.scrollWidth})");assert.ok(width.scroll<=width.viewport);console.log("PASS narrow layout",width);
 await call("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"},{name:"prefers-color-scheme",value:"dark"}]});
 await click(".row-menu");await wait("!!document.querySelector('.leo-row-menu:popover-open')");const reduced=await ev("({duration:getComputedStyle(document.querySelector('.leo-row-menu')).animationDuration,name:getComputedStyle(document.querySelector('.leo-row-menu')).animationName,page:getComputedStyle(document.documentElement).getPropertyValue('--page').trim()})");assert.equal(reduced.duration,"0.1s");assert.equal(reduced.name,"leo-fade");assert.equal(reduced.page,"#141415");console.log("PASS dark and reduced motion",reduced);
} catch(e){console.log("FAIL",String(e),await ev("document.body.innerText.slice(0,500)"));process.exitCode=1;}finally{w.close();}
