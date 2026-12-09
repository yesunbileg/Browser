(() => {
  'use strict';
  if(window.top!==window.self||document.getElementById('yesko-auto-continue'))return;
  let phase='idle',active=false,known=true,nextAt=0,reason='';
  let busy=false,polling=false,epoch=0;
  const host=document.createElement('div');
  host.id='yesko-auto-continue';
  host.style.cssText='position:fixed;right:18px;bottom:112px;z-index:2147483647';
  const root=host.attachShadow({mode:'open'});
  // ORIGINAL_USERJS_HTML
  document.body.append(host);
  const $=id=>root.getElementById(id);
  const phases=new Set(['capturing','waiting-final','preparing','submitting','verifying']);
  function paint(){
    const doc=document.documentElement;
    host.toggleAttribute('dark',doc.classList.contains('dark')||
      doc.getAttribute('data-theme')==='dark'||
      (!doc.classList.contains('light')&&matchMedia('(prefers-color-scheme: dark)').matches));
    host.toggleAttribute('capturing',phase==='capturing');
    host.toggleAttribute('active',active);
    host.toggleAttribute('review',phase==='review');
    const clock=active&&phase==='waiting-final'&&nextAt>0
      ?Math.max(0,Math.ceil((nextAt-Date.now())/1000))+'s':'5s';
    $('clock').textContent=clock;
    $('small').textContent=active?(phase==='capturing'?'5s':clock):'↻';
    $('toggle').textContent=busy?'…':active?(known?'ON':'ON?'):'OFF';
    $('toggle').setAttribute('aria-pressed',String(active));
    $('trigger').title=$('clock').title=$('toggle').title=reason||
      (phase==='capturing'?'Auto capturing request':'Auto Continue (5s)');
  }
  function apply(reply){
    if(!reply?.ok){
      known=false;
      reason='Background unavailable: '+String(reply?.error||'unknown');
      paint();return;
    }
    known=true;
    phase=reply.phase||'idle';
    active=phases.has(phase);
    nextAt=Number(reply.nextAt||0);
    reason=reply.reason||'';
    paint();
  }
  function send(op){
    return new Promise(resolve=>{
      chrome.runtime.sendMessage({channel:'lc5s',op},result=>{
        const err=chrome.runtime.lastError;
        resolve(err?{ok:false,error:err.message}:result||{ok:false,error:'No response'});
      });
    });
  }
  async function refresh(){
    if(busy||polling)return;
    const id=epoch;
    polling=true;
    try{
      const r=await send('status');
      if(id===epoch&&!busy)apply(r);
    }finally{polling=false}
  }
  $('toggle').onclick=async()=>{
    if(busy)return;
    epoch++;busy=true;paint();
    try{apply(await send(active?'stop':'start'))}
    finally{busy=false;paint()}
  };
  function fit(){
    const r=host.getBoundingClientRect();
    host.style.left=Math.max(6,Math.min(innerWidth-r.width-6,r.left))+'px';
    host.style.top=Math.max(6,Math.min(innerHeight-r.height-6,r.top))+'px';
    host.style.right=host.style.bottom='auto';
    host.toggleAttribute('below',r.top<140);
    host.toggleAttribute('left',r.right<230);
  }
  function menu(open){
    $('menu').hidden=!open;
    $('trigger').setAttribute('aria-expanded',String(open));
    if(open)fit();
  }
  let drag=null,suppress=false;
  $('trigger').onpointerdown=e=>{
    if(e.button!==0)return;
    const r=host.getBoundingClientRect();
    drag={x:e.clientX,y:e.clientY,l:r.left,t:r.top,m:false};
    suppress=false;
    $('trigger').setPointerCapture(e.pointerId);
  };
  $('trigger').onpointermove=e=>{
    if(!drag)return;
    const x=e.clientX-drag.x,y=e.clientY-drag.y;
    if(!drag.m&&Math.hypot(x,y)<5)return;
    drag.m=true;
    host.style.left=drag.l+x+'px';
    host.style.top=drag.t+y+'px';
    host.style.right=host.style.bottom='auto';
    fit();
  };
  $('trigger').onpointerup=$('trigger').onpointercancel=()=>{
    if(drag){suppress=drag.m;drag=null}
  };
  $('trigger').onclick=()=>{
    if(suppress){suppress=false;return}
    menu($('menu').hidden);
  };
  document.addEventListener('pointerdown',e=>{
    if(!e.composedPath().includes(host))menu(false);
  },true);
  root.addEventListener('keydown',e=>{if(e.key==='Escape')menu(false)});
  window.addEventListener('resize',fit);
  chrome.runtime.onMessage.addListener((m,sender,reply)=>{
    if(m?.op!=='toggleMenu')return false;
    menu($('menu').hidden);
    reply({ok:true});return false;
  });
  setInterval(paint,1000); // UI clock only; offscreen worker owns execution.
  setInterval(refresh,1500);
  void refresh();
  paint();
})();
