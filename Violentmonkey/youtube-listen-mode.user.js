// ==UserScript==
// @name         YouTube Only Music Mode
// @namespace    https://extension-library.local/
// @version      1.0.0
// @author       Yesunbileg
// @description  Explicit audio-only playback when the watch page exposes a playable direct audio rendition. Never falls back to video.
// @match        https://www.youtube.com/*
// @match        https://m.youtube.com/*
// @run-at       document-idle
// @inject-into  page
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  const ID = 'yesko-youtube-listen-mode';
  const mainVideo = 'video.html5-main-video';
  let panel,
    audio,
    button,
    status,
    observer,
    timeout,
    current,
    scheduled = false;
  // ── Select a direct audio rendition ──
  function chooseAudio(response, id, canPlay) {
    if (response?.videoDetails?.videoId !== id || response?.playabilityStatus?.status !== 'OK')
      return null;
    const formats = response.streamingData?.adaptiveFormats;
    if (!Array.isArray(formats)) return null;
    let best = null,
      bestRate = -1;
    for (const format of formats) {
      if (
        typeof format?.url !== 'string' ||
        typeof format.mimeType !== 'string' ||
        !/^audio\/(mp4|webm)(?:\s*;|$)/i.test(format.mimeType) ||
        !canPlay(format.mimeType)
      )
        continue;
      let u;
      try {
        u = new URL(format.url);
      } catch {
        continue;
      }
      if (
        u.protocol !== 'https:' ||
        u.username ||
        u.password ||
        u.port ||
        u.hash ||
        !/(^|\.)googlevideo\.com$/.test(u.hostname) ||
        u.pathname !== '/videoplayback'
      )
        continue;
      const rate = Number.isFinite(format.bitrate) && format.bitrate >= 0 ? format.bitrate : 0;
      if (rate > bestRate) {
        best = u.href;
        bestRate = rate;
      }
    }
    return best;
  }
  // ── Current page and native player ──
  function watchId() {
    const id = new URL(location.href).searchParams.get('v');
    return location.pathname === '/watch' && /^[\w-]{11}$/.test(id || '') ? id : null;
  }
  function playerOnPage() {
    return document.querySelector('#movie_player, .html5-video-player');
  }
  // ── Audio playback lifecycle ──
  function stop(message = 'Audio mode is off. Use the regular player to watch.') {
    const session = current;
    current = null;
    clearTimeout(timeout);
    if (session) {
      // Do not resume video automatically, even on error.
      audio.onerror = audio.onplaying = audio.onwaiting = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (panel) {
      audio.hidden = true;
      button.setAttribute('aria-pressed', 'false');
      button.textContent = 'Play audio only';
      status.textContent = message;
    }
  }
  function pausePageVideo() {
    const video = playerOnPage()?.querySelector(mainVideo);
    if (video && !video.paused) video.pause();
  }
  function playerPlay(event) {
    if (current && event.target?.matches?.(mainVideo)) event.target.pause();
  }
  function toggle() {
    if (current) {
      stop();
      return;
    }
    const id = watchId();
    if (!id) return;
    const player = playerOnPage();
    let url;
    try {
      url = chooseAudio(player?.getPlayerResponse?.(), id, (type) => !!audio.canPlayType(type));
    } catch {
      stop('Could not read this video’s audio tracks. No video fallback.');
      return;
    }
    if (!url) {
      stop('Direct audio is unavailable for this video. No video fallback.');
      return;
    }
    const video = player.querySelector(mainVideo);
    if (!video) {
      stop('The regular player is not ready. Try again.');
      return;
    }
    const token = { id };
    current = token;
    pausePageVideo();
    audio.hidden = false;
    audio.src = url;
    audio.volume = video.volume;
    audio.muted = video.muted;
    audio.onplaying = () => {
      if (current !== token) return;
      clearTimeout(timeout);
      status.textContent = 'Audio only · regular video player paused';
    };
    audio.onwaiting = () => {
      if (current !== token) return;
      status.textContent = 'Buffering audio…';
      clearTimeout(timeout);
      timeout = setTimeout(() => failed(), 12_000);
    };
    function failed() {
      if (current === token) stop('Audio could not play. No video fallback.');
    }
    audio.onerror = failed;
    button.setAttribute('aria-pressed', 'true');
    button.textContent = 'Stop audio';
    status.textContent = 'Opening audio-only stream…';
    timeout = setTimeout(failed, 12_000);
    try {
      Promise.resolve(audio.play()).catch(failed);
    } catch {
      failed();
    }
  }
  // ── Listen mode controls ──
  function makePanel() {
    const host = document.createElement('div');
    host.id = ID;
    // Isolate layout and native audio styling from changing YouTube stylesheets.
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host{position:fixed;max-inline-size:calc(100vw - 28px);inset-inline-end:14px;inset-block-end:18px;z-index:3000;color-scheme:dark}
      .card{display:grid;gap:7px;padding:10px 12px;background:#18181df5;color:#f5f3f8;border:1px solid #565361;border-radius:14px;
      box-shadow:0 8px 24px #0005;font:13px/1.4 system-ui,sans-serif;max-inline-size:310px}
      .title{font-size:12px;font-weight:700;letter-spacing:.02em;color:#e8c8ff}
      button{border:1px solid #785d91;border-radius:9px;color:inherit;background:#32213f;padding:7px 12px;min-height:36px;cursor:pointer;font:600 13px system-ui,sans-serif}
      button:hover{background:#4b305e}button:focus-visible{outline:2px solid #e1b1ff;outline-offset:2px}
      button[aria-pressed="true"]{background:#65427d}
      audio{inline-size:min(290px,calc(100vw - 56px));block-size:36px}
      [hidden]{display:none!important}.tip{margin:0;color:#d1c9d5;overflow-wrap:anywhere}
      @media(max-width:550px){:host{inset-block-end:75px}}
    `;
    const card = document.createElement('section');
    card.className = 'card';
    card.setAttribute('aria-label', 'YouTube audio only');
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = 'YouTube · Listen mode';
    button = document.createElement('button');
    button.type = 'button';
    button.title = 'Toggle audio-only playback (Alt+M)';
    button.addEventListener('click', (e) => {
      if (e.isTrusted) toggle();
    });
    audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'none';
    audio.setAttribute('aria-label', 'Audio-only player');
    status = document.createElement('p');
    status.className = 'tip';
    status.setAttribute('role', 'status');
    card.append(title, button, audio, status);
    root.append(style, card);
    return host;
  }
  // ── Navigation, shortcuts, and mount ──
  function reconcile() {
    scheduled = false;
    const id = watchId();
    if (current && current.id !== id) stop();
    if (!id) {
      panel?.remove();
      return;
    }
    if (!panel) {
      panel = makePanel();
      stop('Start audio without switching to video.');
    }
    if (document.body && !panel.isConnected) document.body.append(panel);
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(reconcile);
  }
  function hotkey(e) {
    const target = e.target;
    if (
      !e.isTrusted ||
      e.defaultPrevented ||
      e.isComposing ||
      e.repeat ||
      !e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey ||
      e.key?.toLowerCase() !== 'm' ||
      !watchId() ||
      target?.closest?.('input,textarea,select,[contenteditable],[role="textbox"]')
    )
      return;
    if (!panel) reconcile();
    e.preventDefault();
    toggle();
  }
  function boot() {
    if (window.top !== window || document.getElementById(ID)) return;
    document.addEventListener('play', playerPlay, true);
    document.addEventListener('keydown', hotkey);
    window.addEventListener('yt-navigate-start', () => {
      if (current) stop();
    });
    window.addEventListener('yt-navigate-finish', reconcile);
    window.addEventListener('popstate', reconcile);
    window.addEventListener('pagehide', () => {
      if (current) stop();
      observer.disconnect();
    });
    window.addEventListener('pageshow', () => {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      reconcile();
    });
    observer = new MutationObserver(schedule);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    reconcile();
  }
  boot();
})();
