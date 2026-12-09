from pathlib import Path
p=Path('/mnt/work/PROJECTS/Browser.JS/LeaderContinue5s/extension/content.js')
s=p.read_text()
anchor="  const phases=new Set(['capturing','waiting-final','preparing','submitting','verifying']);"
insert="""  // Bootstrap only: the FIRST continue uses ChatGPT's visible thread composer.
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
  const enabled=b=>!!b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true';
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
  async function bootstrapContinue(runId,startedEpoch){
    const fail=async(reason,uncertain=false)=>{
      if(epoch!==startedEpoch)return;
      apply(await send('bootstrap_failed',{runId,reason,uncertain}));
    };
    const path=String(location.pathname||'');
    const {f,e}=composer();
    if(!f||!e){await fail('Verified ChatGPT thread composer is unavailable');return}
    if(one(f,STOP)||!enabled(one(f,IDLE))){
      await fail('Chat is still generating or not idle');return;
    }
    if(!emptyEditor(e)||!noAttachments(f)){
      await fail('Composer has an unsent draft or attachment');return;
    }
    try{
      e.focus();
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
      button.click(); // one UI click only; webRequest captures the genuine request.
    }catch{
      await fail('UI submission uncertain; inspect chat before restarting',true);
    }
  }"""
assert s.count(anchor)==1
s=s.replace(anchor,anchor+"\n"+insert,1)
old="""  function send(op){
    return new Promise(resolve=>{
      chrome.runtime.sendMessage({channel:'lc5s',op},result=>{"""
new="""  function send(op,fields={}){
    return new Promise(resolve=>{
      chrome.runtime.sendMessage({channel:'lc5s',...fields,op},result=>{"""
assert s.count(old)==1
s=s.replace(old,new,1)
old="""    try{apply(await send(command))}
    finally{busy=false;paint()}"""
new="""    try{
      const result=await send(command);
      apply(result);
      if(command==='start'&&result.ok&&result.phase==='capturing'){
        await bootstrapContinue(result.runId,epoch);
      }
    }finally{busy=false;paint()}"""
assert s.count(old)==1
s=s.replace(old,new,1)
p.write_text(s)
print('DOM bootstrap connected to ON')
