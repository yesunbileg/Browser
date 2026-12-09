(() => {
  'use strict';
  if(window.top!==window.self||document.getElementById('yesko-auto-continue'))return;
  let phase='idle',active=false,known=true,nextAt=0,reason='',transportMode='browser';
  let busy=false,polling=false,epoch=0,currentRunId='';
  let dotSending=false;
  const routePath=()=>String(location.pathname||'');
  const dotSurface=()=>/^\/dots(?:\/|$)/.test(routePath());
  let statePath=routePath();
  let panelRows=[],panelCurrent=null,panelBusy=false,panelRequest=0,panelTimer=null;
  let bootstrapInProgress=false,waitRun='',waitKind='',waitSince=0,idleAt=0,lastLimitScan=0,dotWakeTimer=null;
  const host=document.createElement('div');
  host.id='yesko-auto-continue';
  if(host.dataset)host.dataset.version=(typeof chrome!=='undefined'&&chrome.runtime?.getManifest?.().version)||'unknown';
  host.style.cssText='position:fixed;right:18px;bottom:112px;z-index:2147483647';
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=`<style>
    :host{font:13px system-ui,sans-serif;--bg:#fff;--fg:#202020;--line:#ddd;--accent:#16734e;--muted:#666;color:var(--fg)}
    :host([dark]){--bg:#212121;--fg:#eee;--line:#414141;--accent:#29976e;--muted:#aaa}
    *{box-sizing:border-box}button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}
    #trigger{height:38px;min-width:64px;padding:0 12px;display:flex;gap:7px;align-items:center;justify-content:center;border:1px solid var(--line);border-radius:21px;background:var(--bg);cursor:grab;touch-action:none;font-variant-numeric:tabular-nums}
    .dot{width:7px;height:7px;background:var(--muted);border-radius:50%}:host([active]) .dot{background:var(--accent)}
    #menu{display:flex;flex-direction:column;position:absolute;bottom:46px;right:0;width:min(420px,calc(100vw - 16px));padding:10px;max-height:min(480px,70vh);overflow:hidden;border:1px solid var(--line);border-radius:16px;background:var(--bg);box-shadow:0 8px 30px #0003}#menu[hidden]{display:none!important}:host([below]) #menu{top:46px;bottom:auto}:host([left]) #menu{left:0;right:auto}
    .row{display:flex;align-items:center;justify-content:space-between;gap:12px}#clock{font-size:24px;font-weight:550;font-variant-numeric:tabular-nums}#toggle{padding:7px 12px;min-width:56px;border:1px solid var(--line);border-radius:20px;font-weight:650}#toggle[aria-pressed="true"]{background:var(--accent);color:white;border-color:transparent}
    #panelhead{order:1;flex:0 0 auto;display:flex;align-items:center;justify-content:space-between;padding:3px 5px 9px;font-weight:600}
    #panelcount{color:var(--muted);font-size:11px;font-weight:400}
    #otherchats{order:2;display:flex;flex-direction:column;gap:6px;overflow:auto;min-height:0}
    #otherchats:not(:empty){margin-bottom:6px}
    .chatrow{display:grid;grid-template-columns:minmax(0,1fr) 35px 66px 25px;gap:7px;align-items:center;min-height:45px;border:1px solid var(--line);border-radius:12px;padding:5px 7px 5px 10px}
    .chatname{text-overflow:ellipsis;white-space:nowrap;overflow:hidden;min-width:0;text-align:left;font-weight:520}
    .chattime,#clock{font-size:14px;text-align:center;font-variant-numeric:tabular-nums}
    .chatswitch,#toggle{height:31px;padding:0 4px;min-width:0;border-radius:18px;border:1px solid var(--line);font-size:11px;font-weight:650}
    .chatswitch[data-phase="on"]{background:var(--accent);color:white;border-color:transparent}
    .chatswitch[data-phase="paused"]{color:#c69744}.chatswitch[data-phase="review"]{color:#e88383}
    .chatremove{font-size:19px;line-height:30px;color:var(--muted);border-radius:8px}.chatremove:hover{color:var(--fg);background:#8882}
    #currentrow{order:4;flex:0 0 auto;margin-bottom:0}#currentrow[data-unlisted]{border-style:dashed}
    #panelnotice{order:3;flex:0 0 auto;color:var(--muted);font-size:11px;overflow-wrap:anywhere;margin:0 5px 6px}
    :host([below]) #currentrow{order:2;margin-bottom:6px}
    :host([below]) #otherchats{order:3;margin-bottom:0}
    :host([below]) #panelnotice{order:4;margin:5px 5px 0}
    #panelnotice:empty,[hidden]{display:none!important}button:disabled{opacity:.6;cursor:wait}

    :host([capturing]) #clock,:host([capturing]) #small{color:#ed4545}:host([review]) .dot{background:#ed4545}
    </style><button id="trigger" aria-expanded="false" aria-label="Leader Auto Continue menu — drag to move"><span class="dot"></span><span id="small">↻</span></button><div id="menu" hidden><div id="panelhead"><span>Auto Continue</span><span id="panelcount"></span></div><div class="chatrow" id="currentrow" data-unlisted><span class="chatname" id="currentname">Current chat</span><span id="clock">5s</span><button id="toggle" aria-pressed="false">OFF</button><button type="button" class="chatremove" id="currentremove" hidden aria-label="Remove current chat">×</button></div><div id="otherchats"></div><div id="panelnotice" role="status"></div></div>`;
  document.body.append(host);
  const $=id=>root.getElementById(id);
  const phases=new Set(['capturing','bootstrap-sending','waiting-final','preparing','submitting','verifying']);
  // Bootstrap only: the FIRST continue uses ChatGPT's visible thread composer.
  // The browser's outgoing request is captured by the background worker.
  const FORM='form[data-chatgpt-composer][data-composer-placement="thread"]';
  const EDITOR='[role="textbox"][aria-label="Ask ChatGPT"][contenteditable="true"]';
  const SEND='button[type="submit"][aria-label="Send"]';
  const IDLE='button[aria-label="Start Voice"]';
  const STOP='button[aria-label="Stop"]';
  const shown=n=>!!n&&n.isConnected&&n.getClientRects().length>0&&
    getComputedStyle(n).visibility!=='hidden';
  const one=(r,q)=>{
    if(!r?.querySelectorAll)return null;
    const a=[...r.querySelectorAll(q)].filter(shown);
    return a.length===1?a[0]:null;
  };
  // Only the exact site-owned terminal notice, never a quoted chat message.
  const LIMIT_TEXT="You've reached the maximum length for this conversation, but you can keep talking by starting a new chat.";
  const excluded='[data-message-author-role],[data-testid^="conversation-turn-"],[data-chatgpt-search-unit-key],[data-user-message-bubble],[contenteditable="true"],article.message-row,.message-body';
  const matchesLimit=n=>String(n||'').trim().replace(/’/g,"'")===LIMIT_TEXT;
  function conversationFull(){
    if(dotSurface())return false;
    const alerts=[...document.querySelectorAll('[role="alert"]')];
    if(alerts.some(n=>matchesLimit(n.textContent)&&shown(n)&&!n.closest?.(excluded)))return true;
    // Skip message subtrees instead of reading the full text of every ancestor.
    if(document.createTreeWalker&&typeof NodeFilter!=="undefined"){
      const base=document.querySelector('main')||document.body;
      const walker=document.createTreeWalker(base,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT,{
        acceptNode(n){if(n.nodeType===1&&n.matches(excluded))return NodeFilter.FILTER_REJECT;
          return n.nodeType===3?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP;}
      });
      for(let n=walker.nextNode();n;n=walker.nextNode()){
        if(matchesLimit(n.nodeValue)&&shown(n.parentElement))return true;
      }
      return false;
    }
    return [...document.querySelectorAll('main div,main p,main span,[role="alert"]')].some(n=>
      matchesLimit(n.textContent)&&shown(n)&&!n.closest?.(excluded));
  }
  async function stopForLimit(runId){
    if(!runId)return;
    apply(await send('conversation_limit',{runId}));
  }
  const enabled=b=>!!b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true';
  function focusEditor(el){
    el.focus();
    if(typeof getSelection==='function'&&typeof document.createRange==='function'){
      const sel=getSelection();
      if(sel&&(!sel.rangeCount||!el.contains?.(sel.anchorNode))){
        const range=document.createRange();
        range.selectNodeContents(el);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
  }
  const emptyEditor=e=>!String(e?.innerText||'').trim()&&e.childElementCount===1&&
    !!e.querySelector('p[data-empty-paragraph="true"]');
  const noAttachments=f=>{
    const a=one(f,'[data-composer-attachments]');
    return !!a&&a.childElementCount===0&&!String(a.textContent||'').trim()&&
      [...f.querySelectorAll('input[type="file"]')].every(n=>!n.files?.length);
  };
  const composer=()=>{
    const f=one(document,FORM);
    return {f,e:f?one(f,EDITOR):null};
  };
  async function waitForSend(form){
    const available=()=>{const b=one(form,SEND);return enabled(b)?b:null};
    const ready=available();
    if(ready)return ready;
    return new Promise(resolve=>{
      let observer=null,timeout,settled=false;
      const finish=b=>{
        if(settled)return;
        settled=true;observer?.disconnect();clearTimeout(timeout);resolve(b);
      };
      observer=new MutationObserver(()=>{const b=available();if(b)finish(b)});
      observer.observe(form,{subtree:true,childList:true,attributes:true,
        attributeFilter:['aria-label','disabled','aria-disabled','type']});
      timeout=setTimeout(()=>finish(null),2500);
      const b=available();if(b)finish(b);
    });
  }
  // Read only the visible Dot DM. Fingerprints avoid copying private message
  // content to extension storage. A Dot DM is NOT a conversation UUID.
  function dotObservation(){
    const path=routePath(),routeOk=/^\/dots\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}~[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(path);
    const rows=[...document.querySelectorAll('article.message-row[data-message-id]')];
    let lastSelf=null,lastSelfIndex=-1,lastDot=null,lastDotIndex=-1;
    for(let i=0;i<rows.length;i++){
      const row=rows[i];
      if(row.classList?.contains('self')){lastSelf=row;lastSelfIndex=i;}
      if(row.hasAttribute('data-dot-message')){lastDot=row;lastDotIndex=i;}
    }
    const editors=[...document.querySelectorAll('[role="textbox"][aria-label="Message"]')]
      .filter(e=>e.isConnected&&e.getAttribute('contenteditable')==='true');
    const buttons=[...document.querySelectorAll('button[aria-label="Send"]')]
      .filter(e=>e.isConnected);
    const editor=editors.length===1?editors[0]:null;
    const sendButton=buttons.length===1?buttons[0]:null;
    const root=editor?.parentElement?.parentElement?.parentElement;
    const attachments=!!root?.querySelector('[data-attachment-id], [data-testid="attachment-preview"], [data-composer-attachments] [data-testid]');
    const typing=[...document.querySelectorAll('.typing-indicator, .typing-bubble')]
      .some(e=>e.getAttribute('data-visible')==='true'||e.getAttribute('data-active')==='true');
    const text=lastDot?.querySelector('.message-body')?.innerText||'';
    let digest=2166136261;
    for(let i=0;i<text.length;i++)digest=Math.imul(digest^text.charCodeAt(i),16777619);
    const signature=text.trim()?text.length.toString(16)+':'+(digest>>>0).toString(16):'';
    return {routeOk,lastSelf:lastSelf?.getAttribute('data-message-id')||null,
      lastDot:lastDot?.getAttribute('data-message-id')||null,
      lastDotText:signature,dotAfterSelf:lastDotIndex>lastSelfIndex&&lastSelfIndex>=0,
      typing,composerReady:!!editor&&!!sendButton,editorEmpty:!!editor&&!editor.innerText.trim(),
      hasAttachments:attachments,completeUI:!!lastDot?.querySelector('.message-body')&&
        !!lastDot.querySelector('button[data-action="reply"]'),
      selfIsContinue:lastSelf?.querySelector('.message-body')?.innerText?.trim()==='continue'};
  }
  async function dotSubmit(runId,startedEpoch,path){
    if(dotSending)return;
    dotSending=true;
    const fail=async()=>{await send('dot_abort',{runId});};
    try{
      const before=dotObservation();
      if(epoch!==startedEpoch||routePath()!==path||!before.routeOk||before.typing||
         !before.composerReady||!before.editorEmpty||before.hasAttachments||!before.dotAfterSelf){
        await fail();return;
      }
      const editors=[...document.querySelectorAll('[role="textbox"][aria-label="Message"]')]
        .filter(e=>e.isConnected&&e.getAttribute('contenteditable')==='true');
      const buttons=[...document.querySelectorAll('button[aria-label="Send"]')]
        .filter(e=>e.isConnected);
      const editor=editors.length===1?editors[0]:null;
      const button=buttons.length===1?buttons[0]:null;
      if(!editor||!button||!editor.isConnected||!button.isConnected){await fail();return;}
      focusEditor(editor);
      if(!document.execCommand('insertText',false,'continue')||editor.innerText.trim()!=='continue'){
        await fail();return;
      }
      // Permit the site-owned composer to enable its own Send control.
      for(let i=0;i<12&&!enabled(button);i++)await new Promise(r=>setTimeout(r,75));
      if(epoch!==startedEpoch||routePath()!==path||!button.isConnected||!editor.isConnected||
         !enabled(button)||editor.innerText.trim()!=='continue'||dotObservation().typing){
        await fail();return;
      }
      button.click(); // exactly one site-owned UI send; host verifies next self ID
    }catch{await fail();}
    finally{dotSending=false;}
  }
  async function bootstrapContinue(runId,startedEpoch){
    if(dotSurface()||statePath!==routePath()||bootstrapInProgress||runId!==currentRunId||!active)return;
    bootstrapInProgress=true;
    try{await attemptBootstrap(runId,startedEpoch)}finally{bootstrapInProgress=false}
  }
  async function attemptBootstrap(runId,startedEpoch){
    const fail=async(reason,uncertain=false)=>{
      if(epoch!==startedEpoch)return;
      apply(await send('bootstrap_failed',{runId,reason,uncertain}));
    };
    if(conversationFull()){await stopForLimit(runId);return}
    const path=String(location.pathname||'');
    const {f,e}=composer();
    if(waitRun!==runId){waitRun=runId;waitKind='';waitSince=0;idleAt=0;}
    const blocked=!f||!e?'composer':one(f,STOP)||!enabled(one(f,IDLE))?'generating':
      !emptyEditor(e)||!noAttachments(f)?'draft':'';
    if(blocked){
      if(waitKind!==blocked){waitKind=blocked;waitSince=Date.now();}
      idleAt=0;
      if((blocked==='composer'&&Date.now()-waitSince>=120000)||
         (blocked==='draft'&&Date.now()-waitSince>=600000)){
        await fail('Timed out waiting for '+blocked+'; no message sent');return;
      }
      reason=blocked==='draft'?'Waiting for the user to clear the draft or attachment':
        blocked==='composer'?'Waiting for the ChatGPT composer':'Waiting for ChatGPT to finish generating';
      paint();return;
    }
    if(waitKind){
      if(!idleAt)idleAt=Date.now()+5000;
      if(Date.now()<idleAt){reason='Composer idle; settling for 5 seconds';paint();return;}
      waitKind='';waitSince=0;idleAt=0;
    }
    try{
      focusEditor(e);
      if(!document.execCommand('insertText',false,'continue')||
        String(e.innerText||'').trim()!=='continue'){
        await fail('ChatGPT editor rejected continue text');return;
      }
      const button=await waitForSend(f);
      if(epoch!==startedEpoch||!active)return;
      const current=composer();
      if(!button||!enabled(button)||!shown(button)||current.f!==f||current.e!==e||
        String(location.pathname||'')!==path||String(e.innerText||'').trim()!=='continue'||
        !noAttachments(f)||one(f,STOP)){
        await fail('Send unavailable or chat changed; inspect draft before restarting');
        return;
      }
      // Persist the first send intent BEFORE clicking the actual ChatGPT Send.
      // A tab crash between clicking and request capture must never auto-replay.
      if(conversationFull()){await stopForLimit(runId);return}
      const intent=await send('bootstrap_submit_intent',{runId});
      if(!intent?.ok||intent.phase!=="bootstrap-sending"){
        await fail('Unable to record initial send intent; no message sent');
        return;
      }
      if(epoch!==startedEpoch||!active||dotSurface()||routePath()!==path||statePath!==path)return;
      const latest=composer();
      if(latest.f!==f||latest.e!==e||!enabled(button)||!shown(button)||!noAttachments(f)||
         one(f,STOP)||String(e.innerText||'').trim()!=='continue'){
        await fail('Composer changed after recorded intent; inspect before restarting',true);return;
      }
      apply(intent);
      button.click(); // one UI click only; webRequest captures the genuine request.
    }catch{
      await fail('UI submission uncertain; inspect chat before restarting',true);
    }
  }
  function paint(){
    if(host.dataset)host.dataset.mode=transportMode;
    const doc=document.documentElement;
    host.toggleAttribute('dark',doc.classList.contains('dark')||
      doc.getAttribute('data-theme')==='dark'||
      (!doc.classList.contains('light')&&matchMedia('(prefers-color-scheme: dark)').matches));
    host.toggleAttribute('capturing',phase==='capturing'||phase==='bootstrap-sending');
    host.toggleAttribute('active',active);
    host.toggleAttribute('review',phase==='review');
    const clock=active&&phase==='waiting-final'&&nextAt>0
      ?Math.max(0,Math.ceil((nextAt-Date.now())/1000))+'s':'5s';
    $('clock').textContent=clock;
    $('small').textContent=active?(phase==='capturing'?'5s':clock):'↻';
    $('toggle').textContent=busy?'…':phase==='review'?'CHECK':phase==='paused'?'PAUSED':active?(known?'ON':'ON?'):'OFF';
    $('toggle').setAttribute('aria-pressed',String(active));
    $('trigger').title=$('clock').title=$('toggle').title=reason||
      (phase==='capturing'?'Auto capturing request':'Auto Continue (5s)');
  }
  function scheduleDotWake(){
    if(dotWakeTimer!==null){clearTimeout(dotWakeTimer);dotWakeTimer=null;}
    if(dotSurface()&&active&&transportMode==='dots'&&phase==='waiting-final'&&nextAt>0){
      const delay=Math.max(25,Math.min(1450,nextAt-Date.now()+20));
      dotWakeTimer=setTimeout(()=>{dotWakeTimer=null;void refresh();},delay);
    }
  }
  function apply(reply){
    if(dotSurface()){
      statePath=routePath();known=reply?.ok===true;transportMode='dots';
      phase=reply?.ok?reply.phase||'stopped':'paused';
      active=phases.has(phase);currentRunId=reply?.runId||'';
      nextAt=Number(reply?.nextAt||0);
      reason=reply?.reason||reply?.error||'Dot UI observation unavailable';
      scheduleDotWake();
      paint();return;
    }
    if(dotWakeTimer!==null){clearTimeout(dotWakeTimer);dotWakeTimer=null;}
    if(!reply?.ok){
      known=false;
      reason='Background unavailable: '+String(reply?.error||'unknown');
      paint();return;
    }
    known=true;
    statePath=routePath();
    phase=reply.phase||'idle';
    transportMode=reply.mode||'browser';
    currentRunId=reply.runId||'';
    active=phases.has(phase);
    nextAt=Number(reply.nextAt||0);
    reason=reply.reason||'';
    paint();
  }
  function send(op,fields={}){
    return new Promise(resolve=>{
      chrome.runtime.sendMessage({channel:'lc5s',...fields,op},result=>{
        const err=chrome.runtime.lastError;
        resolve(err?{ok:false,error:err.message}:result||{ok:false,error:'No response'});
      });
    });
  }
  function panelSend(op,fields={}){
    return new Promise(resolve=>{
      try{chrome.runtime.sendMessage({channel:'lc5s-panel',op,...fields},result=>{
        const err=chrome.runtime.lastError;
        resolve(err?{ok:false,error:err.message}:result||{ok:false,error:'No response'});
      });}catch(e){resolve({ok:false,error:String(e?.message||e)});}
    });
  }
  const rowState=r=>phases.has(r.phase)?'ON':r.phase==='review'?'CHECK':r.phase==='paused'?'PAUSED':'OFF';
  const rowTime=r=>phases.has(r.phase)?(r.nextAt?Math.max(0,Math.ceil((r.nextAt-Date.now())/1000))+'s':'5s'):'—';
  function node(tag,cls,value){const el=document.createElement(tag);el.className=cls;if(value!==undefined)el.textContent=value;return el;}
  function panelRender(){
    const list=$('otherchats');if(!list?.replaceChildren||!panelCurrent)return;
    const own=panelRows.find(r=>r.chat===panelCurrent.chat);
    $('currentname').textContent=own?.title||panelCurrent.title;
    $('currentname').title=own?.title||panelCurrent.title;
    $('currentrow').toggleAttribute('data-unlisted',!own);
    $('currentremove').hidden=!own;
    $('currentremove').title='Remove from list';
    $('currentremove').disabled=panelBusy;
    $('currentremove').onclick=e=>{if(e.isTrusted&&own)void panelAct('remove',own.chat);};
    $('panelcount').textContent=panelRows.filter(r=>phases.has(r.phase)).length+' running';
    const others=panelRows.filter(r=>r.chat!==panelCurrent.chat);
    list.replaceChildren();
    for(const r of others){
      const line=node('div','chatrow');
      const name=node('button','chatname',r.title);name.type='button';name.title=r.title+' — '+(r.reason||'Open chat');
      name.onclick=e=>{if(e.isTrusted)void panelAct('open',r.chat);};
      const timer=node('span','chattime',rowTime(r));timer.dataset.chat=r.chat;
      const toggle=node('button','chatswitch',rowState(r));toggle.type='button';toggle.dataset.phase=rowState(r).toLowerCase();toggle.title=r.reason||rowState(r);
      toggle.setAttribute('aria-label',r.title+' '+rowState(r));
      toggle.onclick=e=>{if(e.isTrusted)void panelAct(phases.has(r.phase)?'off':'on',r.chat,
        {restartOf:r.runId,restartPhase:r.phase});};
      const remove=node('button','chatremove','×');remove.type='button';remove.title='Remove from list';remove.setAttribute('aria-label','Remove '+r.title);
      remove.onclick=e=>{if(e.isTrusted)void panelAct('remove',r.chat);};
      for(const button of [name,toggle,remove])button.disabled=panelBusy;
      line.append(name,timer,toggle,remove);list.append(line);
    }
  }
  async function panelRefresh(){
    if($('menu').hidden)return;
    const request=++panelRequest;
    const r=await panelSend('list');
    if(request!==panelRequest||$('menu').hidden)return;
    if(!r?.ok){$('panelnotice').textContent=r?.error||'Chat list unavailable';return;}
    panelRows=r.rows||[];panelCurrent=r.current||null;
    panelRender();
  }
  async function panelAct(op,chat,fields={}){
    if(panelBusy)return;
    panelBusy=true;panelRender();$('panelnotice').textContent='';
    try{
      const r=await panelSend(op,{chat,...fields});
      $('panelnotice').textContent=r?.ok?r.notice||'':r?.error||'Action failed';
    }finally{panelBusy=false;await refresh();await panelRefresh();}
  }
  async function refresh(){
    if(busy||polling)return;
    const id=epoch,path=routePath();
    if(statePath!==path){
      if(/^\/dots\//.test(statePath)){
        const previous=statePath.slice(6);
        void send('dot_leave',{previousDotId:previous}).catch(()=>{});
      }
      active=false;phase='idle';currentRunId='';nextAt=0;known=false;paint();
    }
    polling=true;
    try{
      const r=await send('status');
      if(id===epoch&&!busy&&path===routePath()){
        apply(r);
        if(dotSurface()&&active&&transportMode==='dots'&&!dotSending){
          const observe=await send('dot_observe',{runId:currentRunId,observation:dotObservation()});
          if(id!==epoch||path!==routePath())return;
          apply(observe);
          if(observe?.ok&&observe.action==='send')
            await dotSubmit(observe.runId,id,path);
          return;
        }
        if(active&&transportMode!=='omnimcp'&&transportMode!=='dots'&&(!lastLimitScan||Date.now()-lastLimitScan>=5000||phase==='capturing')){
          lastLimitScan=Date.now();
          if(conversationFull()){await stopForLimit(currentRunId);return;}
        }
        if(active&&phase==='capturing')await bootstrapContinue(currentRunId,id);
      }
    }finally{polling=false}
  }
  const performToggle=async(trusted)=>{
    if(busy)return;
    if(statePath!==routePath()){
      await refresh();return;
    }
    // A new START must follow a trusted click or the authenticated popup.
    // Programmatic page .click() must not restart a stopped chat.
    if(!active&&phase!=="review"&&!trusted)return;
    if(phase==='review'&&!confirm('The previous continue delivery is uncertain. Check the chat before clearing this state. Have you verified the previous response and want to reset?'))return;
    const resumeReviewed=phase==='paused';
    if(resumeReviewed&&!confirm('Review the last turn before resuming. Continue only if no previous send is uncertain. Resume this chat?'))return;
    const command=phase==='review'?'stop':active?'stop':'start';
    // Bind the intent to the state observed before the click, not a later read.
    const restartFields=known&&['omnimcp','dots'].includes(transportMode)&&
      ['stopped','paused'].includes(phase)&&currentRunId?
      {restartOf:currentRunId,restartPhase:phase}:{};
    if(command==='start'&&conversationFull()){
      reason='Conversation maximum length reached; start a new chat';paint();return;
    }
    const path=routePath();
    epoch++;busy=true;paint();
    try{
      const result=await send(command,{resumeReviewed,reviewAcknowledged:phase==="review",
        ...(command==='start'?{startId:crypto.randomUUID(),...restartFields,
          ...(dotSurface()?{observation:dotObservation()}:{})}:{})});
      if(path!==routePath())return;
      apply(result);
      if(command==='start'&&result.ok&&result.phase==='capturing'){
        await bootstrapContinue(result.runId,epoch);
      }
    }finally{busy=false;paint();if(!$('menu').hidden)void panelRefresh();}
  };
  $('toggle').onclick=e=>performToggle(e?.isTrusted===true);
  function fit(){
    const r=host.getBoundingClientRect();
    const left=Math.max(6,Math.min(innerWidth-r.width-6,r.left));
    const top=Math.max(6,Math.min(innerHeight-r.height-6,r.top));
    host.style.left=left+'px';
    host.style.top=top+'px';
    host.style.right=host.style.bottom='auto';
    host.toggleAttribute('below',top<Math.min(480,innerHeight*.70)+54&&innerHeight-(top+r.height)>top);
    host.toggleAttribute('left',left+r.width<430);
    if(!$('menu').hidden&&$('menu').getBoundingClientRect){
      const w=$('menu').getBoundingClientRect().width;
      $('menu').style.left=Math.max(8-left,Math.min(r.width-w,innerWidth-left-w-8))+'px';
      $('menu').style.right='auto';
    }
  }
  function menu(open){
    $('menu').hidden=!open;
    $('trigger').setAttribute('aria-expanded',String(open));
    if(open){
      fit();void panelRefresh();
      if(panelTimer===null)panelTimer=setInterval(()=>{
        const list=$('otherchats');
        for(const n of list?.querySelectorAll?.('.chattime')||[]){
          const r=panelRows.find(r=>r.chat===n.dataset.chat);if(r)n.textContent=rowTime(r);
        }
      },250);
    }else{
      panelRequest++;
      if(panelTimer!==null){clearInterval(panelTimer);panelTimer=null;}
    }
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
    if(m?.op==="popup_start"){
      if(sender?.id!==chrome.runtime.id||busy){reply({ok:false,error:"Chat is not ready"});return false;}
      // Cross-chat controls can arrive before the periodic status refresh.
      // Consult the authoritative background state instead of stale UI state.
      const generation=epoch,path=routePath();
      void (async()=>{
        const status=await send('status');
        if(!status?.ok||generation!==epoch||busy||path!==routePath()){
          reply({ok:false,error:status?.error||"Chat state changed; try again"});return;
        }
        apply(status);
        if(active){reply({ok:true});return;}
        if(phase==="review"||phase==="paused"){
          reply({ok:false,error:"Review the last turn and use the chat control"});return;
        }
        if(['omnimcp','dots'].includes(transportMode)&&phase==='stopped'&&currentRunId&&
           (m.restartOf!==currentRunId||m.restartPhase!==phase)){
          reply({ok:false,error:"Run changed; use the current ON control"});return;
        }
        await performToggle(true);
        reply({ok:active,error:active?undefined:reason});
      })().catch(e=>reply({ok:false,error:String(e?.message||e)}));
      return true;
    }
    if(m?.op==="ui_conversation_limit"){
      const chat=String(location.pathname||"").split("/").filter(Boolean).at(-1);
      reply({ok:sender?.id===chrome.runtime.id&&m.chat===chat,full:conversationFull()});return false;
    }
    if(m?.op==="ui_idle_check"){
      const chat=String(location.pathname||"").split("/").filter(Boolean).at(-1);
      if(dotSurface()||statePath!==routePath()||sender?.id!==chrome.runtime.id||m.chat!==chat||m.runId!==currentRunId||
         !active){
        reply({ok:false,idle:false});return false;
      }
      const {f,e}=composer();
      const idle=!!(f&&e&&!one(f,STOP)&&enabled(one(f,IDLE))&&
        emptyEditor(e)&&noAttachments(f));
      reply({ok:true,idle,full:!idle&&!one(f,STOP)&&conversationFull()});return false;
    }
    if(m?.op==="ui_fallback_continue"){
      const chat=String(location.pathname||"").split("/").filter(Boolean).at(-1);
      if(dotSurface()||statePath!==routePath()||sender?.id!==chrome.runtime.id||m.chat!==chat||m.runId!==currentRunId||
         !active||busy||phase==="review"||phase==="bootstrap-sending"){
        reply({ok:false,error:"ChatGPT UI is not ready for the next continue"});
        return false;
      }
      // Site-owned composer and site-owned human verification. The background
      // requires a new actual browser request capture before scheduling again.
      const task=bootstrapContinue(m.runId,epoch);
      void task.catch(()=>{});
      reply({ok:true});
      return false;
    }
    if(m?.op!=='toggleMenu')return false;
    menu($('menu').hidden);
    reply({ok:true});return false;
  });
  chrome.storage?.onChanged?.addListener((changes,area)=>{
    if(area==='local'&&changes.lc5s_registry_v1&&!$('menu').hidden&&!panelBusy)void panelRefresh();
  });
  setInterval(()=>{if(active&&nextAt>0)paint()},1000); // UI clock only; offscreen worker owns execution.
  setInterval(refresh,1500);
  void refresh();
  paint();
})();
