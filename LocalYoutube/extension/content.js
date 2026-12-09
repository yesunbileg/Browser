(() => {
  "use strict";
  const BASE = "http://127.0.0.1:47862";
  const DEFAULT = "a";
  const ask = (u, m = "GET") => new Promise(resolve => {
    try {
      chrome.runtime.sendMessage({u,m,...((u==="/manager"||u==="/fmt")?{surface:windowSurface()}: {})}, x => {
        resolve(chrome.runtime.lastError || !x ? {ok:false,t:""} : x);
      });
    } catch { resolve({ok:false,t:""}); }
  });
  const windowSurface = () => matchMedia("(display-mode: browser)").matches ? "browser" : "pwa";
  const managerPage = url => {try{const a=new URL(url),b=new URL(chrome.runtime.getURL("manager.html"));return a.protocol===b.protocol&&a.host===b.host&&a.pathname===b.pathname;}catch{return false;}};
  const videoId = () => {
    const v = location.pathname === "/watch" && new URLSearchParams(location.search).get("v");
    return /^[A-Za-z0-9_-]{11}$/.test(v || "") ? v : null;
  };
  const style = document.createElement("style");
  style.textContent = `
#lyt-btn{display:flex;align-items:center;flex-shrink:0;margin-left:8px}
#lyt-btn.lyt-row{margin:8px 0 0}
#lyt-btn button{display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;flex-shrink:0;cursor:pointer}
#lyt-btn button.lyt-fallback{height:36px;padding:0 12px;border:0;border-radius:18px;background:var(--yt-spec-badge-chip-background,#333);color:var(--yt-spec-text-primary,#fff);font:500 14px Roboto,Arial,sans-serif}
#lyt-btn svg{flex:none;display:block;fill:currentColor}
.lyt-cover-art{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;object-fit:contain!important;background:#000;z-index:11;pointer-events:none!important;user-select:none!important;}
#lyt-btn .lyt-stack{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;line-height:15px;text-align:left}
#lyt-btn .lyt-playback{display:flex;align-items:center;gap:4px;font:400 11px/13px Roboto,Arial,sans-serif;color:var(--yt-spec-text-secondary,#aaa)}
#lyt-btn .lyt-playback:before{content:"";width:6px;height:6px;flex:none;border-radius:50%;background:currentColor}
#lyt-btn .lyt-playback[data-local="true"]{color:#72bd91}
.lyt-pop .lyt-menu-state{font-size:12px;color:var(--yt-spec-text-secondary,#aaa);white-space:nowrap}
.lyt-pop .lyt-menu-state[data-local="true"]{color:#72bd91}
.lyt-pop .lyt-menu-state[data-error="true"]{color:#ef9a9a}
.lyt-pop .lyt-menu-header{padding:8px 16px 9px;font-size:12px;color:var(--yt-spec-text-secondary,#aaa);border-bottom:1px solid var(--yt-spec-10-percent-layer,#ffffff20)}
.lyt-pop .lyt-menu-header[data-local="true"]{color:#72bd91}
.lyt-pop{position:fixed;z-index:2147483646;min-width:300px;max-width:calc(100vw - 16px);padding:6px 0;border-radius:12px;background:var(--yt-spec-menu-background,#282828);color:var(--yt-spec-text-primary,#fff);box-shadow:0 4px 32px #0006;font:400 14px Roboto,Arial,sans-serif;opacity:0;transform:translateY(-6px) scale(.96);transition:opacity .14s,transform .14s}
.lyt-pop.on{opacity:1;transform:none}
.lyt-pop button{display:flex;align-items:center;justify-content:space-between;gap:24px;width:100%;text-align:left;padding:10px 16px;background:transparent;border:0;color:inherit;font:inherit;cursor:pointer}
 .lyt-pop button:hover,.lyt-pop button:focus-visible{background:var(--yt-spec-10-percent-layer,#ffffff20)}
.lyt-pop{max-height:calc(100vh - 16px);overflow-y:auto}
.lyt-pop .lyt-section{padding:9px 16px 4px;font-size:11px;font-weight:600;color:var(--yt-spec-text-secondary,#aaa);letter-spacing:.04em}
.lyt-pop .lyt-section:not(:first-child){border-top:1px solid var(--yt-spec-10-percent-layer,#ffffff20)}
.lyt-pop button:disabled{opacity:.45;cursor:default}
.lyt-pop .lyt-download-row{display:flex;align-items:center;padding-right:8px}
.lyt-pop .lyt-download-row>button:first-child{min-width:0;flex:1}
.lyt-pop .lyt-controls{display:flex;gap:3px}
.lyt-pop .lyt-controls button{width:auto;display:block;padding:8px 6px;font-size:11px;border-radius:6px;white-space:nowrap}
.lyt-pop .lyt-controls button[hidden]{display:none}

.lyt-pop .lyt-radio{display:inline-block;width:14px;margin-right:8px;font-size:15px}
.lyt-pop button[aria-checked="true"] .lyt-radio{color:#72bd91}

#lyt-toast{position:fixed;left:24px;bottom:24px;z-index:2147483647;max-width:420px;padding:14px 16px;border-radius:8px;background:#212121;color:white;font:400 14px Roboto,Arial,sans-serif;box-shadow:0 4px 32px #0006}
#lyt-btn{display:inline-flex!important;width:max-content!important;max-width:100%;flex:0 0 auto!important;align-self:flex-start;border-radius:20px;background:var(--yt-spec-badge-chip-background,#272727);overflow:hidden;margin:0 0 0 8px;vertical-align:middle}
#lyt-btn.lyt-row{display:flex!important;width:max-content!important;margin:8px 0 0;align-self:flex-start}
#lyt-btn button{border:0;background:transparent;color:var(--yt-spec-text-primary,#fff);font:500 14px/20px Roboto,Arial,sans-serif;height:36px;padding:0 10px;transition:background-color 100ms}
#lyt-btn button:hover{background:var(--yt-spec-10-percent-layer,#ffffff20)}
#lyt-btn .lyt-arrow{padding:0 6px;border-left:1px solid var(--yt-spec-10-percent-layer,#ffffff20)}
#lyt-btn.lyt-compact [data-lyt-label]{display:none}#lyt-btn.lyt-compact[data-state=busy] [data-lyt-label]{display:inline;font-size:11px}
#lyt-btn .lyt-dot{width:6px;height:6px;border-radius:50%;background:var(--yt-spec-text-secondary,#aaa)}
#lyt-btn[data-local=true] .lyt-dot{background:#72bd91}
#lyt-btn[data-state=busy] .lyt-dot{background:#82b4ff}
#lyt-btn[data-state=unavailable] .lyt-dot{background:#ef9090}
.lyt-pop{width:340px;min-width:0;max-width:calc(100vw - 16px);padding:10px;box-sizing:border-box;transition:opacity 160ms ease-out,transform 160ms ease-out}
.lyt-pop [hidden]{display:none!important}
.lyt-pop .lyt-menu-header{padding:6px 6px 10px;line-height:18px;border:0}
.lyt-pop .lyt-top,.lyt-pop .lyt-tabs{display:flex;align-items:center;gap:6px}
.lyt-pop .lyt-top strong{flex:1;font-size:16px;padding:4px 6px}
.lyt-pop .lyt-top button,.lyt-pop .lyt-tabs button{width:auto;gap:0;padding:8px;border-radius:8px;justify-content:center}
.lyt-pop .lyt-tabs{background:var(--yt-spec-10-percent-layer,#ffffff15);padding:3px;border-radius:10px}
.lyt-pop .lyt-tabs button{flex:1;font-weight:500}
.lyt-pop .lyt-tabs button[aria-selected=true]{background:var(--yt-spec-text-primary,#fff);color:var(--yt-spec-base-background,#111)}
.lyt-pop .lyt-pane{padding-top:6px;animation:lyt-pane-in 150ms ease-out}
@keyframes lyt-pane-in{from{opacity:.2;transform:translateY(3px)}to{opacity:1;transform:none}}
.lyt-pop .lyt-download-row{padding:0;gap:4px}
.lyt-pop button{gap:8px;padding:9px 6px;border-radius:8px;min-width:0}
.lyt-pop .lyt-format-title{display:flex;align-items:center;gap:8px;min-width:0}
.lyt-pop .lyt-format-text{display:grid;gap:3px;text-align:left;min-width:0}
.lyt-pop .lyt-format-text small{font-size:11px;color:var(--yt-spec-text-secondary,#aaa)}
.lyt-pop .lyt-menu-state{white-space:normal;font-size:11px;text-align:right;overflow-wrap:anywhere}
.lyt-pop .lyt-controls{gap:2px;flex-wrap:wrap;justify-content:flex-end;max-width:112px}
.lyt-pop .lyt-controls button{padding:7px 5px}
.lyt-pop .lyt-progress{height:4px;background:var(--yt-spec-10-percent-layer,#ffffff20);border-radius:4px;margin:0 6px 6px;overflow:hidden}
.lyt-pop .lyt-progress i{display:block;height:100%;background:#82b4ff;transform-origin:left;transition:transform 200ms ease-out}
.lyt-pop .lyt-preference,.lyt-pop .lyt-footer{padding:8px 6px;font-size:12px;color:var(--yt-spec-text-secondary,#aaa)}
.lyt-pop .lyt-footer{border-top:1px solid var(--yt-spec-10-percent-layer,#ffffff20);margin-top:6px}
@media(prefers-reduced-motion:reduce){#lyt-btn button,.lyt-pop,.lyt-pop .lyt-progress i{transition:none}.lyt-pop .lyt-pane{animation:none}}
@media(prefers-reduced-motion:reduce){.lyt-pop{transition:none}}

/* Compact menu: clear state hierarchy, aligned 20px icons and stable rows. */
.lyt-pop{width:324px;padding:12px;border:1px solid var(--yt-spec-10-percent-layer,#ffffff20);border-radius:16px;box-shadow:0 8px 32px #0005}
.lyt-pop .lyt-top{gap:8px;padding:0 0 2px}
.lyt-pop .lyt-top strong{font-size:15px;letter-spacing:-.2px;padding:4px 2px}
.lyt-pop .lyt-top button{border-radius:18px;padding:6px 10px;background:var(--yt-spec-10-percent-layer,#ffffff14);font-size:12px;gap:5px}
.lyt-pop .lyt-menu-header{display:flex;align-items:center;gap:7px;padding:4px 2px 12px;font-size:12px}
.lyt-pop .lyt-menu-header::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
.lyt-pop .lyt-tabs{padding:3px;background:var(--yt-spec-10-percent-layer,#ffffff12);border-radius:20px;gap:2px}
.lyt-pop .lyt-tabs button{border-radius:18px;padding:8px;font-size:13px;min-height:34px}
.lyt-pop .lyt-pane{padding-top:8px}
.lyt-pop .lyt-download-row{min-height:48px;border-radius:10px}
.lyt-pop .lyt-download-row:hover{background:var(--yt-spec-10-percent-layer,#ffffff10)}
.lyt-pop .lyt-download-row>button:first-child{padding:8px 6px;gap:10px}
.lyt-pop .lyt-format-title{gap:10px}
.lyt-pop .lyt-format-icon{width:32px;height:32px;display:grid;place-items:center;border-radius:9px;background:var(--yt-spec-10-percent-layer,#ffffff12);flex:none}
.lyt-pop svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;flex:none}
.lyt-pop .lyt-format-text{gap:1px;font-size:13px;line-height:18px}
.lyt-pop .lyt-format-text small{font-size:11px;line-height:15px}
.lyt-pop .lyt-menu-state{font-size:11px;max-width:105px;line-height:15px}
.lyt-pop [data-lyt-format][data-saved=true]{opacity:1}
.lyt-pop [data-lyt-format][data-saved=true] .lyt-menu-state{color:#72bd91}
.lyt-pop .lyt-preference{font-size:11px;line-height:16px;padding:7px 8px;border-radius:8px;background:var(--yt-spec-10-percent-layer,#ffffff12);margin:2px 0 6px}
.lyt-pop .lyt-preference:empty{display:none}
.lyt-pop .lyt-footer{font-size:11px;padding:9px 2px 0;line-height:16px}
.lyt-pop [data-lyt-play]{min-height:40px;padding:8px}
.lyt-pop button:focus-visible{outline:2px solid var(--yt-spec-text-primary,#fff);outline-offset:-2px}
.lyt-pop .lyt-radio{width:16px;text-align:center;margin-right:9px}
`;
  document.documentElement.append(style);

  function toast(t) {
    document.getElementById("lyt-toast")?.remove();
    const e = document.createElement("div");
    e.id = "lyt-toast"; e.role = "status"; e.textContent = t;
    document.body.append(e); setTimeout(() => e.remove(), 10000);
  }
  async function once(t) {
    try {
      if (!(await chrome.storage.local.get("noticed")).noticed) {
        await chrome.storage.local.set({noticed:true});
        toast(t);
      }
    } catch {}
  }

  let current = null, epoch = 0, attempted = false, checking = false;
  let active = null, menuGeneration = 0, scheduled = false, failures = 0;
  let recoveries = 0;
  let selected = DEFAULT, retryTimer = 0, popup = null;
  const jobs = new Set();
  const statuses = new Map();
  const names = {a:"Audio",t:"Cover + Audio",v:"MP4",h:"HD"};
  const modes=["auto","online","a","t","v","h"];
  let mode="auto", modeReady=false, choiceVersion=0, switchingOnline=false;
  function preferredFormat(available) {
    return Object.hasOwn(names,mode) && available.includes(mode) ? mode :
      ["h","v","t","a"].find(f=>available.includes(f));
  }
  async function initMode() {
    try {
      const data=await chrome.storage.local.get("playbackMode");
      if (modes.includes(data.playbackMode)) mode=data.playbackMode;
    } catch {}
    modeReady=true; schedule();
  }
  let mediaWaiting = false, mediaElement = null, shownCover = null, pendingUpgrade = false;
  function syncCover() {
    const el = player(), v = videoId();
    const wanted = active?.v === v && active.el === el && active.cover &&
      el?.currentSrc === active.url && !el.error && !ad() ? active.cover : null;
    const parent = wanted && el.closest("#movie_player");
    if (shownCover && (shownCover !== wanted || !parent)) {
      shownCover.remove(); shownCover = null;
    }
    if (wanted && parent) {
      if (wanted.parentElement !== parent) parent.append(wanted);
      shownCover = wanted;
    }
  }
  async function loadCover(url) {
    const img = new Image(); img.alt=""; img.setAttribute("aria-hidden","true");
    img.className="lyt-cover-art";
    const ok=await new Promise(resolve=>{
      const finish=result=>{clearTimeout(timer);img.onload=img.onerror=null;resolve(result);};
      const timer=setTimeout(()=>finish(false),6000);
      img.onload=()=>finish(img.naturalWidth>0); img.onerror=()=>finish(false);
      img.src=url;
    });
    if (!ok) { img.removeAttribute("src"); return null; }
    return img;
  }
  function setText(el,text) {
    if (el && el.textContent !== text) el.textContent = text;
  }
  function playback() {
    const el = player(), v = videoId();
    if (mediaElement !== el) { mediaElement = el; mediaWaiting = false; }
    if (!el || !v || !el.currentSrc) return {text:"Player · Loading",local:false};
    if (ad()) return {text:"YouTube · Ad",local:false};
    let f = null, local = false;
    try {
      const u = new URL(el.currentSrc);
      const parts = u.pathname.split("/");
      local = u.origin === BASE && parts[1] === "m" && parts[3] === v;
      if (local && Object.hasOwn(names,parts[4])) f = parts[4];
    } catch {}
    const state = el.error ? "Error" : el.ended ? "Ended" : el.seeking ? "Seeking" :
      el.paused ? "Paused" : mediaWaiting || el.readyState < 3 ? "Buffering" : "Playing";
    const actualName=f==="t" && !shownCover?.isConnected ? "Audio (cover unavailable)" : names[f];
    return {text:(local ? "Local"+(actualName ? " "+actualName : "") : "YouTube")+" · "+state,local,f,state};
  }
  function record(v,f,s) {
    if (videoId() !== v) return;
    statuses.set(f,s);
    renderStatus();
  }
  function renderStatus() {
    syncCover();
    const v = videoId(), play = playback();
    const wrap=document.getElementById("lyt-btn");
    if(wrap?.dataset.video===v){
      const state=statuses.get(DEFAULT),m=state?.match(/(\d+)\/(\d+)/);
      const label=busyState(state)?(m&&Number(m[2])>0?Math.min(100,Math.floor(100*Number(m[1])/Number(m[2])))+"%":"Working"):state==="unavailable"?"Offline":/^(paused|stopped)/.test(state||"")?"Resume":play.local?"Local "+(names[play.f]||""):state==="done"?"Saved":"Local";
      setText(wrap.querySelector("[data-lyt-label]"),label);
      if(wrap.dataset.local!==String(play.local))wrap.dataset.local=String(play.local);const st=busyState(state)?"busy":state||"";if(wrap.dataset.state!==st)wrap.dataset.state=st;
      const b=wrap.querySelector(".lyt-main"),desc="Audio: "+(state?stateText(state):"Checking")+"; "+play.text+". Click to download audio; arrow for options.";
      if(b&&b.title!==desc){b.title=desc;b.setAttribute("aria-label",desc);}
    }
    if (!popup || popup.v !== v) return;
    const head=popup.el.querySelector(".lyt-menu-header");
    setText(head,play.text);
    if (head && head.dataset.local !== String(play.local)) head.dataset.local=String(play.local);
    for (const row of popup.el.querySelectorAll("[data-lyt-format]")) {
      const f=row.dataset.lytFormat, s=statuses.get(f);
      const tag=row.querySelector(".lyt-menu-state");
      const isLocal=play.local && play.f===f;
      let value = s === "done" ? "Saved" : s === "idle" ? "Not saved" :
        s ? stateText(s) : "Checking…";
      if (isLocal) value=(s==="done"?"Saved · ":"")+play.state;
      setText(tag,value);
      const controls=row.parentElement.querySelector(".lyt-controls");
      if(controls){
        const active=busyState(s), stopping=s==="pausing"||s==="stopping";
        const resume=/^(paused|stopped|error)/.test(s||"");
        const enable={pause:active&&!stopping,stop:active&&!stopping,resume:resume,cancel:resume};
        for(const btn of controls.querySelectorAll("button")){
          const on=!!enable[btn.dataset.action];
          if(btn.hidden===on)btn.hidden=!on;
        }
        row.disabled=active||s==="done"||s==="starting"||s==="unavailable";
      }
      if(tag.dataset.local!==String(isLocal)) tag.dataset.local=String(isLocal);
      row.dataset.saved=String(s==="done");
      if(tag.dataset.error!==String(!!s?.startsWith("error"))) tag.dataset.error=String(!!s?.startsWith("error"));
    }
    const saved=[...statuses.values()].filter(x=>x==="done").length;
    setText(popup.el.querySelector(".lyt-footer"),saved+" saved format"+(saved===1?"":"s"));
    setText(popup.el.querySelector(".lyt-preference"),Object.hasOwn(names,mode)&&statuses.get(mode)!=="done"?"Preferred "+names[mode]+" is not saved. Using the best available source.":"");
    for(const bar of popup.el.querySelectorAll(".lyt-progress")){
      const m=statuses.get(bar.dataset.format)?.match(/(\d+)\/(\d+)/);bar.hidden=!m||!busyState(statuses.get(bar.dataset.format))||Number(m[2])<=0;
      if(!bar.hidden){const ratio=Math.max(0,Math.min(1,Number(m[1])/Number(m[2])));bar.firstElementChild.style.transform="scaleX("+ratio+")";bar.setAttribute("aria-valuenow",String(Math.round(ratio*100)));}
    }
    for (const row of popup.el.querySelectorAll("[data-lyt-play]")) {
      const f=row.dataset.lytPlay, s=statuses.get(f), isLocal=play.local&&play.f===f;
      const checked=mode===f && (!Object.hasOwn(names,f)||s==="done");
      row.hidden=Object.hasOwn(names,f)&&s!=="done";
      if(row.getAttribute("aria-checked")!==String(checked)) row.setAttribute("aria-checked",String(checked));
      setText(row.querySelector(".lyt-radio"),checked?"●":"○");
      const disabled=Object.hasOwn(names,f) && s!=="done";
      if(row.disabled!==disabled)row.disabled=disabled;
      const tag=row.querySelector(".lyt-menu-state");
      const isOnline=f==="online"&&!play.local&&!!play.state&&!ad();
      const value=isLocal||isOnline?play.state:disabled?(s==="idle"?"Not saved":s?stateText(s):"Checking…"):
        f==="auto"?"Best available":checked?"Selected":"";
      setText(tag,value);
      if(tag.dataset.local!==String(isLocal))tag.dataset.local=String(isLocal);
    }
  }
  const key = (v,f) => v + "/" + f;
  const player = () => document.querySelector("#movie_player video.html5-main-video");
  const ad = () => !!document.querySelector("#movie_player.ad-showing");

  function closePop(focus = false) {
    menuGeneration++;
    if (!popup) return;
    const {el, button} = popup; popup = null;button.setAttribute("aria-expanded","false");
    el.removeAttribute("id"); el.style.pointerEvents = "none";
    el.style.opacity = "0"; el.style.transform = "translateY(-6px) scale(.96)";
    const finish = () => el.remove();
    el.addEventListener("transitionend", finish, {once:true});
    setTimeout(finish, 160);
    if (focus && button.isConnected) button.focus({preventScroll:true});
  }

  function restore(v, el) {
    if (videoId() !== v || active?.el !== el) return;
    active = null;
    syncCover();
    // If YouTube has already restored a healthy online source, keep it.
    const online = player();
    if (online && online.currentSrc && !online.currentSrc.startsWith(BASE+"/m/") &&
        !online.error && online.readyState >= 2) {
      if (recoveries++ === 0) {
        const e = epoch;
        setTimeout(() => {
          if (e === epoch && videoId() === v && !active) {
            attempted = false; local(v);
          }
        }, 1200);
      }
      return;
    }
    // Attempt native restoration without forcing a document reload.
    attempted=true;
    void onlineRestore(v,choiceVersion);
  }
  async function onlineRestore(v,rev=choiceVersion) {
    if (videoId()!==v || ad()) return false;
    const el=player();
    if (!el) return false;
    if (!el.currentSrc.startsWith(BASE+"/m/") && !el.src.startsWith(BASE+"/m/")) {
      active=null; syncCover(); return true;
    }
    const old=active, t=Number.isFinite(el.currentTime)?el.currentTime:0, paused=el.paused, rate=el.playbackRate;
    switchingOnline=true; active=null; syncCover();
    const payload=JSON.stringify({id:v,time:t,paused});
    document.dispatchEvent(new CustomEvent("lyt-restore-online",{detail:payload}));
    let success=false;
    for(let i=0;i<40;i++){
      if(rev!==choiceVersion || videoId()!==v)break;
      const p=player();
      if(p?.currentSrc && !p.currentSrc.startsWith(BASE+"/m/") && p.readyState>=2 && !p.error){
        try{p.currentTime=t;p.playbackRate=rate;}catch{}
        if(paused){
          p.pause();
          await new Promise(r=>setTimeout(r,150));
          if(rev===choiceVersion&&videoId()===v&&p===player()&&!p.paused)p.pause();
        }else p.play().catch(()=>{});
        success=true; break;
      }
      await new Promise(r=>setTimeout(r,200));
    }
    switchingOnline=false;
    if(rev!==choiceVersion||videoId()!==v){
      if(videoId()===v&&mode!=="online"){pendingUpgrade=false;local(v,true);}
      schedule();return false;
    }
    if(!success){
      if(old && old.el===player() && old.el.currentSrc===old.url){active=old;syncCover();}
      toast("LocalYoutube: YouTube could not restore online playback. No page reload was performed.");
    }
    renderStatus();
    return success;
  }
  async function choosePlayback(v,f) {
    if(videoId()!==v||!modes.includes(f)||!modeReady)return;
    if(Object.hasOwn(names,f)){
      const r=await ask("/st/"+v+"/"+f);
      if(videoId()!==v||!r.ok||r.t!=="done"){
        toast("LocalYoutube: This playback format is not saved.");return;
      }
    }
    mode=f; choiceVersion++; attempted=false; failures=0; recoveries=0;
    clearTimeout(retryTimer);
    try{await chrome.storage.local.set({playbackMode:f});}catch{}
    if(videoId()!==v)return;
    if(f==="online"){attempted=true;pendingUpgrade=false;await onlineRestore(v);}
    else local(v,true);
    renderStatus();
  }
  function retry(v) {
    if (failures >= 3) { attempted = true; return; }
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { if (videoId() === v) local(v); }, 2000 * failures);
  }
  async function local(v, upgrade = false) {
    if (!v || !modeReady || mode==="online" || ad() || (!upgrade && (attempted || active))) return;
    if (checking || switchingOnline) { if (upgrade) pendingUpgrade=true; return; }
    const el = player();
    if (!el) return;
    checking = true;
    const e = epoch, rev=choiceVersion;
    const valid=()=>e===epoch&&rev===choiceVersion&&videoId()===v&&mode!=="online";
    try {
      const r = await ask("/has/"+v);
      if (!valid()) return;
      if (!r.ok) { failures++; retry(v); return; }
      let info;
      try { info = JSON.parse(r.t); } catch { return; }
      if (!info.saved || !/^[0-9a-f]{32}$/.test(info.token || "")) {
        attempted = true; return;
      }
      const available=Array.isArray(info.formats)?info.formats:[info.format];
      for(const f of available)if(Object.hasOwn(names,f))record(v,f,"done");
      if(available.some(f=>Object.hasOwn(names,f)))rememberMediaTitle(v);
      const f=preferredFormat(available);
      if (!Object.hasOwn(names,f)) { attempted = true; return; }
      const url = BASE+"/m/"+info.token+"/"+v+"/"+f;
      if (active?.url === url && active.el === el) { attempted = true; return; }
      const ok = await new Promise(resolve => {
        const probe = document.createElement("video");
        let done = false;
        const timer = setTimeout(() => finish(false), 6000);
        function finish(value) {
          if (done) return;
          done = true; clearTimeout(timer);
          probe.onloadedmetadata = probe.onerror = null;
          probe.removeAttribute("src"); probe.load(); resolve(value);
        }
        probe.preload = "metadata";
        probe.onloadedmetadata = () => finish(true);
        probe.onerror = () => finish(false);
        probe.src = url;
      });
      if (!valid() || el !== player() || ad()) return;
      attempted = true;
      if (!ok) {
        const seen = await ask("/seen/"+v);
        if (seen.ok && seen.t !== String(info.seen || 0)) {
          once("LocalYoutube: The local file was requested but could not be played. Online playback continues.");
        } else {
          once("LocalYoutube: Local playback could not connect. In Brave, check YouTube's Site settings → Apps on device. Online playback continues.");
        }
        return;
      }
      const cover = f==="t" ? await loadCover(url+"/cover") : null;
      if (!valid() || el !== player() || ad()) return;
      if (f==="t" && !cover) {
        toast("LocalYoutube: Saved thumbnail could not be displayed. Current playback continues.");
        return;
      }
      const t = el.currentTime, rate = el.playbackRate, paused = el.paused;
      const takeover = {v,el,url,cover};
      active = takeover;
      const still = () => active === takeover && videoId() === v && rev===choiceVersion && mode!=="online";
      el.addEventListener("error", () => { if (still()) restore(v,el); }, {once:true});
      el.addEventListener("loadedmetadata", () => {
        if (!still() || el.currentSrc !== url) return;
        try {
          if (Number.isFinite(t) && t < el.duration) el.currentTime = t;
          el.playbackRate = rate;
        } catch {}
        if (!paused) el.play().catch(() => {}); else el.pause();
      }, {once:true});
      el.src = url;
      setTimeout(() => { if (still() && el.currentSrc !== url) restore(v,el); }, 3000);
    } finally {
      if (e === epoch) {
        checking = false;
        if (pendingUpgrade) { pendingUpgrade=false; queueMicrotask(()=>local(v,true)); }
      }
    }
  }

  const mb = n => (Number(n)/1048576).toFixed(1).replace(/\.0$/,"");
  const busyState=s=>typeof s==="string"&&(/^(downloading|queued|pausing|stopping)/.test(s));
  function stateText(s) {
    if (s === "queued") return "Queued";
    if (s === "pausing") return "Pausing…";
    if (s === "stopping") return "Stopping…";
    if (s === "done") return "Saved";
    if (s === "starting") return "Starting…";
    if (s === "unavailable") return "Unavailable";
    if (s.startsWith("error")) return "Retry";
    if (/^(paused|stopped) /.test(s)) {
      const [done,total] = s.split(" ")[1].split("/");
      return (s.startsWith("paused")?"Paused ":"Stopped ") + mb(done) + (total ? " / " + mb(total) : "") + " MB";
    }
    if (s.startsWith("downloading")) {
      const m = s.match(/(\d+)\/(\d+)/);
      const stage=s.includes("processing")?"Processing":s.includes("audio stream")?"Audio stream":s.includes("video stream")?"Video stream":"Downloading";
      const [,speed,eta]=s.split("|");
      return stage+(m&&+m[2]>0?" "+Math.min(100,Math.floor(100*+m[1]/+m[2]))+"%":"…")+
        (speed?" · "+(Number(speed)/1024).toFixed(0)+" KB/s":"")+
        (eta?" · "+eta+"s":"");
    }
    return "Download";
  }
  async function refresh(v,f = DEFAULT) {
    if (!v || jobs.has(key(v,f))) return;
    const r = await ask("/st/"+v+"/"+f);
    record(v,f,r.ok ? r.t : "unavailable");
    if (r.ok && busyState(r.t)) poll(v,f);
  }
  async function poll(v,f) {
    const k = key(v,f);
    if (jobs.has(k)) return;
    jobs.add(k);
    try {
      let misses = 0;
      for (;;) {
        const r = await ask("/st/"+v+"/"+f);
        if (!r.ok) {
          if (++misses >= 3) { record(v,f,"unavailable"); return; }
        } else {
          misses = 0;
          record(v,f,r.t);
          if (r.t === "done") {
            if (videoId() === v && mode!=="online") {
              // Follow the playback preference, never the download choice.
              attempted = false; failures = 0;
              sessionStorage.removeItem("lyt-skip"); local(v,true);
            }
            return;
          }
          if (!busyState(r.t)) {
            if (r.t.startsWith("error")) toast(r.t+" — select the same format to retry/resume.");
            return;
          }
        }
        await new Promise(r => setTimeout(r,1000));
      }
    } finally { jobs.delete(k); }
  }
  async function command(v,f,action){
    if(videoId()!==v)return;
    if(action==="resume"){await dl(v,f);return;}
    if(action==="cancel"&&!confirm("Delete only incomplete files for "+names[f]+"? Finished media is protected."))return;
    const r=await ask("/ctl/"+v+"/"+f+"/"+action,"POST");
    record(v,f,r.ok?r.t:"unavailable");
    if(!r.ok||r.t.startsWith("error"))toast(r.t||"LocalYoutube core is unavailable.");
    if(r.ok&&busyState(r.t))poll(v,f);
  }
  function rememberMediaTitle(v) {
    if(videoId()!==v)return;
    const title=document.querySelector("ytd-watch-metadata h1 yt-formatted-string")?.textContent?.trim();
    if(!title)return;
    chrome.storage.local.set({["media:"+v]:{title:title.slice(0,300)}}).catch(()=>{});
  }
  async function dl(v,f) {
    if (videoId() !== v || jobs.has(key(v,f))||statuses.get(f)==="starting"||statuses.get(f)==="done") return;
    rememberMediaTitle(v);
    selected = f; record(v,f,"starting");
    const r = await ask("/dl/"+v+"/"+f,"POST");
    if (!r.ok) { record(v,f,"unavailable"); toast("LocalYoutube core is unavailable."); return; }
    if (r.t.startsWith("error")) { record(v,f,r.t); toast(r.t); return; }
    record(v,f,r.t);
    poll(v,f);
  }
  function positionMenu(p,button){
    const b=button.getBoundingClientRect();
    p.style.left=Math.max(8,Math.min(b.right-p.offsetWidth,innerWidth-p.offsetWidth-8))+"px";
    p.style.top=Math.max(8,Math.min(innerHeight-p.offsetHeight-8,b.bottom+p.offsetHeight+8<innerHeight?b.bottom+4:b.top-p.offsetHeight-4))+"px";
  }
  async function menu(button,v) {
    closePop();
    const g = menuGeneration;
    const r = await ask("/fmt");
    if (g !== menuGeneration || videoId() !== v) return;
    let items;
    try { items = JSON.parse(r.t); } catch {}
    if (!r.ok || !Array.isArray(items)) {
      items=[["a","Audio (m4a)"],["t","Thumbnail + Audio"],["v","Video (mp4)"],["h","Video HD (mp4)"]];
    }
    const p = document.createElement("div");
    p.id = "lyt-pop"; p.className = "lyt-pop"; p.role = "dialog";p.setAttribute("aria-label","LocalYoutube formats");
    const header=document.createElement("div"); header.className="lyt-menu-header";
    header.setAttribute("role","presentation"); p.append(header);
    const top=document.createElement("div");top.className="lyt-top";const title=document.createElement("strong");title.textContent="LocalYoutube";
    const manage=document.createElement("button");manage.type="button";manage.textContent=windowSurface()==="browser"?"Library":"Library ↗";manage.setAttribute("aria-label","Open LocalYoutube library");manage.title=windowSurface()==="browser"?"Open library sidebar":"Open library in a separate window; keep this PWA open";
    manage.onclick=async e=>{if(e.isTrusted){closePop(true);const r=await ask("/manager");if(!r.ok)toast(r.t||"Reload extension and refresh YouTube.");}};
    top.append(title,manage);p.prepend(top);
    const tabs=document.createElement("div");tabs.className="lyt-tabs";tabs.role="tablist";
    const download=document.createElement("div"),playPane=document.createElement("div");download.className=playPane.className="lyt-pane";
    download.id="lyt-download-pane";playPane.id="lyt-play-pane";download.role=playPane.role="tabpanel";
    const tabButtons=[];
    function show(which){download.hidden=which!=="download";playPane.hidden=which!=="playback";for(const b of tabButtons){b.setAttribute("aria-selected",String(b.dataset.tab===which));}if(p.isConnected)positionMenu(p,button);}
    for(const [id,label,pane] of [["download","Download",download],["playback","Playback",playPane]]){const b=document.createElement("button");b.type="button";b.role="tab";b.textContent=label;b.dataset.tab=id;b.setAttribute("aria-controls",pane.id);b.onclick=e=>{if(e.isTrusted)show(id);};tabs.append(b);tabButtons.push(b);}
    p.append(tabs,download,playPane);
    const preference=document.createElement("div");preference.className="lyt-preference";playPane.append(preference);
    for(const [f,name] of [["auto","Auto"],["online","YouTube (Online)"],["a","Local Audio"],["t","Local Thumbnail + Audio"],["v","Local MP4"],["h","Local HD"]]){
      const b=document.createElement("button");
      b.type="button";b.role="menuitemradio";b.dataset.lytPlay=f;
      const title=document.createElement("span"),radio=document.createElement("span");
      radio.className="lyt-radio";radio.setAttribute("aria-hidden","true");title.append(radio,document.createTextNode(name));
      const tag=document.createElement("span");tag.className="lyt-menu-state";b.append(title,tag);
      b.onclick=e=>{if(e.isTrusted&&!b.disabled){closePop(true);choosePlayback(v,f);}};
      playPane.append(b);
    }
    for (const [f,name] of items) {
      const b = document.createElement("button");
      b.type = "button"; b.role = "menuitem"; b.dataset.lytFormat=f;
      const title=document.createElement("span");title.className="lyt-format-title";
      const icon=document.createElement("span");icon.className="lyt-format-icon";icon.setAttribute("aria-hidden","true");
      const shapes={a:'<path d="M9 18V5l11-2v13M9 18a3 2 0 1 1-3-2c1.7 0 3 1 3 2ZM20 16a3 2 0 1 1-3-2c1.7 0 3 1 3 2Z"/>',t:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m5 17 5-6 4 4 3-3 4 5"/><circle cx="16" cy="8" r="1.5"/>',v:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>',h:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 9v6m4-6v6M7 12h4m3-3v6h2a3 3 0 0 0 0-6z"/>'};
      icon.innerHTML='<svg viewBox="0 0 24 24">'+(shapes[f]||'')+'</svg>';
      const copy=document.createElement("span");copy.className="lyt-format-text";const sub=document.createElement("small");sub.textContent=({a:"M4A",t:"Still image + audio",v:"MP4",h:"MP4 · High quality"})[f]||"";
      copy.append(document.createTextNode(({a:"Audio",t:"Thumbnail + Audio",v:"Video",h:"Video HD"})[f]||name),sub);title.append(icon,copy);
      const tag=document.createElement("span"); tag.className="lyt-menu-state"; tag.textContent="Checking…";
      b.append(title,tag);
      b.onclick = e => { if (e.isTrusted) dl(v,f); };
      const row=document.createElement("div");row.className="lyt-download-row";
      const controls=document.createElement("div");controls.className="lyt-controls";
      for(const [action,text] of [["pause","Pause"],["stop","Stop"],["resume","Resume"],["cancel","Delete partial"]]){
        const x=document.createElement("button");x.type="button";x.dataset.action=action;x.textContent=text;x.hidden=true;
        x.setAttribute("aria-label",text+" "+name);x.onclick=e=>{if(e.isTrusted)command(v,f,action);};controls.append(x);
      }
      const bar=document.createElement("div");bar.className="lyt-progress";bar.dataset.format=f;bar.hidden=true;bar.role="progressbar";bar.setAttribute("aria-label",name+" stage progress");bar.setAttribute("aria-valuemin","0");bar.setAttribute("aria-valuemax","100");bar.append(document.createElement("i"));
      row.append(b,controls);download.append(row,bar);
    }
    const footer=document.createElement("div");footer.className="lyt-footer";p.append(footer);show("download");
    p.addEventListener("keydown", e => {
      if (!["ArrowDown","ArrowUp"].includes(e.key)) return;
      e.preventDefault();
      const rows = [...p.querySelectorAll("button:not(:disabled):not([hidden])")].filter(b=>b.getClientRects().length);
      const i = rows.indexOf(document.activeElement);
      rows[(i + (e.key === "ArrowDown" ? 1 : rows.length-1)) % rows.length]?.focus();
    });
    document.body.append(p);
    popup = {el:p,button,v};
    renderStatus();
    for (const f of Object.keys(names)) refresh(v,f);
    button.setAttribute("aria-expanded","true");positionMenu(p,button);
    requestAnimationFrame(() => p.classList.add("on"));
    p.querySelector("button")?.focus({preventScroll:true});
  }

  // The native shell is derived from live watch-page buttons; it is not a hard-coded
  // copy of the legacy kebab-case class names. The icon and label are extension-owned.
  function nativeButton(){
    const b=document.createElement("button");b.type="button";b.className="lyt-main";
    b.innerHTML='<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 3h2v11l4-4 1.4 1.4L12 18l-6.4-6.6L7 10l4 4zM5 20h14v2H5z"/></svg><span data-lyt-label>Local</span><span class="lyt-dot" aria-hidden="true"></span>';
    return b;
  }
  let resizeRoot=null;
  const resizeObserver=new ResizeObserver(()=>schedule());
  function layout(w,metadata){
    const actions=metadata.querySelector("#top-level-buttons-computed"),top=metadata.querySelector("#top-row"),owner=metadata.querySelector("#owner");
    if(!top)return;
    if(resizeRoot!==top){resizeObserver.disconnect();resizeObserver.observe(top);resizeRoot=top;}
    const width=top.clientWidth;
    const compact=width<800;
    w.classList.toggle("lyt-compact",compact);
    // Prefer the native actions row, before the overflow menu. Use a compact
    // separate row only when the available native row cannot contain the group.
    if(actions&&w.parentElement!==actions&&!w.classList.contains("lyt-row"))actions.append(w);
    if(!actions&&owner&&w.parentElement!==owner)owner.append(w);
    const r=w.getBoundingClientRect(),bounds=top.getBoundingClientRect();
    if(!w.classList.contains("lyt-row")&&(r.width===0||r.right>Math.min(innerWidth,bounds.right)+1||r.left<bounds.left)){
      w.classList.add("lyt-row");top.after(w);
    }
    if(w.classList.contains("lyt-row")&&width>=1050&&actions&&w.dataset.retryWidth!==String(width)){
      w.dataset.retryWidth=String(width);w.classList.remove("lyt-row");actions.append(w);
      const next=w.getBoundingClientRect();if(next.right>Math.min(innerWidth,bounds.right)+1||!next.width){w.classList.add("lyt-row");top.after(w);}
    }
  }
  function mount(v){
    const old=document.getElementById("lyt-btn"),metadata=document.querySelector("ytd-watch-metadata");
    if(old?.dataset.video===v&&old.isConnected){if(metadata)layout(old,metadata);return;}
    old?.remove();if(!v||!metadata)return;
    const owner=metadata.querySelector("#owner"),actions=metadata.querySelector("#top-level-buttons-computed");
    if(!owner&&!actions)return;
    const w=document.createElement("div");w.id="lyt-btn";w.dataset.video=v;
    const b=nativeButton(),arrow=document.createElement("button");arrow.type="button";arrow.className="lyt-arrow";
    arrow.setAttribute("aria-label","LocalYoutube formats");arrow.setAttribute("aria-haspopup","dialog");arrow.setAttribute("aria-expanded","false");
    arrow.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6-1.4-1.4-4.6 4.6-4.6-4.6z"/></svg>';
    b.onclick=e=>{if(e.isTrusted)dl(v,DEFAULT);};
    arrow.onclick=e=>{if(e.isTrusted){if(popup)closePop(true);else menu(arrow,v);}};
    w.oncontextmenu=e=>{e.preventDefault();if(e.isTrusted)menu(arrow,v);};
    w.onkeydown=e=>{if(e.key==="ContextMenu"||(e.shiftKey&&e.key==="F10")){e.preventDefault();if(e.isTrusted)menu(arrow,v);}};
    w.append(b,arrow);(actions||owner).append(w);renderStatus();layout(w,metadata);
    for(const f of Object.keys(names))refresh(v,f);
  }
  function tick() {
    const v = videoId();
    if (current !== v) {
      // Skip only the immediate fallback reload, never every later revisit.
      const skip = sessionStorage.getItem("lyt-skip") || "";
      sessionStorage.removeItem("lyt-skip");
      const [skipId, skipTime] = skip.split(":");
      const fallback = current === null && v === skipId &&
        Date.now() - Number(skipTime) >= 0 && Date.now() - Number(skipTime) < 30000;
      current = v; epoch++; attempted = fallback; active = null; checking = false; pendingUpgrade=false;
      syncCover();
      failures = 0; recoveries = 0; selected = DEFAULT; statuses.clear(); mediaWaiting=false; mediaElement=null;
      clearTimeout(retryTimer); closePop();
    }
    observeRoots();mount(v);
    if (active && v && mode!=="online" && !switchingOnline && !ad() && (player() !== active.el ||
        (active.el.currentSrc && active.el.currentSrc !== active.url &&
         active.el.src !== active.url))) restore(v,active.el);
    if (v && modeReady && mode!=="online" && !switchingOnline && !attempted && !checking && failures === 0) local(v);
    renderStatus();
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; tick(); },100);
  }
  document.addEventListener("click", e => {
    if (!e.target.closest?.("#lyt-pop") && !e.target.closest?.("#lyt-btn")) closePop();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") closePop(true); });
  document.addEventListener("yt-navigate-finish",schedule);
  addEventListener("yt-navigate-finish",schedule);
  addEventListener("popstate",schedule);
  addEventListener("resize",() => { closePop(); schedule(); });
  addEventListener("scroll",e => {if(!popup?.el.contains(e.target))closePop();},{passive:true,capture:true});
  document.addEventListener("loadedmetadata",schedule,true);
  for (const name of ["loadstart","loadedmetadata","playing","play","pause","waiting","stalled","canplay","seeking","seeked","ended","error","emptied"]) {
    document.addEventListener(name,event=>{
      if (event.target !== player()) return;
      if(["loadedmetadata","playing","canplay","emptied","error"].includes(name))schedule();
      mediaElement=event.target;
      if (["waiting","stalled","seeking","loadstart","emptied"].includes(name)) mediaWaiting=true;
      if (["playing","canplay","seeked","pause","ended","error"].includes(name)) mediaWaiting=false;
      renderStatus();
    },true);
  }
  let watchedMetadata=null,watchedPlayer=null;
  const observer=new MutationObserver(()=>schedule());
  function observeRoots(){
    const meta=document.querySelector("ytd-watch-metadata"),movie=document.querySelector("#movie_player");
    if(meta===watchedMetadata&&movie===watchedPlayer)return;
    observer.disconnect();watchedMetadata=meta;watchedPlayer=movie;
    if(meta)observer.observe(meta,{childList:true,subtree:true});
    if(movie)observer.observe(movie,{childList:true,subtree:true,attributes:true,attributeFilter:["src"]});
  }
  // Low-frequency discovery for SPA mount/replacement; no document-wide mutations.
  const discovery=setInterval(()=>{observeRoots();if(videoId()!==current||(videoId()&&!document.getElementById("lyt-btn")))schedule();},1000);
  window.addEventListener("pagehide",()=>{clearInterval(discovery);observer.disconnect();resizeObserver.disconnect();},{once:true});
  // Only the extension's own sidebar may control the current, original YouTube video.
  chrome.runtime.onMessage.addListener((m,sender,send)=>{
    if(sender.id!==chrome.runtime.id)return;
    if(m?.kind==="lyt-surface"){send({surface:windowSurface()});return;}
    if(!managerPage(sender.url)||m?.kind!=="lyt-player")return;
    const v=videoId(),el=player();
    if(!v||!el||ad()){send({ok:false});return;}
    if(m.action==="state"){
      const title=document.querySelector("ytd-watch-metadata h1 yt-formatted-string")?.textContent?.trim()||v;
      send({ok:true,id:v,title:title.slice(0,300),paused:el.paused,muted:el.muted,volume:el.volume,loop:el.loop,ended:el.ended,format:playback().f,time:Number.isFinite(el.currentTime)?el.currentTime:0,duration:Number.isFinite(el.duration)?el.duration:0,status:playback().text});
      return;
    }
    if(m.id!==v){send({ok:false});return;}
    if(m.action==="toggle"){if(el.paused){el.play().then(()=>send({ok:true})).catch(()=>send({ok:false}));return true;}el.pause();}
    else if(m.action==="mute"){el.muted=!el.muted;}
    else if(m.action==="volume"&&Number.isFinite(m.value)&&m.value>=0&&m.value<=1){el.volume=m.value;}
    else if(m.action==="repeat"){el.loop=!el.loop;}
    else if(m.action==="next"||m.action==="previous"){
      const target=document.querySelector(m.action==="next"?"#movie_player .ytp-next-button":"#movie_player .ytp-prev-button");
      if(!target||target.getAttribute("aria-disabled")==="true"||!target.getClientRects().length){send({ok:false});return;}target.click();
    }
    else if(m.action==="seek"&&Number.isFinite(m.time)&&Number.isFinite(el.duration)&&m.time>=0&&m.time<=el.duration){try{el.currentTime=m.time;}catch{send({ok:false});return;}}
    else {send({ok:false});return;}
    send({ok:true});
  });
  tick();
  initMode();
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==="local"&&changes.libraryRevision){
      const v=videoId();if(v)for(const f of Object.keys(names))refresh(v,f);
    }
    if(area!=="local"||!modes.includes(changes.playbackMode?.newValue)||changes.playbackMode.newValue===mode)return;
    mode=changes.playbackMode.newValue;choiceVersion++;attempted=false;failures=0;recoveries=0;clearTimeout(retryTimer);
    const v=videoId();if(!v)return;
    if(mode==="online"){attempted=true;pendingUpgrade=false;onlineRestore(v);}
    else local(v,true);
  });
})();
