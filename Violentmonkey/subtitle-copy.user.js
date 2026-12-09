// ==UserScript==
// @name         YESKO Universal Subtitle Copy Ctrl+C
// @namespace    yesko
// @version      1.0.0
// @author       Yesunbileg
// @description  Copy a visible player caption with Ctrl+C when nothing is selected.
// @match        *://*/*
// @grant        GM_setClipboard
// @run-at       document-start
// ==/UserScript==

(() => {
  'use strict';
  const CAPTION_SELECTORS = [
    '.ytp-caption-segment',
    '.art-subtitle',
    '.jw-text-track-cue',
    '.vjs-text-track-cue',
    '.plyr__captions span',
    '.shaka-text-container span',
    '.mejs__captions-text',
    '.dplayer-subtitle'
  ];
  const clean = (value) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim();

  // ── Caption discovery ──
  function visible(el) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < innerHeight &&
      rect.left < innerWidth &&
      style.visibility === 'visible' &&
      style.display !== 'none' &&
      Number(style.opacity || 1) > 0 &&
      (typeof el.checkVisibility !== 'function' ||
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    );
  }

  function nativeCaption() {
    const videos = [...document.querySelectorAll('video')].filter(visible);
    const withCaptions = videos.filter((video) =>
      [...video.textTracks].some(
        (track) =>
          track.mode === 'showing' &&
          ['captions', 'subtitles'].includes(track.kind) &&
          track.activeCues?.length
      )
    );
    // Never choose arbitrarily between two playing captioned videos.
    if (withCaptions.length !== 1) return '';
    const track = [...withCaptions[0].textTracks].find(
      (track) =>
        track.mode === 'showing' &&
        ['captions', 'subtitles'].includes(track.kind) &&
        track.activeCues?.length
    );
    return [
      ...new Set(
        [...track.activeCues]
          .map((cue) =>
            clean(cue.getCueAsHTML?.()?.textContent ?? String(cue.text ?? '').replace(/<[^>]*>/g, ''))
          )
          .filter(Boolean)
      )
    ].join(' ');
  }

  function playerCaption() {
    for (const selector of CAPTION_SELECTORS) {
      const lines = [
        ...new Set(
          [...document.querySelectorAll(selector)]
            .filter(visible)
            .map((el) => clean(el.innerText))
            .filter(Boolean)
        )
      ];
      if (lines.length) return lines.join(' ');
    }
    return '';
  }

  // ── Clipboard feedback ──
  function showStatus(text, error = false) {
    if (!document.documentElement) return;
    document.getElementById('__yesko_copy_popup__')?.remove();
    const popup = document.createElement('div');
    popup.id = '__yesko_copy_popup__';
    popup.setAttribute('role', 'status');
    popup.setAttribute('aria-live', 'polite');
    popup.textContent = text;
    Object.assign(popup.style, {
      position: 'fixed',
      left: '50%',
      bottom: 'max(76px, env(safe-area-inset-bottom))',
      transform: 'translateX(-50%)',
      zIndex: '2147483647',
      padding: '8px 13px',
      borderRadius: '999px',
      background: error ? '#701d2c' : '#181b22',
      color: '#fff',
      font: '600 13px/1.4 system-ui, sans-serif',
      boxShadow: '0 6px 22px #0005',
      pointerEvents: 'none'
    });
    (document.body || document.documentElement).appendChild(popup);
    setTimeout(() => popup.remove(), error ? 2800 : 1150);
  }

  // ── Native copy and editable-field guards ──
  function editable(el) {
    return (
      ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName) ||
      el?.isContentEditable ||
      el?.getAttribute?.('role') === 'textbox'
    );
  }

  function handleHotkey(event) {
    if (
      !event.isTrusted ||
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      !event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.metaKey ||
      event.code !== 'KeyC'
    )
      return;
    const selection = window.getSelection();
    if (
      (selection && !selection.isCollapsed) ||
      editable(document.activeElement) ||
      (event.composedPath?.() || []).some(editable)
    )
      return;
    const subtitle = nativeCaption() || playerCaption();
    if (!subtitle) return;
    let write;
    try {
      write = GM_setClipboard(subtitle, 'text');
    } catch {
      showStatus('Caption copy failed', true);
      return; // Native copy remains available on a synchronous error.
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    // The legacy Violentmonkey API returns synchronously; support a manager
    // that returns a Promise without retrying through another backend.
    if (write && typeof write.then === 'function') {
      Promise.resolve(write).then(
        () => showStatus('Caption copied'),
        () => showStatus('Caption copy failed', true)
      );
    } else {
      showStatus('Caption copied');
    }
  }

  window.addEventListener('keydown', handleHotkey, true);
})();
