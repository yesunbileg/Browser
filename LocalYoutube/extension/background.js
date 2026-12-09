importScripts("panel-routing.js");
function configurePanel(){
  if(chrome.sidePanel?.setPanelBehavior)chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:false}).catch(console.warn);
}
chrome.runtime.onInstalled.addListener(configurePanel);
chrome.runtime.onStartup.addListener(configurePanel);
configurePanel();
const verifiedTabs=new Map();
async function preflight(tab,surface){
  if(!Number.isInteger(tab?.id)||!Number.isInteger(tab?.windowId))return;
  verifiedTabs.delete(tab.id);
  if(surface!=="browser")return;
  try{const win=await chrome.windows.get(tab.windowId);
    if(win.type==="normal")verifiedTabs.set(tab.id,{windowId:tab.windowId,type:win.type});
  }catch{}
}
function verifiedType(tab){const entry=verifiedTabs.get(tab?.id);return entry&&entry.windowId===tab?.windowId?entry.type:null;}
chrome.tabs.onRemoved.addListener(id=>verifiedTabs.delete(id));
chrome.tabs.onUpdated.addListener((id,change)=>{if(change.status==="loading")verifiedTabs.delete(id);});
chrome.windows.onRemoved.addListener(id=>{for(const [tab,v] of verifiedTabs)if(v.windowId===id)verifiedTabs.delete(tab);});
const OK = /^\/(health|fmt|jobs|library|manager|remove\/[\w-]{11}\/[atvh]|all\/(?:pause|stop)|limit\/[123]|ctl\/[\w-]{11}\/[atvh]\/(?:pause|stop|cancel)|(?:has|seen)\/[\w-]{11}|(?:st|dl)\/[\w-]{11}\/[atvh])$/;
chrome.runtime.onMessage.addListener((m,s,send) => {
  if(s.id!==chrome.runtime.id || !m || !OK.test(m.u) || m.m !== (/^(\/dl\/|\/ctl\/|\/limit\/|\/all\/|\/remove\/)/.test(m.u)?"POST":"GET")) { send({ok:false,t:""}); return; }
  if(m.u.startsWith("/remove/") && !isManagerPage(s.url)) {send({ok:false,t:"Delete is available only in the library sidebar."});return;}
  if(m.u==="/manager"){
    routePanel(chrome,s.tab,m.surface==="browser"?"browser":"unknown",verifiedType(s.tab)).then(send).catch(e=>send({ok:false,t:e.message}));return true;
  }
  const ready=m.u==="/fmt"?preflight(s.tab,m.surface):Promise.resolve();
  ready.then(()=>fetch("http://127.0.0.1:47862"+m.u,{method:"POST",headers:{"X-LocalYoutube":"1"},signal:AbortSignal.timeout(8000)}))
    .then(async r=>send({ok:r.ok,t:await r.text()})).catch(()=>send({ok:false,t:""}));
  return true;
});

function isManagerPage(url){
  try{const a=new URL(url),b=new URL(chrome.runtime.getURL("manager.html"));return a.protocol===b.protocol&&a.host===b.host&&a.pathname===b.pathname;}catch{return false;}
}
// Toolbar action follows the same conservative routing.
chrome.action.onClicked.addListener(tab=>{
  // No async work before open(). Unknown/cold-start tabs use the safe manager.
  routePanel(chrome,tab,verifiedType(tab)==="normal"?"browser":"unknown",verifiedType(tab)).catch(console.warn);
});
