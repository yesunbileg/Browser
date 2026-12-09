import assert from "node:assert/strict";
const base="http://127.0.0.1:49261",list=async()=>await(await fetch(base+"/json/list")).json();
async function connect(url){const w=new WebSocket(url);await new Promise((r,j)=>{w.onopen=r;w.onerror=j});let i=0;const call=(method,params={})=>new Promise((r,j)=>{const id=++i;const f=e=>{const d=JSON.parse(e.data);if(d.id===id){w.removeEventListener("message",f);d.error?j(Error(JSON.stringify(d.error))):r(d.result)}};w.addEventListener("message",f);w.send(JSON.stringify({id,method,params}))});return{w,call,ev:async expression=>{const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}}}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(b,e){for(let i=0;i<60;i++){if(await b.ev(e))return;await sleep(200)}throw Error("wait: "+e)}
async function click(b,sel,button="left"){const pos=await b.ev("(()=>{const e=document.querySelector("+JSON.stringify(sel)+");if(!e||e.disabled||!e.getClientRects().length)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");if(!pos)throw Error("missing "+sel);await b.call("Input.dispatchMouseEvent",{type:"mouseMoved",...pos});for(const type of ["mousePressed","mouseReleased"])await b.call("Input.dispatchMouseEvent",{type,...pos,button,clickCount:1});await sleep(250)}
const ver=await(await fetch(base+"/json/version")).json(),browser=await connect(ver.webSocketDebuggerUrl),p=await connect((await list()).find(t=>t.type==="page"&&t.url.includes("B_SWAJCOctk")).webSocketDebuggerUrl);
let q;
try{
await browser.call("Browser.setPermission",{permission:{name:"loopback-network"},setting:"granted",origin:"https://www.youtube.com"});
// The disposable profile may have attempted playback before permission was granted.
// Navigate afresh after the test-only permission, not in the user's real browser.
await p.call("Page.reload");
await wait(p,"document.readyState==='complete'&&!!document.querySelector('#movie_player video.html5-main-video')");

await wait(p,"!!document.querySelector('#lyt-btn .lyt-arrow')&&document.querySelector('#lyt-btn')?.dataset.state!=='unavailable'");
const layout=async()=>await p.ev("(()=>{const w=document.querySelector('#lyt-btn'),r=w.getBoundingClientRect(),m=document.querySelector('ytd-watch-metadata').getBoundingClientRect();return{width:r.width,metadata:m.width,left:r.left,right:r.right,viewport:innerWidth,compact:w.classList.contains('lyt-compact'),parent:w.parentElement.id}})()");
for(const width of [1440,1100,850]){await p.call("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});await sleep(500);const a=await layout();assert.ok(a.width>0&&a.width<240&&a.right<=a.viewport+1);console.log("PASS compact",a)}
await click(p,"#lyt-btn .lyt-arrow");await wait(p,"!!document.querySelector('#lyt-pop.on')");
assert.equal(await p.ev("document.querySelector('#lyt-play-pane').hidden"),true);
await click(p,"#lyt-pop [data-tab=playback]");await wait(p,"!document.querySelector('#lyt-play-pane').hidden");
const available=await p.ev("[...document.querySelectorAll('[data-lyt-play]:not([hidden])')].map(x=>x.dataset.lytPlay)");
assert.ok(available.includes("a")&&available.includes("v")&&!available.includes("h"));console.log("PASS tabs and saved-only playback",available);
await click(p,"[data-lyt-play=a]");await wait(p,"document.querySelector('#movie_player video')?.currentSrc.includes('/B_SWAJCOctk/a')");
console.log("PASS local audio",await p.ev("({ready:document.querySelector('#movie_player video').readyState,local:document.querySelector('#lyt-btn').dataset.local})"));
await click(p,"#lyt-btn .lyt-main","right");await wait(p,"!!document.querySelector('#lyt-pop.on')");await click(p,"#lyt-pop [aria-label='Open LocalYoutube library']");
for(let i=0;i<30;i++){const t=(await list()).find(t=>t.type==="page"&&t.url.endsWith("/manager.html"));if(t){q=await connect(t.webSocketDebuggerUrl);break;}await sleep(200)}if(!q)throw Error("side panel missing");
await wait(q,"document.querySelector('#health').textContent==='Online'");
await click(q,"[data-view=library]");await wait(q,"document.querySelectorAll('#savedlist .media-row').length>0");
const grouped=await q.ev("({rows:document.querySelectorAll('#savedlist .media-row').length,ids:new Set([...document.querySelectorAll('#savedlist .media-row')].map(x=>x.dataset.video)).size,formats:document.querySelectorAll('#savedlist .format-chip').length})");assert.equal(grouped.rows,grouped.ids);assert.ok(grouped.formats>=grouped.rows);console.log("PASS grouped library",grouped);
await click(q,"#editLibrary");await click(q,"#selectAll");assert.equal(await q.ev("document.querySelector('#selectedCount').textContent"),grouped.formats+" selected");await click(q,"#doneEdit");console.log("PASS grouped bulk selection");
await wait(q,"!document.querySelector('#miniPlayer').hidden");const before=await p.ev("document.querySelector('#movie_player video').paused");await click(q,"#togglePlayback");await sleep(500);assert.notEqual(await p.ev("document.querySelector('#movie_player video').paused"),before);await click(q,"#togglePlayback");console.log("PASS native sidebar playback control");
}finally{q?.w.close();p.w.close();browser.w.close()}
