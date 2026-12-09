// Native YouTube playback restoration; no extension privileges or downloads.
(() => {
  "use strict";
  document.addEventListener("lyt-restore-online", event => {
    let request;
    try { request=JSON.parse(event.detail); } catch { return; }
    const {id,time,paused}=request || {};
    if(typeof id!=="string" || !/^[A-Za-z0-9_-]{11}$/.test(id) ||
       !Number.isFinite(time) || time<0 || typeof paused!=="boolean")return;
    if(location.pathname!=="/watch" || new URLSearchParams(location.search).get("v")!==id)return;
    const p=document.querySelector("#movie_player");
    if(!p || p.classList.contains("ad-showing") || p.getVideoData?.()?.video_id!==id ||
       typeof p.loadVideoById!=="function")return;
    try{
      p.loadVideoById({videoId:id,startSeconds:time});
      // The content script restores pause after the new stream has loaded.
    }catch{}
  });
})();
