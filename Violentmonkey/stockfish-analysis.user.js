// ==UserScript==
// @name         Stockfish Analysis
// @namespace    yesko.stockfish.analysis
// @version      1.0.0
// @author       Yesunbileg
// @description  On-demand Stockfish analysis of the standalone Chess.com analysis board.
// @match        https://www.chess.com/analysis
// @match        https://www.chess.com/analysis/
// @grant        GM_xmlhttpRequest
// @connect      stockfish.online
// @inject-into  page
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
  'use strict';
  const isAnalysis = () =>
    location.origin === 'https://www.chess.com' && /^\/analysis\/?$/.test(location.pathname);
  if (!isAnalysis() || !document.body) return;

  // ── Board access and position validation ──
  const boardSelector = 'chess-board, wc-chess-board';
  const uci = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
  const validFen = (value) => {
    if (typeof value !== 'string' || value.length > 120) return false;
    const fields = value.split(' ');
    if (fields.length !== 6) return false;
    const [pieces, turn, castling, ep, half, full] = fields;
    const ranks = pieces.split('/');
    return (
      ranks.length === 8 &&
      ranks.every(
        (rank) =>
          /^[pnbrqkPNBRQK1-8]+$/.test(rank) &&
          [...rank].reduce((n, ch) => n + (Number(ch) || 1), 0) === 8
      ) &&
      /^[wb]$/.test(turn) &&
      /^(?:-|K?Q?k?q?)$/.test(castling) &&
      castling.length > 0 &&
      /^(?:-|[a-h][36])$/.test(ep) &&
      /^\d+$/.test(half) &&
      /^[1-9]\d*$/.test(full)
    );
  };

  function position() {
    if (!isAnalysis()) return null;
    const board = document.querySelector(boardSelector);
    try {
      const game = board?.game;
      const fen = typeof game?.getFEN === 'function' ? game.getFEN() : null;
      return validFen(fen) ? { board, fen } : null;
    } catch {
      return null;
    }
  }

  // ── Analysis controls ──
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const el = (tag, text = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const css = el(
    'style',
    `
    :host { position: fixed; right: .85rem; bottom: .85rem; max-width: calc(100vw - 1.7rem);
      z-index: 100; font: 14px/1.4 system-ui, sans-serif; color: #f8fafc; }
    :host([hidden]) { display: none !important; }
    details { box-sizing: border-box; width: min(21rem, calc(100vw - 1.7rem)); border-radius: 12px;
      background: #17212f; border: 1px solid #435167; box-shadow: 0 6px 24px #0006; }
    summary { cursor: pointer; padding: .7rem .9rem; font-weight: 700; }
    section { padding: 0 .9rem .8rem; }
    .controls { display: flex; gap: .45rem; align-items: center; flex-wrap: wrap; }
    p { margin: .4rem 0; }
    small { color: #d2dceb; display: block; margin: .45rem 0; }
    button, select { border: 1px solid #5d728a; border-radius: 6px; padding: .42rem .6rem;
      background: #27374c; color: inherit; font: inherit; }
    button { cursor: pointer; }
    button:disabled { opacity: .55; cursor: default; }
    .primary { background: #17553b; border-color: #72caa2; }
    :focus-visible { outline: 2px solid #b0f3d4; outline-offset: 2px; }
    .line { overflow-wrap: anywhere; max-height: 8rem; overflow-y: auto; }
  `
  );
  const panel = el('details');
  const content = el('section');
  const depthLabel = el('label', 'Depth ');
  const depth = el('select');
  for (const value of [8, 10, 12, 15]) {
    const opt = el('option', String(value));
    opt.value = String(value);
    depth.append(opt);
  }
  depth.value = '12';
  depthLabel.append(depth);
  const start = el('button', 'Analyze position');
  start.type = 'button';
  start.className = 'primary';
  const cancel = el('button', 'Cancel');
  cancel.type = 'button';
  cancel.hidden = true;
  const status = el('p', 'Ready to analyze.');
  status.setAttribute('role', 'status');
  const move = el('p');
  const score = el('p');
  const line = el('p');
  line.className = 'line';
  const controls = el('div');
  controls.className = 'controls';
  controls.append(depthLabel, start, cancel);
  content.append(
    el('small', 'Analyzing sends only the current position and depth to stockfish.online.'),
    controls,
    status,
    move,
    score,
    line
  );
  panel.append(el('summary', 'Stockfish Analysis'), content);
  shadow.append(css, panel);
  document.body.append(host);

  // ── Request lifecycle and cancellation ──
  let pending = null;
  let displayed = null;
  function clearResult() {
    displayed = null;
    move.textContent = score.textContent = line.textContent = '';
  }
  function busy(value) {
    start.disabled = depth.disabled = value;
    cancel.hidden = !value;
  }
  function same(pos, current = position()) {
    return !!current && pos.board === current.board && pos.fen === current.fen;
  }
  function stop(message) {
    const old = pending;
    pending = null;
    busy(false);
    clearResult();
    status.textContent = message;
    old?.request?.abort();
  }

  // ── Stockfish result validation ──
  function readResult(response) {
    if (!(response?.status >= 200 && response.status < 300)) {
      throw new Error('Stockfish HTTP ' + (response?.status || 0) + '.');
    }
    let data;
    try {
      data = JSON.parse(response.responseText);
    } catch {
      throw new Error('Stockfish returned unreadable data.');
    }
    if (data?.success !== true) throw new Error('Stockfish declined this position.');
    if (typeof data.bestmove !== 'string') throw new Error('Stockfish did not return a move.');
    const words = data.bestmove.trim().split(/\s+/);
    if (words[0] === 'bestmove') words.shift();
    if (words.length === 1 && ['(none)', '0000'].includes(words[0])) return { terminal: true };
    if (
      !uci.test(words[0]) ||
      !(words.length === 1 || (words.length === 3 && words[1] === 'ponder' && uci.test(words[2])))
    ) {
      throw new Error('Stockfish returned an invalid move.');
    }
    const pv =
      typeof data.continuation === 'string' && data.continuation.trim()
        ? data.continuation.trim().split(/\s+/)
        : [];
    if (
      (data.continuation != null && typeof data.continuation !== 'string') ||
      pv.some((m) => !uci.test(m))
    )
      throw new Error('Stockfish returned an invalid line.');
    const number = (x) => {
      if (x == null) return null;
      return typeof x === 'number' || (typeof x === 'string' && /^[+-]?\d+(?:\.\d+)?$/.test(x))
        ? Number(x)
        : NaN;
    };
    const evaluation = number(data.evaluation);
    const mate = number(data.mate);
    if (
      (evaluation !== null && !Number.isFinite(evaluation)) ||
      (mate !== null && !Number.isInteger(mate))
    )
      throw new Error('Stockfish returned an invalid score.');
    return { move: words[0], evaluation, mate, pv };
  }

  function finish(job, result, error) {
    if (pending !== job) return;
    if (!same(job.pos)) {
      stop('Position changed. Analyze again.');
      return;
    }
    pending = null;
    busy(false);
    clearResult();
    if (error) {
      status.textContent = error;
      return;
    }
    displayed = job.pos;
    status.textContent = result.terminal ? 'No legal move.' : 'Analysis complete · Depth ' + job.depth;
    if (result.terminal) return;
    move.textContent = 'Best move: ' + result.move;
    if (result.mate !== null) score.textContent = 'Mate: ' + result.mate;
    else if (result.evaluation !== null)
      score.textContent = 'Evaluation: ' + result.evaluation.toFixed(2);
    if (result.pv.length) line.textContent = 'Line: ' + result.pv.join(' ');
  }

  // ── User actions and route guards ──
  start.addEventListener('click', () => {
    if (pending || !isAnalysis()) return;
    clearResult();
    const pos = position();
    if (!pos) {
      status.textContent = 'The analysis board position is unavailable. Try after the board loads.';
      return;
    }
    if (!['8', '10', '12', '15'].includes(depth.value)) {
      status.textContent = 'Choose a supported depth.';
      return;
    }
    const job = { pos, depth: depth.value };
    const url = new URL('https://stockfish.online/api/s/v2.php');
    url.searchParams.set('fen', pos.fen);
    url.searchParams.set('depth', job.depth);
    url.searchParams.set('mode', 'bestmove');
    pending = job;
    busy(true);
    status.textContent = 'Analyzing…';
    try {
      job.request = GM_xmlhttpRequest({
        method: 'GET',
        url: url.href,
        anonymous: true,
        timeout: 20000,
        onload(response) {
          try {
            finish(job, readResult(response));
          } catch (error) {
            finish(job, null, error.message);
          }
        },
        onerror: () => finish(job, null, 'Could not reach stockfish.online.'),
        ontimeout: () => finish(job, null, 'Stockfish request timed out.'),
        onabort: () => finish(job, null, 'Canceled.')
      });
    } catch {
      finish(job, null, 'Could not start Stockfish request. Check the userscript permissions.');
    }
  });
  cancel.addEventListener('click', () => stop('Canceled.'));

  setInterval(() => {
    const inAnalysis = isAnalysis();
    host.hidden = !inAnalysis;
    if (!inAnalysis) {
      if (pending || displayed) stop('Ready to analyze.');
      return;
    }
    const tracked = pending?.pos || displayed;
    if (tracked && !same(tracked)) stop('Position changed. Analyze again.');
  }, 300);
})();
