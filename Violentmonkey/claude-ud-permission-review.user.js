// ==UserScript==
// @name         Claude UD Permission Review
// @namespace    https://local.universal-developer/
// @version      1.0.0
// @author       Yesunbileg
// @description  Focus the native one-time permission control for a visible UD request. Never approves anything.
// @match        https://claude.ai/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  const instance = Symbol.for('yesko.claude.ud-review');
  if (window[instance]) return;
  window[instance] = true;

  const buttons = 'button,[role="button"]';
  const headings = 'p,h1,h2,h3,h4,[role="heading"]';
  const label = (node) => (node?.innerText || node?.textContent || '').replace(/\s+/g, ' ').trim();
  const request = /^Claude wants to use .{1,160} from (?:UD|Universal Developer HTTP Canary)[.!]?$/i;
  const visible = (node) =>
    node.isConnected &&
    node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility !== 'hidden';
  let hint,
    queued = false;

  // ── Match one actionable native request ──
  function findUnique() {
    if (document.visibilityState === 'hidden') return null;
    const candidates = [];
    for (const once of document.querySelectorAll(buttons)) {
      if (
        label(once) !== 'Allow once' ||
        once.matches(':disabled,[aria-disabled="true"]') ||
        !visible(once)
      )
        continue;
      for (
        let card = once.parentElement, depth = 0;
        card && card !== document.body && depth < 8;
        card = card.parentElement, depth++
      ) {
        if (!visible(card) || label(card).length > 1800) break;
        const titles = [...card.querySelectorAll(headings)].map(label);
        const requests = titles.filter((text) => /^Claude wants to use /i.test(text));
        const controls = [...card.querySelectorAll(buttons)].filter(visible);
        if (requests.length !== 1 || !request.test(requests[0])) continue;
        if (
          controls.filter((control) => label(control) === 'Allow once').length !== 1 ||
          !controls.some((control) => label(control) === 'Deny')
        )
          continue;
        candidates.push(once);
        break;
      }
      if (candidates.length > 1) return null;
    }
    return candidates[0] || null;
  }

  // ── Review button and keyboard focus ──
  function render() {
    if (!findUnique()) {
      hint?.remove();
      hint = null;
      return;
    }
    if (hint?.isConnected) return;
    hint = document.createElement('button');
    hint.id = 'yesko-ud-review';
    hint.type = 'button';
    hint.textContent = 'Review UD request';
    hint.title = 'Jump to Claude’s native permission control. This does not approve the request.';
    Object.assign(hint.style, {
      position: 'fixed',
      insetInlineStart: 'max(1rem, env(safe-area-inset-left))',
      bottom: 'max(1rem, env(safe-area-inset-bottom))',
      zIndex: '10000',
      padding: '.65rem 1rem',
      border: '1px solid #ae8dff',
      borderRadius: '.6rem',
      background: '#201833',
      color: '#fff',
      boxShadow: '0 2px 12px #0006',
      font: '600 .875rem system-ui',
      lineHeight: '1.4',
      cursor: 'pointer'
    });
    hint.addEventListener('click', () => {
      const once = findUnique();
      if (!once) return;
      once.scrollIntoView({ block: 'nearest' });
      once.focus({ preventScroll: true });
    });
    document.body.append(hint);
  }

  // ── DOM lifecycle ──
  function schedule() {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      render();
    }, 100);
  }
  new MutationObserver(schedule).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'aria-hidden']
  });
  document.addEventListener('visibilitychange', schedule);
  schedule();
})();
