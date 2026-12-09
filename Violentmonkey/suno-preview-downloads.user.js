// ==UserScript==
// @name         Suno Listen & Rank — Download A / B
// @namespace    https://suno.com/
// @version      1.0.0
// @author       Yesunbileg
// @description  Download the currently visible original Opus previews without submitting a vote.
// @match        https://suno.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  const HOST = 'suno-annotation-public.s3.amazonaws.com';
  const ID = 'yesko-suno-preview-downloads';
  let panel,
    buttons,
    status,
    observer,
    generation = 0,
    scheduled = false,
    current = [],
    active;
  // ── Preview URL and container validation ──
  function previewURL(raw) {
    if (!raw) return null;
    let url;
    try {
      url = new URL(raw, location.href);
    } catch {
      return null;
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname !== HOST ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      !/^\/labelmaker\/[a-zA-Z0-9_-]+\.opus$/.test(url.pathname)
    )
      return null;
    return url;
  }
  function isOpus(bytes) {
    if (
      bytes.length < 47 ||
      String.fromCharCode(...bytes.subarray(0, 4)) !== 'OggS' ||
      bytes[4] !== 0 ||
      !(bytes[5] & 2) ||
      bytes[5] & 1
    )
      return false;
    const segments = bytes[26];
    const packet = 27 + segments;
    return (
      segments > 0 &&
      bytes[27] >= 19 &&
      bytes.length >= packet + 19 &&
      String.fromCharCode(...bytes.subarray(packet, packet + 8)) === 'OpusHead'
    );
  }
  // ── Locate the visible A/B pair ──
  function pickCard(letter) {
    const pick = document.querySelector(`button[aria-label="Overall Sound: ${letter}"]`);
    let card = pick?.parentElement;
    // Layout may include wrappers. Never cross into a container with both rating choices.
    for (let i = 0; card && i < 5; i++, card = card.parentElement) {
      if (card.querySelector(`button[aria-label="Overall Sound: ${letter === 'A' ? 'B' : 'A'}"]`))
        break;
      const media = card.querySelectorAll('audio');
      if (
        media.length !== 1 ||
        ![...card.querySelectorAll('p')].some((p) => p.textContent.trim() === `Version ${letter}`)
      )
        continue;
      const node = media[0];
      const url = previewURL(node.getAttribute('src') || node.currentSrc);
      if (!url) return null;
      return { letter, url: url.href, filename: url.pathname.split('/').pop() };
    }
    return null;
  }
  function currentItems() {
    return [pickCard('A'), pickCard('B')];
  }
  function say(message, error = false) {
    if (!status) return;
    if (status.textContent !== message) status.textContent = message;
    status.classList.toggle('error', error);
  }
  function sync() {
    if (!buttons) return;
    for (const [key, button] of Object.entries(buttons)) {
      button.disabled =
        !!active || !(key === 'both' ? current.every(Boolean) : current[key === 'A' ? 0 : 1]);
    }
    panel.setAttribute('aria-busy', String(!!active));
  }
  // ── Fetch, verify, and save previews ──
  async function fetchPreview(item, signal) {
    const response = await fetch(item.url, {
      signal,
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer'
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (
      ![
        'audio/ogg',
        'audio/opus',
        'application/ogg',
        'application/octet-stream',
        'binary/octet-stream'
      ].includes(type)
    ) {
      throw new Error('unexpected file type');
    }
    const blob = await response.blob();
    if (!isOpus(new Uint8Array(await blob.slice(0, 310).arrayBuffer())))
      throw new Error('not an Ogg Opus preview');
    return blob;
  }
  function save(blob, item) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    try {
      anchor.href = url;
      anchor.download = `Suno-Preview-${item.letter}-${item.filename}`;
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
    } finally {
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 45_000);
    }
  }
  async function begin(key) {
    if (active || !onPage()) return;
    const snapshot = currentItems();
    const items = key === 'both' ? snapshot : [snapshot[key === 'A' ? 0 : 1]];
    if (items.some((x) => !x)) {
      reconcile();
      say('The selected preview is no longer available.', true);
      return;
    }
    const controller = new AbortController();
    const job = { generation, controller };
    active = job;
    sync();
    say(`Preparing ${items.map((item) => item.letter).join(' + ')}…`);
    const timeout = setTimeout(() => controller.abort(), 25_000);
    try {
      const settled = await Promise.allSettled(
        items.map((item) => fetchPreview(item, controller.signal))
      );
      if (active !== job || job.generation !== generation || !onPage()) return;
      if (currentItems().some((item, i) => item?.url !== snapshot[i]?.url)) return;
      const started = [],
        failures = [];
      for (const [i, result] of settled.entries()) {
        const item = items[i];
        if (result.status === 'fulfilled') {
          try {
            save(result.value, item);
            started.push(item.letter);
          } catch {
            failures.push(`${item.letter}: download could not start`);
          }
        } else {
          failures.push(
            `${item.letter}: ${controller.signal.aborted ? 'request timed out' : result.reason?.message || 'download failed'}`
          );
        }
      }
      const summary = started.length ? `Download requested: ${started.join(' + ')}.` : '';
      say([summary, ...failures].filter(Boolean).join(' '), failures.length > 0);
    } finally {
      clearTimeout(timeout);
      if (active === job) {
        active = null;
        reconcile();
      }
    }
  }
  // ── Download panel ──
  function createPanel() {
    const host = document.createElement('div');
    host.id = ID;
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .card{display:grid;gap:8px;margin:12px 0;padding:12px;background:#19171f;border:1px solid #514553;border-radius:12px;color:#fff;font:13px/1.45 system-ui,sans-serif}
      .actions{display:flex;gap:6px;flex-wrap:wrap}
      .intro{font-weight:700}.meta{font-weight:400;color:#d5cad6;margin-inline-start:5px}
      button{color:#fff;background:#322533;border:1px solid #765a78;border-radius:9px;padding:7px 12px;min-height:36px;cursor:pointer;font:600 13px system-ui,sans-serif}
      button:hover:not(:disabled){background:#573557}button:disabled{opacity:.52;cursor:not-allowed}button:focus-visible{outline:2px solid #ffc1e9;outline-offset:2px}
      p{margin:0;color:#dfd1e4}.error{color:#ffb4b4}
    `;
    const card = document.createElement('section');
    card.className = 'card';
    card.setAttribute('aria-label', 'Preview downloads');
    const title = document.createElement('span');
    title.className = 'intro';
    title.textContent = 'Preview downloads';
    const meta = document.createElement('span');
    meta.className = 'meta';
    meta.textContent = '· original Opus · no votes';
    title.append(meta);
    const actions = document.createElement('div');
    actions.className = 'actions';
    buttons = {};
    for (const [key, label] of [
      ['A', 'Download A'],
      ['B', 'Download B'],
      ['both', 'Download both']
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', (e) => {
        if (!e.isTrusted) return;
        e.preventDefault();
        e.stopPropagation();
        void begin(key);
      });
      buttons[key] = button;
      actions.append(button);
    }
    status = document.createElement('p');
    status.setAttribute('role', 'status');
    say('Waiting for previews…');
    card.append(title, actions, status);
    root.append(style, card);
    return host;
  }
  // ── Route, observer, and request cleanup ──
  function onPage() {
    return /^\/listen-and-rank\/?$/.test(location.pathname);
  }
  function discard() {
    ++generation;
    active?.controller.abort();
    active = null;
  }
  function reconcile() {
    scheduled = false;
    const marker =
      onPage() && document.querySelector('button[aria-label="Overall Sound: Neither"]')?.parentElement;
    if (!marker) {
      if (panel?.isConnected) {
        discard();
        panel.remove();
        current = [null, null];
      }
      return;
    }
    if (!panel) panel = createPanel();
    if (marker.nextElementSibling !== panel) marker.after(panel);
    const next = currentItems();
    const changed = next.some((item, i) => item?.url !== current[i]?.url);
    current = next;
    if (changed) {
      discard();
      say(
        current.every(Boolean)
          ? 'Choose a preview or download both.'
          : current.some(Boolean)
            ? 'Only one preview is available.'
            : 'Waiting for previews…'
      );
    }
    sync();
  }
  function schedule() {
    if (scheduled || (!onPage() && !panel?.isConnected)) return;
    scheduled = true;
    requestAnimationFrame(reconcile);
  }
  function observe() {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'aria-label']
    });
    reconcile();
  }
  function boot() {
    if (window.top !== window || document.getElementById(ID)) return;
    observer = new MutationObserver(schedule);
    window.addEventListener('popstate', reconcile);
    window.addEventListener('pageshow', observe);
    window.addEventListener('pagehide', () => {
      discard();
      observer.disconnect();
      current = [null, null];
      say('Waiting for previews…');
    });
    document.addEventListener('loadedmetadata', schedule, true);
    observe();
  }
  boot();
})();
