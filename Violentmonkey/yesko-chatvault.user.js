// ==UserScript==
// @name         ChatVault
// @namespace    yesko.chatvault
// @version      1.0.0
// @author       Yesunbileg
// @description  ChatGPT, Dots, Claude, Gemini, DeepSeek, Gemini Notebook chat болон Notebook source-уудыг Markdown/ZIP болгон экспортлох
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @match        https://claude.ai/*
// @match        https://gemini.google.com/*
// @match        https://chat.deepseek.com/*
// @match        https://notebook.google.com/*
// @match        https://notebooklm.google.com/*
// @require      https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js#sha256-acc7e41455a80765b5fd9c7ee1b8078a6d160bbbca455aeae854de65c947d59e
// @noframes
// @grant        none
// @inject-into  content
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__chatVault) return;
  window.__chatVault = true;

  // ==PURE-START==
  const ORIGIN = location.origin;
  const HOST = location.hostname.toLowerCase();
  const BASE_PLATFORM = (() => {
    if (HOST === 'chatgpt.com' || HOST === 'chat.openai.com')
      return {
        id: 'chatgpt',
        name: 'ChatGPT',
        assistant: 'ChatGPT',
        slug: 'chatgpt',
        bulk: true,
        rowQuery: 'a[href*="/c/"]'
      };
    if (HOST === 'claude.ai')
      return {
        id: 'claude',
        name: 'Claude',
        assistant: 'Claude',
        slug: 'claude',
        bulk: true,
        rowQuery: 'a[href*="/chat/"]'
      };
    if (HOST === 'gemini.google.com')
      return {
        id: 'gemini',
        name: 'Gemini',
        assistant: 'Gemini',
        slug: 'gemini',
        bulk: true,
        rowQuery: ''
      };
    if (HOST === 'chat.deepseek.com')
      return {
        id: 'deepseek',
        name: 'DeepSeek',
        assistant: 'DeepSeek',
        slug: 'deepseek',
        bulk: true,
        rowQuery: ''
      };
    if (HOST === 'notebook.google.com' || HOST === 'notebooklm.google.com')
      return {
        id: 'notebook',
        name: 'Gemini Notebook',
        assistant: 'Gemini Notebook',
        slug: 'gemini-notebook',
        bulk: true,
        rowQuery: 'a[href*="/notebook/"]'
      };
    return {
      id: 'unknown',
      name: 'ChatVault',
      assistant: 'Assistant',
      slug: 'chatvault',
      bulk: false,
      rowQuery: ''
    };
  })();
  const DOTS_PLATFORM = {
    id: 'dots',
    name: 'ChatGPT Dots',
    assistant: 'Dot',
    slug: 'dots',
    bulk: true,
    rowQuery: ''
  };
  const PLATFORM = new Proxy(BASE_PLATFORM, {
    get(target, key) {
      return (
        target.id === 'chatgpt' && /^\/dots(?:\/|$)/.test(location.pathname) ? DOTS_PLATFORM : target
      )[key];
    }
  });
  const MAX_ZIP = 500;
  const MAX_ZIP_BYTES = 128 * 1024 * 1024;
  const ROLLING_PART_BYTES = 96 * 1024 * 1024;
  const EXPORTER_VERSION = 'ChatVault 1.0.0';
  const MAX_ATTACHMENT_INLINE = 128 * 1024;
  const MAX_PICKER_RENDER = 200;
  const SEP = '\n\n\n---\n\n\n';
  const HIDDEN = new Set([
    'thoughts',
    'reasoning_recap',
    'model_editable_context',
    'user_editable_context'
  ]);
  const NOISE =
    /^(?:Worked|Thought)\s+for\s+(?:a\s+few\s+seconds?|(?:\d+(?:\.\d+)?\s*(?:ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?)\s*){1,3})\.?$/i;
  const CITE_RE = /\uE200cite(?:\uE202[^\uE200\uE201]*)+\uE201/gu;
  const OLD_CITE_RE = /【\d+†[^】]*】/g;

  const pad = (n) => String(n).padStart(2, '0');

  // ── Dates and Markdown metadata ──
  function fmtTime(sec) {
    if (typeof sec !== 'number' || !isFinite(sec)) return '';
    const d = new Date(sec * 1000);
    if (isNaN(d.getTime())) return '';
    return (
      d.getFullYear() +
      '-' +
      pad(d.getMonth() + 1) +
      '-' +
      pad(d.getDate()) +
      ' ' +
      pad(d.getHours()) +
      ':' +
      pad(d.getMinutes())
    );
  }

  function ymd(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function metaEpoch(v) {
    if (typeof v === 'number' && isFinite(v)) return v > 1e12 ? v / 1000 : v;
    if (typeof v === 'string') {
      const n = Date.parse(v);
      return isNaN(n) ? 0 : n / 1000;
    }
    return 0;
  }
  function yamlString(v) {
    return JSON.stringify(String(v == null ? '' : v));
  }
  function timezoneLabel() {
    const mins = -new Date().getTimezoneOffset();
    const sign = mins >= 0 ? '+' : '-';
    const abs = Math.abs(mins);
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    return 'UTC' + sign + h + (m ? ':' + pad(m) : '');
  }
  function localIso(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return '';
    const d = new Date(sec * 1000);
    if (isNaN(d.getTime())) return '';
    const offset = -d.getTimezoneOffset(),
      sign = offset >= 0 ? '+' : '-';
    return (
      d.getFullYear() +
      '-' +
      pad(d.getMonth() + 1) +
      '-' +
      pad(d.getDate()) +
      'T' +
      pad(d.getHours()) +
      ':' +
      pad(d.getMinutes()) +
      ':' +
      pad(d.getSeconds()) +
      sign +
      pad(Math.floor(Math.abs(offset) / 60)) +
      ':' +
      pad(Math.abs(offset) % 60)
    );
  }
  function timezoneIana() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || timezoneLabel();
    } catch (e) {
      return timezoneLabel();
    }
  }
  function yamlFrontMatter(title, platform, createdSec, lastSec, count, withTimezone, extra) {
    extra = extra || {};
    const rows = [
      '---',
      'title: ' + yamlString(title || 'Chat'),
      'platform: ' + yamlString(platform || 'ChatVault'),
      'created_at: ' + yamlString(localIso(createdSec)),
      'last_message_at: ' + yamlString(localIso(lastSec)),
      'exported_at: ' + yamlString(localIso(Date.now() / 1000))
    ];
    if (withTimezone) rows.push('timezone: ' + yamlString(timezoneIana()));
    rows.push('message_count: ' + Math.max(0, Number(count) || 0));
    for (const key of ['conversation_id', 'source_url', 'project', 'model']) {
      if (extra[key] != null && String(extra[key])) rows.push(key + ': ' + yamlString(extra[key]));
    }
    rows.push('skipped_messages: ' + Math.max(0, Number(extra.skipped_messages) || 0));
    if (extra.skipped_reasons && Object.keys(extra.skipped_reasons).length)
      rows.push('skipped_reasons: ' + yamlString(JSON.stringify(extra.skipped_reasons)));
    rows.push('schema: 2', 'exporter: ' + yamlString(EXPORTER_VERSION), '---');
    return rows.join('\n');
  }

  // Урт өөрчлөгдөхгүй normalize: хайлтад л хэрэглэнэ, текстийг өөрчлөхгүй.
  // ── Text formatting, citations, and math ──
  function lp(s) {
    return s.replace(/[\u00A0\u202F\u2007\u2060]/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-');
  }

  function replaceRef(text, m, rep) {
    if (!m) return text;
    const N = lp(text);
    const M = lp(m);
    let out = '';
    let i = 0;
    let p;
    while ((p = N.indexOf(M, i)) !== -1) {
      const pre = text.slice(i, p);
      const last = (out + pre).slice(-1);
      out += pre + (rep.charAt(0) === '(' && last && !/\s/.test(last) ? ' ' : '') + rep;
      i = p + M.length;
    }
    return out + text.slice(i);
  }

  function srcLabel(s) {
    return String(s.attribution || s.title || s.url || 'Source')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function mdLink(s) {
    const label = srcLabel(s).replace(/[\[\]\\]/g, '\\$&');
    const url = String(s.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return label;
    return '[' + label + '](<' + url.replace(/[<>\n]/g, '') + '>)';
  }

  function dedupe(list) {
    const seen = new Set();
    const out = [];
    for (const s of list) {
      if (!s) continue;
      const k = String(s.url || '').trim() || srcLabel(s);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
    return out;
  }

  function refSources(ref) {
    const out = [];
    for (const it of ref.items || []) {
      out.push(it);
      for (const w of it.supporting_websites || []) out.push(w);
    }
    for (const it of ref.fallback_items || []) out.push(it);
    if (!out.length && (ref.url || ref.title || ref.attribution)) out.push(ref);
    if (!out.length) for (const u of ref.safe_urls || []) out.push({ title: u, url: u });
    return dedupe(out);
  }

  function applyRefs(text, meta, withSources) {
    text = text.replace(/[\uE203\uE204]/g, '');
    const refs = (meta && meta.content_references) || [];
    const inline = refs
      .filter((r) => r && r.type !== 'sources_footnote' && r.matched_text)
      .sort((a, b) => b.matched_text.length - a.matched_text.length);
    for (const ref of inline) {
      const m = ref.matched_text.replace(/[\uE203\uE204]/g, '');
      if (!m) continue;
      const src = refSources(ref);
      let rep = '';
      if (src.length) rep = withSources ? '(' + src.map(mdLink).join(', ') + ')' : '';
      else rep = ref.alt || m;
      text = replaceRef(text, m, rep);
    }
    text = text
      .replace(CITE_RE, '')
      .replace(OLD_CITE_RE, '')
      .replace(/\uE200[^\uE201]*\uE201/gu, '');
    if (withSources) {
      const foot = [];
      for (const r of refs) {
        if (!r || r.type !== 'sources_footnote') continue;
        const list =
          r.sources ||
          r.items ||
          r.fallback_items ||
          (r.safe_urls || []).map((u) => ({ title: u, url: u }));
        foot.push(...list);
      }
      const uniq = dedupe(foot);
      if (uniq.length)
        text =
          text.trimEnd() + '\n\n**Эх сурвалж:**\n\n' + uniq.map((s) => '- ' + mdLink(s)).join('\n');
    }
    return text;
  }

  // \[ \] ба \( \) -г $$ ба $ болгоно. Code хэсгийг хөндөхгүй.
  function mathFix(s) {
    // Preserve arbitrarily long Markdown code fences and multi-backtick inline code.
    const lines = String(s).split('\n');
    let fenceChar = '',
      fenceSize = 0;
    let inline = 0;
    const out = [];
    for (const line of lines) {
      const fm = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (fenceChar) {
        out.push(line);
        const end = line.match(/^ {0,3}(`+|~+)\s*$/);
        if (end && end[1][0] === fenceChar && end[1].length >= fenceSize) {
          fenceChar = '';
          fenceSize = 0;
        }
        continue;
      }
      if (fm) {
        fenceChar = fm[1][0];
        fenceSize = fm[1].length;
        out.push(line);
        continue;
      }
      let transformed = '',
        pos = 0;
      const ticks = /`+/g;
      let hit;
      while ((hit = ticks.exec(line))) {
        const section = line.slice(pos, hit.index);
        transformed += inline
          ? section
          : section
              .replace(/\\\[([\s\S]*?)\\\]/g, (_, x) => '$$' + x + '$$')
              .replace(/\\\(([\s\S]*?)\\\)/g, (_, x) => '$' + x + '$');
        transformed += hit[0];
        if (!inline) inline = hit[0].length;
        else if (inline === hit[0].length) inline = 0;
        pos = ticks.lastIndex;
      }
      const rest = line.slice(pos);
      transformed += inline
        ? rest
        : rest
            .replace(/\\\[([\s\S]*?)\\\]/g, (_, x) => '$$' + x + '$$')
            .replace(/\\\(([\s\S]*?)\\\)/g, (_, x) => '$' + x + '$');
      out.push(transformed);
      // Unterminated inline spans should not corrupt subsequent lines.
      inline = 0;
    }
    return out.join('\n');
  }

  const IMAGE_PER_MAX = 32 * 1024 * 1024;
  const IMAGE_TOTAL_MAX = 128 * 1024 * 1024;
  const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)(?:$|[?#])/i;

  // ── Provider image and attachment descriptors ──
  function imageExt(mime, name, url) {
    const m = String(mime || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    const byMime = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'image/bmp': '.bmp',
      'image/avif': '.avif'
    };
    if (byMime[m]) return byMime[m];
    for (const v of [name, url]) {
      const hit = String(v || '').match(/\.(png|jpe?g|webp|gif|bmp|avif)(?:$|[?#])/i);
      if (hit) return '.' + hit[1].toLowerCase().replace('jpeg', 'jpg');
    }
    return '.img';
  }
  function imageRefKey(x) {
    if (!x) return '';
    const p = String(x.pointer || '');
    if (x.provider === 'chatgpt' && p)
      return 'chatgpt:' + p.replace(/^(?:file-service|sediment):\/\//i, '');
    return String(p || x.url || x.data || '') || [x.provider, x.name, x.mime].join('|');
  }
  function dedupeImages(items) {
    const out = [],
      byKey = new Map();
    for (const x0 of items || []) {
      if (!x0) continue;
      const k = imageRefKey(x0);
      if (!k) continue;
      const prev = byKey.get(k);
      if (prev) {
        if ((!prev.name || prev.name === 'image' || prev.name === 'generated-image') && x0.name)
          prev.name = x0.name;
        if (!prev.mime && x0.mime) prev.mime = x0.mime;
        if (!prev.size && x0.size) prev.size = x0.size;
        if (!prev.url && x0.url) prev.url = x0.url;
        if (!prev.data && x0.data) prev.data = x0.data;
        continue;
      }
      const x = Object.assign({}, x0);
      byKey.set(k, x);
      out.push(x);
    }
    return out;
  }
  function imageDescriptor(provider, o) {
    o = o || {};
    const pointer = typeof o.pointer === 'string' ? o.pointer : '';
    const url = typeof o.url === 'string' ? o.url : '';
    const data = typeof o.data === 'string' ? o.data : '';
    if (!pointer && !url && !data) return null;
    return {
      provider,
      pointer,
      url,
      data,
      name: String(o.name || 'image').trim() || 'image',
      mime: String(o.mime || '')
        .trim()
        .toLowerCase(),
      size: Number(o.size) || 0
    };
  }
  function looksImage(name, mime, url, kind) {
    return (
      /^image\//i.test(String(mime || '')) ||
      String(kind || '').toLowerCase() === 'image' ||
      IMAGE_EXT_RE.test(String(name || '')) ||
      IMAGE_EXT_RE.test(String(url || '')) ||
      /^data:image\//i.test(String(url || ''))
    );
  }
  function collectProviderImages(node, provider, out, depth, inheritedName) {
    out = out || [];
    depth = depth == null ? 0 : depth;
    if (depth > 10 || node == null) return out;
    if (typeof node === 'string') return out;
    if (Array.isArray(node)) {
      for (const x of node) collectProviderImages(x, provider, out, depth + 1, inheritedName);
      return out;
    }
    if (typeof node !== 'object') return out;

    const name = node.file_name || node.filename || node.name || inheritedName || '';
    const mime =
      node.mime_type || node.media_type || node.mime || (node.source && node.source.media_type) || '';
    const kind = node.file_kind || node.kind || node.type || '';
    if (
      node.source &&
      node.source.type === 'base64' &&
      /^image\//i.test(String(node.source.media_type || '')) &&
      node.source.data
    ) {
      const d = imageDescriptor(provider, {
        data: 'data:' + node.source.media_type + ';base64,' + node.source.data,
        name: name || 'image',
        mime: node.source.media_type
      });
      if (d) out.push(d);
    }

    const candidates = [
      node.preview_url,
      node.image_url,
      node.download_url,
      node.preview_asset && node.preview_asset.url,
      node.thumbnail_asset && node.thumbnail_asset.url,
      node.image && node.image.preview_url,
      node.image && node.image.url
    ].filter((x) => typeof x === 'string' && x);
    // Each provider object is one logical image; prefer original/preview over thumbnail.
    if (candidates.length && looksImage(name, mime, candidates[0], kind)) {
      const d = imageDescriptor(provider, {
        url: candidates[0],
        name: name || 'image',
        mime,
        size: node.size_bytes || node.file_size
      });
      if (d) out.push(d);
    }
    for (const [k, v] of Object.entries(node)) {
      if (['source', 'preview_asset', 'thumbnail_asset', 'image'].includes(k)) continue;
      if (v && (Array.isArray(v) || typeof v === 'object'))
        collectProviderImages(v, provider, out, depth + 1, name);
    }
    return out;
  }
  function geminiImages(node, out, depth) {
    out = out || [];
    depth = depth == null ? 0 : depth;
    if (depth > 14 || !Array.isArray(node)) return dedupeImages(out);
    const url = typeof node[3] === 'string' ? node[3] : '';
    const mime = typeof node[11] === 'string' ? node[11] : '';
    if (/^https?:\/\/[^/]*googleusercontent\.com\//i.test(url) && /^image\//i.test(mime)) {
      const d = imageDescriptor('gemini', { url, name: 'gemini-image', mime });
      if (d) out.push(d);
    }
    for (const child of node) if (Array.isArray(child)) geminiImages(child, out, depth + 1);
    return dedupeImages(out);
  }
  function imageNameSet(images) {
    return new Set((images || []).map((x) => String((x && x.name) || '').trim()).filter(Boolean));
  }
  function chatGptImages(msg) {
    const out = [];
    const c = (msg && msg.content) || {};
    for (const p of c.parts || []) {
      if (!p || typeof p !== 'object') continue;
      if (p.content_type === 'image_asset_pointer' && p.asset_pointer) {
        const d = imageDescriptor('chatgpt', {
          pointer: p.asset_pointer,
          name: p.file_name || p.name || (msg.metadata && msg.metadata.image_gen_title) || 'image',
          mime: p.mime_type || p.media_type || '',
          size: p.size_bytes
        });
        if (d) out.push(d);
      }
    }
    const ms =
      (msg &&
        msg.metadata &&
        msg.metadata.aggregate_result &&
        msg.metadata.aggregate_result.messages) ||
      [];
    for (const m of ms) {
      if (!m || m.message_type !== 'image' || !m.image_url) continue;
      const src = String(m.image_url);
      const d = imageDescriptor('chatgpt', {
        pointer: /^(?:file-service|sediment):\/\//i.test(src) ? src : '',
        url: /^(?:https?:|data:|\/)/i.test(src) ? src : '',
        name: m.file_name || m.name || 'generated-image',
        mime: m.mime_type || ''
      });
      if (d) out.push(d);
    }
    for (const a of (msg && msg.metadata && msg.metadata.attachments) || []) {
      const mime = (a && (a.mime_type || a.media_type)) || '';
      if (!/^image\//i.test(mime)) continue;
      const fid = a.id || a.file_id || a.file_uuid;
      const d = imageDescriptor('chatgpt', {
        pointer: fid
          ? /^(?:file-service|sediment):\/\//i.test(String(fid))
            ? String(fid)
            : 'file-service://' + fid
          : '',
        url: a.url || a.download_url || '',
        name: a.name || a.file_name || 'image',
        mime,
        size: a.size || a.size_bytes
      });
      if (d) out.push(d);
    }
    return dedupeImages(out);
  }
  function imagePlaceholderList(images, o) {
    if (!o) return '';
    const rows = [];
    const used = null; // Each message retains its own reference; binary deduplication is separate.
    for (const img of dedupeImages(images)) {
      const key = imageRefKey(img);
      if (used && used.has(key)) continue;
      const tok =
        o.images === 'none'
          ? '> [Зураг: ' + String(img.name || 'image').replace(/[\r\n\]]/g, ' ') + ']'
          : o._imageTokens && o._imageTokens.get(key);
      if (tok) {
        rows.push(tok);
        if (used) used.add(key);
      }
    }
    return rows.join('\n');
  }
  function chatGptContent(msg, o) {
    const c = (msg && msg.content) || {};
    const rows = [];
    const inlineImageKeys = new Set();
    if (c.content_type === 'multimodal_text') {
      for (const p of c.parts || []) {
        if (typeof p === 'string') {
          if (p) rows.push(p);
          continue;
        }
        if (!p || typeof p !== 'object') continue;
        if (['audio_transcription', 'text'].includes(p.content_type)) {
          if (typeof p.text === 'string') rows.push(p.text);
          continue;
        }
        if (p.content_type === 'image_asset_pointer' && p.asset_pointer) {
          const d = imageDescriptor('chatgpt', {
            pointer: p.asset_pointer,
            name: p.file_name || p.name || (msg.metadata && msg.metadata.image_gen_title) || 'image',
            mime: p.mime_type || p.media_type || '',
            size: p.size_bytes
          });
          const tok = d ? imagePlaceholderList([d], o) : '';
          if (tok && !inlineImageKeys.has(imageRefKey(d))) {
            rows.push(tok);
            inlineImageKeys.add(imageRefKey(d));
          }
        }
      }
    } else {
      const text = textOf(msg).trim();
      if (text) rows.push(text);
    }
    if (
      !rows.length &&
      ['text', 'multimodal_text'].includes(c.content_type) &&
      typeof c.text === 'string'
    )
      rows.push(c.text);
    const rest = imagePlaceholderList(
      chatGptImages(msg).filter((x) => !inlineImageKeys.has(imageRefKey(x))),
      o
    );
    if (rest) rows.push(rest);
    return rows.filter(Boolean).join('\n\n').trim();
  }

  function imgCount(msg) {
    const c = msg.content || {};
    if (c.content_type === 'execution_output') {
      const ms =
        (msg.metadata && msg.metadata.aggregate_result && msg.metadata.aggregate_result.messages) || [];
      return ms.filter((m) => m && m.message_type === 'image' && m.image_url).length;
    }
    if (c.content_type === 'multimodal_text') {
      return (c.parts || []).filter(
        (p) => p && typeof p === 'object' && p.content_type === 'image_asset_pointer'
      ).length;
    }
    return 0;
  }

  function textOf(msg) {
    const c = msg.content || {};
    const allowed = ['text', 'multimodal_text'];
    if (!allowed.includes(c.content_type)) return '';
    const parts = Array.isArray(c.parts) ? c.parts : [];
    const rows = parts
      .map((p) => {
        if (typeof p === 'string') return p;
        if (p && ['text', 'audio_transcription'].includes(p.content_type) && typeof p.text === 'string')
          return p.text;
        return '';
      })
      .filter(Boolean);
    return rows.length ? rows.join('\n') : typeof c.text === 'string' ? c.text : '';
  }

  function gptAttachments(msg) {
    return ((msg.metadata && msg.metadata.attachments) || [])
      .filter(
        (a) => a && (a.name || a.file_name) && !/^image\//i.test(a.mime_type || a.media_type || '')
      )
      .map((a) => ({
        name: String(a.name || a.file_name),
        id: a.id || a.file_id || a.file_uuid || '',
        url: a.download_url || a.url || '',
        mime: a.mime_type || a.media_type || '',
        size: Number(a.size_bytes || a.size) || 0,
        text: typeof a.extracted_content === 'string' ? a.extracted_content : null
      }));
  }
  function attachmentRows(owner, names, o) {
    const map = o._attachmentRows && o._attachmentRows.get(owner);
    return names.map((name, i) => (map && map[i] ? map[i] : 'Хавсралт: ' + name)).join('\n\n');
  }

  function canvasActionText(msg) {
    const c = (msg && msg.content) || {};
    const command = String(msg.recipient || 'canmore').replace(/^canmore\./, '');
    const raw =
      typeof c.text === 'string'
        ? c.text
        : Array.isArray(c.parts)
          ? c.parts.filter((x) => typeof x === 'string').join('\n')
          : '';
    if (!raw) return '> [Canvas: ' + command + ' · агуулга API-д байхгүй]';
    // Store the tool input verbatim for auditability, even when it is JSON or a patch.
    if (new Blob([raw]).size > 1024 * 1024)
      return '> [Canvas: ' + command + ' · 1MB cap-аас том тул алгассан]';
    return '> [Canvas: ' + command + ']\n\n' + fenceText(raw, raw.trim().startsWith('{') ? 'json' : '');
  }
  function classify(msg) {
    if (!msg || !msg.content || !msg.author) return null;
    const role = msg.author.role;
    const ct = msg.content.content_type;
    const md = msg.metadata || {};
    if (role === 'system' || HIDDEN.has(ct) || md.is_visually_hidden_from_conversation) return null;
    if (role === 'assistant' && /^canmore\./.test(String(msg.recipient || ''))) return 'canvas';
    if (msg.recipient && msg.recipient !== 'all') return null;
    if (role === 'user') return 'user';
    if (role === 'assistant') {
      if (md.is_thinking_preamble_message) return null;
      if (typeof md.reasoning_title === 'string' && md.reasoning_title.trim()) return null;
      return 'assistant';
    }
    if (role === 'tool') return imgCount(msg) > 0 ? 'tool' : null;
    return null;
  }

  // ── Visible conversation branch and transcript rendering ──
  function branchNodes(conv) {
    const m = conv.mapping || {};
    let cur = conv.current_node;
    if (!cur) {
      const leaves = Object.values(m).filter((n) => !n.children || !n.children.length);
      if (leaves.length !== 1) throw new Error('Active chat branch тодорхойгүй.');
      cur = leaves[0].id;
    }
    const out = [];
    const seen = new Set();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const n = m[cur];
      if (!n) throw new Error('Chat branch parent олдсонгүй.');
      out.push(n);
      cur = n.parent;
    }
    if (cur && seen.has(cur)) throw new Error('Chat branch cycle.');
    return out.reverse();
  }

  // Reconcile only explicitly rendered user/assistant IDs. Never export hidden nodes,
  // internal tool calls, or infer a branch from timestamp alone.
  function renderedBranchCheck(conv, rendered) {
    const mapping = conv.mapping || {};
    const active = branchNodes(conv);
    const index = new Map();
    for (const [key, node] of Object.entries(mapping)) {
      const msg = node && node.message;
      if (!['user', 'assistant'].includes(classify(msg))) continue;
      for (const id of new Set([key, msg.id].filter(Boolean))) {
        if (index.has(id) && index.get(id) !== key) index.set(id, null);
        else if (!index.has(id)) index.set(id, key);
      }
    }
    const keysOf = (row) => [
      ...new Set(
        (row.ids || [row.id])
          .map((id) => index.get(id))
          .filter((key) => key && classify(mapping[key].message) === row.role)
      )
    ];
    // A rendered response can group multiple API message IDs, including hidden nodes.
    const activeObjects = new Set(active);
    const known = [...new Set(rendered.flatMap(keysOf))];
    let recovered = false;
    if (known.length >= 2 && known.some((k) => !activeObjects.has(mapping[k]))) {
      const candidate = known[known.length - 1];
      try {
        const chain = branchNodes({ ...conv, current_node: candidate });
        const positions = new Map(chain.map((n, i) => [n, i]));
        // Do not replace a longer active branch with an unrelated or shorter one.
        const allInOrder = known.every(
          (k, i) =>
            positions.has(mapping[k]) &&
            (!i || positions.get(mapping[k]) > positions.get(mapping[known[i - 1]]))
        );
        if (allInOrder && chain.length > active.length && active.every((n, i) => chain[i] === n)) {
          conv.current_node = candidate;
          recovered = true;
        }
      } catch (_) {
        /* preserve original branch and report mismatch */
      }
    }
    const selected = new Set(branchNodes(conv));
    const missing = rendered.filter((r) => {
      const keys = keysOf(r);
      if (!keys.length || keys.some((key) => !selected.has(mapping[key]))) return true;
      return !keys.some((key) => {
        const msg = mapping[key].message;
        const text = textOf(msg).trim();
        return (text && !NOISE.test(text)) || gptAttachments(msg).length || chatGptImages(msg).length;
      });
    });
    return {
      recovered,
      missing,
      renderedCount: rendered.length,
      matched: rendered.length - missing.length
    };
  }

  function renderedChatMessages() {
    if (PLATFORM.id !== 'chatgpt') return [];
    const rows = [],
      seen = new Set();
    for (const el of document.querySelectorAll(
      'main [data-message-author-role][data-message-id], main [data-chatgpt-search-message-ids]'
    )) {
      const modern = el.hasAttribute('data-chatgpt-search-message-ids');
      const role = modern
        ? el.hasAttribute('data-chatgpt-assistant-response')
          ? 'assistant'
          : el.querySelector('[data-user-message-bubble]')
            ? 'user'
            : ''
        : el.getAttribute('data-message-author-role');
      const ids = (
        modern
          ? el.getAttribute('data-chatgpt-search-message-ids')
          : el.getAttribute('data-message-id') || ''
      )
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (!ids.length || ids.every((id) => seen.has(id)) || !['user', 'assistant'].includes(role))
        continue;
      if (!el.getClientRects().length || el.closest('[hidden],[aria-hidden="true"]')) continue;
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const body =
        modern && role === 'assistant'
          ? el.querySelector('[data-response-body]')
          : el.querySelector('.markdown,.whitespace-pre-wrap') || el;
      const text = String(body?.innerText || '').trim();
      if (!text) continue;
      rows.push({ id: ids.join(' '), ids, role, text });
      ids.forEach((id) => seen.add(id));
    }
    return rows;
  }

  function skippedGpt(conv) {
    const counts = {};
    for (const n of branchNodes(conv)) {
      const m = n && n.message;
      if (!m || !m.content || !m.author) continue;
      const role = m.author.role,
        ct = m.content.content_type || 'unknown';
      if (
        role === 'system' ||
        HIDDEN.has(ct) ||
        (m.metadata && m.metadata.is_visually_hidden_from_conversation)
      )
        continue;
      if (classify(m)) {
        if (
          !['text', 'multimodal_text', 'execution_output'].includes(ct) &&
          !/^canmore\./.test(String(m.recipient || ''))
        )
          counts['unknown_content:' + ct] = (counts['unknown_content:' + ct] || 0) + 1;
        continue;
      }
      const kind = String(m.recipient || '').startsWith('canmore.')
        ? 'canvas'
        : m.recipient && m.recipient !== 'all'
          ? 'tool_call'
          : role === 'tool'
            ? 'tool'
            : 'other';
      counts[kind] = (counts[kind] || 0) + 1;
    }
    return counts;
  }
  function buildTimeline(conv, o) {
    const groups = [];
    let cur = null;
    const flush = () => {
      if (cur && cur.parts.length)
        groups.push({ who: cur.who, time: cur.time, text: cur.parts.join('\n\n') });
      cur = null;
    };
    for (const node of branchNodes(conv)) {
      const msg = node && node.message;
      const kind = classify(msg);
      if (!kind) continue;
      const time = fmtTime(msg.create_time);
      if (kind === 'canvas') {
        flush();
        groups.push({ who: 'Canvas', time, text: canvasActionText(msg) });
        continue;
      }
      if (kind === 'user') {
        let text = chatGptContent(msg, o);
        const att = gptAttachments(msg).map((a) => a.name);
        if (att.length) text += (text ? '\n\n' : '') + attachmentRows(msg, att, o);
        if (!text) continue;
        flush();
        groups.push({ who: 'Та', time, text });
        continue;
      }
      let text = chatGptContent(msg, o);
      if (kind === 'assistant') {
        const att = gptAttachments(msg).map((a) => a.name);
        if (att.length) text += (text ? '\n\n' : '') + attachmentRows(msg, att, o);
      }
      if (kind === 'tool') {
        if (!text) continue;
      } else {
        if (text && !NOISE.test(text)) text = applyRefs(mathFix(text), msg.metadata, o.sources);
        else text = '';
        if (!text) {
          flush();
          continue;
        } // Do not merge replies across non-visible assistant nodes.
      }
      if (!cur) cur = { who: 'ChatGPT', time, parts: [] };
      cur.parts.push(text);
    }
    flush();
    return groups;
  }

  function buildMarkdown(conv, o) {
    const groups = buildTimeline(conv, o);
    const title = String(conv.title || 'ChatGPT chat')
      .replace(/\s+/g, ' ')
      .trim();
    const times = [];
    for (const node of branchNodes(conv)) {
      const msg = node && node.message;
      if (!classify(msg)) continue;
      const t = metaEpoch(msg && msg.create_time);
      if (t > 0) times.push(t);
    }
    const created = metaEpoch(conv && conv.create_time) || (times.length ? Math.min(...times) : 0);
    const last = times.length ? Math.max(...times) : created;
    const skips = skippedGpt(conv);
    const head = yamlFrontMatter(title, PLATFORM.name, created, last, groups.length, o.timezone, {
      conversation_id: conv.id,
      source_url: ORIGIN + '/c/' + conv.id,
      project: conv._cvProjectTitle,
      model: conv.model || conv.default_model_slug,
      skipped_messages: Object.values(skips).reduce((a, b) => a + b, 0),
      skipped_reasons: skips
    });
    const body = groups.map(
      (g) => '### ' + g.who + (o.time && g.time ? ' · ' + g.time : '') + '\n\n' + g.text
    );
    return head + '\n\n' + body.join('\n\n') + '\n';
  }

  // ── Archive filenames and ZIP assembly ──
  function sanitizeName(s) {
    let t = String(s || '')
      .replace(/[\/\\?%*:|"<>\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, '-');
    t = Array.from(t)
      .slice(0, 60)
      .join('')
      .replace(/^[.\-]+|[.\- ]+$/g, '');
    return t || 'chat';
  }

  function fileName(conv) {
    const d = new Date((conv.create_time || Date.now() / 1000) * 1000);
    return (
      ymd(d) +
      '_' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      '_' +
      sanitizeName(conv.title) +
      '-' +
      sanitizeName(String(conv.id || 'no-id').slice(-8)) +
      '.md'
    );
  }

  async function makeZips(files, stamp) {
    const chunks = [];
    let cur = [],
      curBytes = 0;
    for (const f of files) {
      const bytes =
        new Blob([f.md || '']).size +
        (f.assets || []).reduce((n, a) => n + ((a.blob && a.blob.size) || 0), 0);
      if (cur.length && (cur.length >= MAX_ZIP || curBytes + bytes > MAX_ZIP_BYTES)) {
        chunks.push(cur);
        cur = [];
        curBytes = 0;
      }
      cur.push(f);
      curBytes += bytes;
    }
    if (cur.length) chunks.push(cur);
    const out = [];
    for (let i = 0; i < chunks.length; i++) {
      const zip = new JSZip();
      const used = new Set();
      const manifestFiles = new Map();
      for (const f of chunks[i]) {
        let n = f.name;
        let serial = 1;
        while (used.has(n)) n = f.name.replace(/\.md$/, ' (' + ++serial + ').md');
        used.add(n);
        manifestFiles.set(f, n);
        zip.file(n, f.md);
        for (const a of f.assets || [])
          zip.file(a.path, a.blob, { binary: true, compression: 'STORE' });
      }
      zip.file(
        'manifest.json',
        JSON.stringify(
          {
            schema: 2,
            exporter: EXPORTER_VERSION,
            exported_at: new Date().toISOString(),
            download_verified: false,
            conversations: chunks[i].map((f) => ({
              id: f.id,
              title: f.title || f.name,
              file: manifestFiles.get(f),
              message_count: f.messageCount || 0,
              skipped_messages: f.skippedMessages || 0,
              image_count: f.imageCount || 0,
              image_failed: f.imageFailed || 0,
              status: f.status,
              warnings: f.warnings || [],
              updated_at: f.updated || null
            }))
          },
          null,
          2
        )
      );
      const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      });
      const suffix = chunks.length > 1 ? '_part-' + pad(i + 1) + '-of-' + pad(chunks.length) : '';
      out.push({
        name:
          PLATFORM.slug +
          '-export_' +
          stamp +
          '_' +
          files.length +
          '-' +
          (PLATFORM.id === 'notebook' ? 'notebook' : 'chat') +
          suffix +
          '.zip',
        blob
      });
    }
    return out;
  }
  async function makeSingleChatZip(mdName, prepared) {
    const zip = new JSZip();
    zip.file(mdName, prepared.md);
    for (const a of prepared.assets || [])
      zip.file(a.path, a.blob, { binary: true, compression: 'STORE' });
    zip.file(
      'manifest.json',
      JSON.stringify(
        {
          exporter: EXPORTER_VERSION,
          status: prepared.status,
          warnings: prepared.warnings,
          download_verified: false
        },
        null,
        2
      )
    );
    const blob = await zip.generateAsync({
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });
    return { name: mdName.replace(/\.md$/i, '') + '.zip', blob };
  }
  // ==PURE-END==

  /* ---------- Сүлжээ / site adapters ---------- */

  class HttpError extends Error {
    constructor(status, msg) {
      super(msg || 'HTTP ' + status);
      this.status = status;
    }
  }
  class RateLimitError extends Error {
    constructor(h) {
      super('429');
      const s = parseInt(h, 10);
      this.retryAfterMs = isFinite(s) && s > 0 ? s * 1000 : 30000;
    }
  }

  // AbortSignal.any combines user cancellation and hard request timeout.
  // ── Request timeouts, retries, and cancellation ──
  function requestSignal(ctl, ms = 60000) {
    const signals = [];
    if (ctl && ctl.signal) signals.push(ctl.signal);
    if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout)
      signals.push(AbortSignal.timeout(ms));
    return signals.length > 1 && AbortSignal.any ? AbortSignal.any(signals) : signals[0] || undefined;
  }
  function newCtl(onWait) {
    const abort = new AbortController();
    let cancelled = false;
    return {
      get cancelled() {
        return cancelled;
      },
      signal: abort.signal,
      onWait,
      cancel() {
        cancelled = true;
        abort.abort();
      }
    };
  }
  let swk = null;
  let swFail = false;
  let swId = 0;
  const swPending = new Map();
  function getWorker() {
    if (swFail) return null;
    if (swk) return swk;
    try {
      const url = URL.createObjectURL(
        new Blob(['onmessage=function(e){setTimeout(function(){postMessage(e.data)},e.data.ms)}'], {
          type: 'text/javascript'
        })
      );
      swk = new Worker(url);
      URL.revokeObjectURL(url);
      swk.onmessage = (e) => {
        const r = swPending.get(e.data.id);
        if (r) {
          swPending.delete(e.data.id);
          r();
        }
      };
      swk.onerror = () => {
        swFail = true;
        swk = null;
        swPending.forEach((r) => r());
        swPending.clear();
      };
      return swk;
    } catch (e) {
      swFail = true;
      return null;
    }
  }
  function sleep(ms) {
    if (ms <= 0) return Promise.resolve();
    const w = getWorker();
    if (!w) return new Promise((r) => setTimeout(r, ms));
    const viaWorker = new Promise((r) => {
      const id = ++swId;
      swPending.set(id, r);
      w.postMessage({ id, ms });
    });
    const safety = new Promise((r) => setTimeout(r, ms + 5000));
    return Promise.race([viaWorker, safety]);
  }
  async function countdown(ms, ctl) {
    const end = Date.now() + ms;
    for (;;) {
      const left = end - Date.now();
      if (left <= 0 || (ctl && ctl.cancelled)) break;
      if (ctl && ctl.onWait) ctl.onWait(Math.ceil(left / 1000));
      await sleep(Math.min(1000, left));
    }
    if (ctl && ctl.onWait) ctl.onWait(0);
  }
  async function withRetry(fn, ctl) {
    let tries = 0,
      pauses = 0;
    for (;;) {
      if (ctl && ctl.cancelled) throw new Error('cancelled');
      try {
        return await fn();
      } catch (e) {
        if (ctl && ctl.cancelled) throw e;
        if (e instanceof RateLimitError) {
          if (++pauses > 5) throw new Error('429 retry 5 удаа хэтэрлээ. Дараа дахин оролдоно уу.');
          const ms = Math.min(
            300000,
            Math.max(e.retryAfterMs, Math.min(300000, 60000 * Math.pow(2, pauses - 1)))
          );
          await countdown(ms, ctl);
          continue;
        }
        if (e instanceof HttpError && [400, 401, 403, 404].includes(e.status)) throw e;
        if (++tries > 3) throw e;
        await sleep(400 * Math.pow(2, tries));
      }
    }
  }
  function errText(e) {
    if (e instanceof HttpError) {
      if (e.status === 401 || e.status === 403)
        return 'Нэвтрэх эрх алдагдсан (HTTP ' + e.status + '). Хуудсаа refresh хийнэ үү.';
      if (e.status === 404) return 'Chat олдсонгүй (404)';
      return (
        (e.message && e.message !== 'HTTP ' + e.status ? e.message + ' · ' : '') + 'HTTP ' + e.status
      );
    }
    if (e && (e.name === 'AbortError' || e.name === 'TimeoutError'))
      return 'Хүсэлт цуцлагдсан эсвэл 60 секундийн timeout болсон.';
    return (e && e.message) || String(e);
  }
  // ── ChatGPT adapter ──
  function cookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
    return m ? m[1] : '';
  }
  function epoch(v) {
    if (Array.isArray(v) && typeof v[0] === 'number')
      return v[0] + (typeof v[1] === 'number' ? v[1] / 1e9 : 0);
    return metaEpoch(v);
  }

  /* ChatGPT */
  const GPT_BASE = ORIGIN + '/backend-api';
  let tokenP = null;
  function getToken() {
    if (!tokenP) {
      tokenP = fetch('/api/auth/session', {
        credentials: 'include',
        redirect: 'error',
        signal: requestSignal(null)
      })
        .then((r) => {
          if (!r.ok) throw new HttpError(r.status, 'session');
          return r.json();
        })
        .then((j) => {
          if (!j || !j.accessToken) throw new HttpError(401, 'Нэвтрээгүй байна');
          return j.accessToken;
        })
        .catch((e) => {
          tokenP = null;
          throw e;
        });
    }
    return tokenP;
  }
  let accP = null,
    accWorkspace = '';
  function getAccountId() {
    const ws = cookie('_account');
    if (!ws) {
      accP = null;
      accWorkspace = '';
      return Promise.resolve(null);
    }
    if (accWorkspace !== ws) {
      accP = null;
      accWorkspace = ws;
    }
    if (!accP)
      accP = (async () => {
        try {
          const token = await getToken();
          const r = await fetch(GPT_BASE + '/accounts/check/v4-2023-04-27', {
            headers: { Authorization: 'Bearer ' + token },
            redirect: 'error',
            signal: requestSignal(null)
          });
          if (!r.ok) return null;
          const j = await r.json();
          const a = j.accounts && j.accounts[ws];
          return (a && a.account && a.account.account_id) || null;
        } catch (e) {
          return null;
        }
      })();
    return accP;
  }
  async function gptAuthHeaders() {
    if (!['https://chatgpt.com', 'https://chat.openai.com'].includes(location.origin)) {
      throw new Error('ChatGPT authorization origin mismatch.');
    }
    const token = await getToken();
    const acc = await getAccountId();
    const headers = { Authorization: 'Bearer ' + token };
    if (acc) headers['Chatgpt-Account-Id'] = acc;
    return headers;
  }
  async function gptApi(path, retry401, ctl) {
    const headers = await gptAuthHeaders();
    const res = await fetch(GPT_BASE + path, {
      headers,
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: requestSignal(ctl)
    });
    if (res.status === 401 && retry401 !== false) {
      tokenP = null;
      accP = null;
      return gptApi(path, false, ctl);
    }
    if (res.status === 429) throw new RateLimitError(res.headers.get('Retry-After'));
    if (!res.ok) throw new HttpError(res.status, res.statusText);
    return res.json();
  }
  const gptRetry = (path, ctl) => withRetry(() => gptApi(path, undefined, ctl), ctl);
  async function gptFetch(id, ctl) {
    const conv = await gptRetry('/conversation/' + encodeURIComponent(id), ctl);
    conv.id = id;
    return conv;
  }
  function gptProjectTitle(it, g) {
    const vals = [
      g && g.display && (g.display.name || g.display.title),
      g && (g.name || g.title || g.short_name),
      it && it.display && (it.display.name || it.display.title),
      it && (it.name || it.title),
      it && it.gizmo && it.gizmo.display && (it.gizmo.display.name || it.gizmo.display.title)
    ];
    for (const v of vals) if (typeof v === 'string' && v.trim()) return v.trim();
    return 'Project';
  }
  async function gptList(map) {
    const limit = 100;
    async function pass(archived) {
      let offset = 0,
        completed = false;
      for (let n = 0; n < 100; n++) {
        const path =
          '/conversations?offset=' + offset + '&limit=' + limit + (archived ? '&is_archived=true' : '');
        const r = await gptRetry(path);
        const items = (r && r.items) || [];
        for (const it of items) if (it && it.id) map.set(it.id, it);
        offset += items.length;
        if (!items.length || (r.total != null ? offset >= r.total : items.length < limit)) {
          completed = true;
          break;
        }
      }
      if (!completed) throw new Error('ChatGPT conversation catalog 100-page limit reached.');
    }
    await pass(false);
    try {
      await pass(true);
    } catch (e) {
      catalogWarn('Archived chats баталгаажаагүй: ' + errText(e));
    }
    try {
      const projects = new Map();
      let cursor = null;
      const seen = new Set();
      for (let n = 0; n < 20; n++) {
        const q = new URLSearchParams({ conversations_per_gizmo: '0' });
        if (cursor != null) q.set('cursor', cursor);
        const r = await gptRetry('/gizmos/snorlax/sidebar?' + q);
        for (const it of (r && r.items) || []) {
          const g = it && it.gizmo && it.gizmo.gizmo;
          if (g && g.id) projects.set(String(g.id), gptProjectTitle(it, g));
        }
        cursor = r && r.cursor;
        if (cursor == null) break;
        if (seen.has(cursor) || n === 19) {
          catalogWarn('Project catalog pagination incomplete.');
          break;
        }
        seen.add(cursor);
      }
      for (const [pid, projectTitle] of projects) {
        try {
          let cur = 0;
          for (let n = 0; n < 50; n++) {
            const r = await gptRetry(
              '/gizmos/' +
                encodeURIComponent(pid) +
                '/conversations?cursor=' +
                encodeURIComponent(cur) +
                '&limit=50'
            );
            for (const it of (r && r.items) || [])
              if (it && it.id) {
                map.set(
                  it.id,
                  Object.assign({}, it, { _cvProjectId: pid, _cvProjectTitle: projectTitle })
                );
              }
            if (!r || r.cursor == null) break;
            if (String(r.cursor) === String(cur) || n === 49) {
              catalogWarn('Project ' + projectTitle + ': pagination incomplete.');
              break;
            }
            cur = r.cursor;
          }
        } catch (e) {
          catalogWarn('Project ' + projectTitle + ': ' + errText(e));
        }
      }
    } catch (e) {
      catalogWarn('Project жагсаалт: ' + errText(e));
    }
  }

  /* Claude */
  // ── Claude adapter ──
  async function claudeJson(path, ctl) {
    const r = await fetch(path, {
      credentials: 'include',
      headers: { Accept: 'application/json' },
      signal: requestSignal(ctl)
    });
    if (r.status === 429) throw new RateLimitError(r.headers.get('Retry-After'));
    if (!r.ok) throw new HttpError(r.status, r.statusText);
    return r.json();
  }
  let claudeOrgP = null,
    claudeActiveOrg = null;
  async function claudeOrg() {
    const cookieOrg = cookie('lastActiveOrg');
    if (claudeActiveOrg !== cookieOrg) {
      claudeOrgP = null;
      claudeActiveOrg = cookieOrg;
    }
    if (claudeOrgP) return claudeOrgP;
    claudeOrgP = (async () => {
      let active = '';
      try {
        active = decodeURIComponent(cookie('lastActiveOrg') || '');
      } catch (e) {
        active = cookie('lastActiveOrg') || '';
      }
      const orgs = await claudeJson('/api/organizations');
      const arr = Array.isArray(orgs) ? orgs : (orgs && (orgs.data || orgs.organizations)) || [];
      const idOf = (o) => o && (o.uuid || o.id || o.organization_id);
      const ids = arr.map(idOf).filter(Boolean).map(String);
      if (active && !ids.includes(active)) ids.unshift(active);
      else if (active) (ids.splice(ids.indexOf(active), 1), ids.unshift(active));
      if (!ids.length) throw new Error('Claude organization олдсонгүй.');
      let lastErr = null;
      for (const id of ids) {
        try {
          await claudeJson(
            '/api/organizations/' +
              encodeURIComponent(id) +
              '/chat_conversations_v2?limit=1&offset=0&consistency=eventual'
          );
          return id;
        } catch (e) {
          lastErr = e;
          if (e instanceof HttpError && (e.status === 403 || e.status === 404)) continue;
          throw e;
        }
      }
      if (lastErr) throw lastErr;
      throw new Error('Claude chat organization олдсонгүй.');
    })().catch((e) => {
      claudeOrgP = null;
      throw e;
    });
    return claudeOrgP;
  }
  async function claudeList(map) {
    const org = await claudeOrg();
    const limit = 100;
    const base = '/api/organizations/' + encodeURIComponent(org);
    let useV2 = true,
      offset = 0;
    for (let page = 0; page < 200; page++) {
      let r;
      try {
        const path = useV2
          ? base +
            '/chat_conversations_v2?limit=' +
            limit +
            '&offset=' +
            offset +
            '&consistency=eventual'
          : base + '/chat_conversations?limit=' + limit + '&offset=' + offset;
        r = await claudeJson(path);
      } catch (e) {
        if (useV2 && e instanceof HttpError && e.status === 404) {
          useV2 = false;
          offset = 0;
          continue;
        }
        throw e;
      }
      const items = Array.isArray(r) ? r : (r && (r.data || r.items || r.chat_conversations)) || [];
      if (!items.length) break;
      for (const c of items) {
        const id = c && (c.uuid || c.id);
        if (!id) continue;
        map.set(String(id), {
          id: String(id),
          title: c.name || c.title || String(id),
          create_time: epoch(c.created_at || c.updated_at),
          update_time: epoch(c.updated_at)
        });
      }
      offset += items.length;
      if (
        Array.isArray(r)
          ? items.length < limit
          : r.has_more === false || (!r.has_more && items.length < limit)
      )
        break;
      if (page === 199) throw new Error('Claude catalog page limit; partial list.');
    }
  }
  function fenceText(content, lang) {
    content = String(content || '');
    const runs = content.match(/`+/g) || [];
    const n = runs.reduce((max, x) => Math.max(max, x.length + 1), 3);
    const fence = '`'.repeat(n);
    return fence + (lang || '') + '\n' + content + '\n' + fence;
  }
  function claudeAssistantText(msg, snapshotMap) {
    const parts = [];
    for (const b of Array.isArray(msg && msg.content) ? msg.content : []) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        parts.push(b.text.trim());
        for (const c of [...(b.citations || []), ...(b.source_citations || [])]) {
          const u = c && (c.url || c.source_url);
          if (u && /^https?:\/\//i.test(u))
            parts.push('> [Эх сурвалж] ' + mdLink({ title: c.title || c.document_title || u, url: u }));
        }
      } else if (b.type === 'tool_use') {
        const input = b.input || {};
        if (b.name === 'artifacts' && input.command !== 'delete') {
          const title = input.title || input.id || 'artifact';
          parts.push('> [Artifact: ' + title + ']');
          if (input.command === 'rewrite' && typeof input.content === 'string' && snapshotMap) {
            snapshotMap.set(String(input.id || input.title || 'artifact'), {
              title,
              content: input.content,
              language: input.language || ''
            });
            parts.push('> [Artifact rewrite: ' + title + ' · эцсийн хувилбар доор хадгалагдсан]');
          } else if (input.command === 'update') {
            const key = String(input.id || input.title || 'artifact');
            const prev = snapshotMap && snapshotMap.get(key);
            if (
              prev &&
              typeof input.old_str === 'string' &&
              input.old_str &&
              typeof input.new_str === 'string' &&
              prev.content.split(input.old_str).length === 2
            ) {
              prev.content = prev.content.replace(input.old_str, () => input.new_str);
            } else {
              if (snapshotMap) snapshotMap.incomplete = true;
            }
            if (typeof input.old_str === 'string')
              parts.push('**Өмнөх хэсэг:**\n\n' + fenceText(input.old_str));
            if (typeof input.new_str === 'string')
              parts.push('**Шинэ хэсэг:**\n\n' + fenceText(input.new_str));
          } else if (typeof input.content === 'string' && input.content.trim()) {
            parts.push(fenceText(input.content, input.language || ''));
          }
        } else if (b.name !== 'artifacts') {
          const detail = typeof input.query === 'string' ? b.name + ' — ' + input.query : b.name;
          if (detail) parts.push('> [Tool: ' + detail + ']');
        }
      }
      // thinking/tool_result are intentionally excluded from the visible conversation.
    }
    return parts.join('\n\n') || String((msg && msg.text) || '').trim();
  }
  function claudeHuman(msg) {
    const texts = (Array.isArray(msg && msg.content) ? msg.content : [])
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string' && b.text.trim())
      .map((b) => b.text.trim());
    const parts = [texts.length ? texts.join('\n\n') : String((msg && msg.text) || '').trim()];
    const attachments = [],
      attachmentTexts = [];
    for (const a of (msg && msg.attachments) || []) {
      const name = a && (a.file_name || a.name);
      if (!name) continue;
      if (!attachments.includes(name)) attachments.push(name);
      // Store extracted text separately; renderer decides name/inline/file export.
      if (typeof a.extracted_content === 'string' && a.extracted_content.trim()) {
        attachmentTexts.push({ name, text: a.extracted_content });
      }
    }
    const fileRows = [...((msg && msg.files) || []), ...((msg && msg.files_v2) || [])];
    for (const f of fileRows) {
      const name = f && (f.file_name || f.name);
      if (name && !attachments.includes(name)) attachments.push(name);
    }
    const images = dedupeImages([
      ...collectProviderImages(fileRows, 'claude'),
      ...collectProviderImages((msg && msg.attachments) || [], 'claude'),
      ...collectProviderImages((msg && msg.content) || [], 'claude')
    ]);
    const imageNames = imageNameSet(images);
    const cleanAttachments = attachments.filter((name) => !imageNames.has(name));
    return {
      text: parts.filter(Boolean).join('\n\n'),
      attachments: cleanAttachments,
      attachmentTexts,
      images
    };
  }
  async function claudeFetch(id, ctl) {
    const org = await claudeOrg();
    const path =
      '/api/organizations/' +
      encodeURIComponent(org) +
      '/chat_conversations/' +
      encodeURIComponent(id) +
      '?tree=true&rendering_mode=messages&render_all_tools=true';
    const c = await withRetry(() => claudeJson(path, ctl), ctl);
    const all = (c && (c.chat_messages || c.messages)) || [];
    let msgs = all;
    const leaf = c && c.current_leaf_message_uuid;
    if (leaf) {
      const by = new Map(all.map((m) => [m.uuid || m.id, m]));
      const chain = [];
      const seen = new Set();
      let cur = leaf;
      while (cur && !seen.has(cur) && by.has(cur)) {
        seen.add(cur);
        const m = by.get(cur);
        chain.push(m);
        cur = m.parent_message_uuid || m.parent_id;
      }
      if (!chain.length) throw new Error('Claude active history branch not found.');
      msgs = chain.reverse();
    } else msgs = [...all].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const out = [],
      snapshots = new Map();
    for (const m of msgs) {
      const role = m.sender === 'human' ? 'user' : m.sender === 'assistant' ? 'assistant' : null;
      if (!role) continue;
      if (role === 'user') {
        const h = claudeHuman(m);
        if (h.text || h.attachments.length || h.images.length)
          out.push({
            role,
            text: h.text,
            time: epoch(m.created_at),
            attachments: h.attachments,
            attachmentTexts: h.attachmentTexts,
            images: h.images
          });
      } else {
        const text = claudeAssistantText(m, snapshots);
        const images = dedupeImages([
          ...collectProviderImages((m && m.content) || [], 'claude'),
          ...collectProviderImages([...((m && m.files) || []), ...((m && m.files_v2) || [])], 'claude')
        ]);
        if (text || images.length) out.push({ role, text, time: epoch(m.created_at), images });
      }
    }
    return normalized(
      String(id),
      c.name || c.title || (chatId() === String(id) ? cleanDocTitle() : '') || 'Claude chat',
      out,
      epoch(c.created_at) || (out[0] && out[0].time),
      location.origin + '/chat/' + id,
      'Claude',
      {
        project: org,
        artifacts: [...snapshots.values()],
        exportIssues: snapshots.incomplete
          ? ['Artifact update could not be applied unambiguously.']
          : []
      }
    );
  }

  /* Google batchexecute shared by Gemini + Gemini Notebook */
  let googleReqId = Math.floor(Math.random() * 900000) + 100000;
  // ── Shared Google RPC transport ──
  function scriptField(key) {
    const re = new RegExp('\"' + key + '\":\"([^\"\\n]+)\"');
    for (const sc of document.scripts) {
      const t = sc.textContent || '';
      const m = t.match(re);
      if (m) return m[1];
    }
    return '';
  }
  let googleCached = null;
  function googleCfg() {
    const key = location.origin + accountPrefix(location.pathname);
    if (googleCached && googleCached.key === key && Date.now() - googleCached.ts < 60000)
      return googleCached.value;
    let w = {};
    try {
      w = window.WIZ_global_data || {};
    } catch (e) {
      w = {};
    }
    const at = w.SNlM0e || scriptField('SNlM0e');
    if (!at) throw new Error('Google session token (SNlM0e) олдсонгүй. Page refresh хийнэ үү.');
    const value = { at, bl: w.cfb2h || scriptField('cfb2h'), sid: w.FdrFJe || scriptField('FdrFJe') };
    googleCached = { key, ts: Date.now(), value };
    return value;
  }

  function accountPrefix(path) {
    const m = String(path || '').match(/^\/(u\/\d+|b\/\d+)\//);
    return m ? '/' + m[1] : '';
  }
  function findWrb(v, rpcid) {
    if (!Array.isArray(v)) return null;
    if (v[0] === 'wrb.fr' && v[1] === rpcid) return v;
    for (const x of v) {
      const f = findWrb(x, rpcid);
      if (f) return f;
    }
    return null;
  }
  function parseBatch(text, rpcid) {
    const lines = String(text)
      .replace(/^\)\]\}'\s*/, '')
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    for (const line of lines) {
      if (/^\d+$/.test(line) || !line.startsWith('[')) continue;
      let outer;
      try {
        outer = JSON.parse(line);
      } catch (e) {
        continue;
      }
      const frame = findWrb(outer, rpcid);
      if (!frame) continue;
      if (frame[2] == null) {
        const detail = String(
          typeof frame[5] === 'string' ? frame[5] : JSON.stringify(frame[5] || frame[6] || '')
        ).slice(0, 300);
        const code = /(?:UNAUTHENTICATED|LOGIN|AUTH|401|403|PERMISSION)/i.test(detail)
          ? 401
          : /(?:NOT_FOUND|404)/i.test(detail)
            ? 404
            : 400;
        throw new HttpError(code, 'Google RPC ' + rpcid + ': ' + detail);
      }
      if (typeof frame[2] === 'string') {
        try {
          return JSON.parse(frame[2]);
        } catch (e) {
          throw new HttpError(400, 'Google RPC payload JSON буруу: ' + rpcid);
        }
      }
      return frame[2];
    }
    throw new HttpError(400, 'Google RPC response parse хийж чадсангүй (' + rpcid + ').');
  }

  async function googleRpc(app, rpcid, args, sourcePath, ctl) {
    return withRetry(async () => {
      const cfg = googleCfg();
      googleReqId += 100000;
      const q = new URLSearchParams({
        rpcids: rpcid,
        'source-path': sourcePath || location.pathname,
        hl: (document.documentElement.lang || 'en').split('-')[0],
        _reqid: String(googleReqId),
        rt: 'c'
      });
      if (cfg.bl) q.set('bl', cfg.bl);
      if (cfg.sid) q.set('f.sid', cfg.sid);
      const authuser = new URLSearchParams(location.search).get('authuser');
      if (app === 'notebook' && authuser && /^\d+$/.test(authuser)) q.set('authuser', authuser);
      const prefix = app === 'gemini' ? accountPrefix(location.pathname) : '';
      const base =
        app === 'gemini'
          ? prefix + '/_/BardChatUi/data/batchexecute'
          : '/_/LabsTailwindUi/data/batchexecute';
      const body = new URLSearchParams({
        'f.req': JSON.stringify([[[rpcid, JSON.stringify(args), null, 'generic']]]),
        at: cfg.at
      });
      const r = await fetch(base + '?' + q, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'X-Same-Domain': '1'
        },
        body: body.toString(),
        signal: requestSignal(ctl)
      });
      if (r.status === 429) throw new RateLimitError(r.headers.get('Retry-After'));
      if (!r.ok) throw new HttpError(r.status, r.statusText);
      return parseBatch(await r.text(), rpcid);
    }, ctl);
  }

  /* Gemini */
  // ── Gemini adapter ──
  function geminiKey(id) {
    id = String(id || '');
    return id.startsWith('c_') ? id : 'c_' + id;
  }
  function geminiBare(id) {
    return String(id || '').replace(/^c_/, '');
  }
  async function geminiList(map) {
    // Current MaZiqc contract is [limit]. No stable cursor is exposed for the list,
    // so grow the requested window and fail closed if even the largest verified
    // practical window is saturated instead of pretending the catalog is complete.
    const limits = [200, 1000, 5000];
    let best = [];
    for (const limit of limits) {
      let r;
      try {
        r = await googleRpc('gemini', 'MaZiqc', [limit], accountPrefix(location.pathname) + '/app');
      } catch (e) {
        if (!best.length) throw e;
        catalogWarn('Gemini catalog: larger page failed; partial list.');
        break;
      }
      const items = (r && r[2]) || [];
      if (!Array.isArray(items)) throw new Error('Gemini chat list response бүтэц өөрчлөгдсөн.');
      if (items.length < best.length) {
        catalogWarn('Gemini catalog returned fewer items; previous list retained.');
        break;
      }
      best = items;
      if (items.length < limit) break;
    }
    for (const x of best) {
      if (!Array.isArray(x) || !x[0]) continue;
      const id = geminiKey(x[0]);
      map.set(id, { id, title: x[1] || id, create_time: epoch(x[5]) });
    }
    if (best.length >= 5000)
      throw new Error(
        'Gemini chat жагсаалт 5000 item дээр дүүрсэн тул бүрэн catalog гэдгийг батлах боломжгүй.'
      );
  }
  function geminiTurnTime(t) {
    return Array.isArray(t) ? epoch(t[4]) : 0;
  }
  const GEMINI_FILENAME = /^[^/\\:*?"<>|$]{1,120}\.[a-z0-9]{2,6}$/i;
  function collectGeminiFilenames(node, out) {
    out = out || [];
    if (typeof node === 'string') {
      if (GEMINI_FILENAME.test(node) && !out.includes(node)) out.push(node);
    } else if (Array.isArray(node)) {
      for (const child of node) collectGeminiFilenames(child, out);
    }
    return out;
  }
  function parseGeminiTurn(t, continued, listedFiles) {
    if (!Array.isArray(t) || t.length < 4) throw new Error('Gemini turn response schema өөрчлөгдсөн.');
    const time = geminiTurnTime(t);
    const user = t[2] && t[2][0];
    const userText = user && user[0];
    const attachments = collectGeminiFilenames(user && user[4], []);
    const userImages = dedupeImages([
      ...collectProviderImages(user && user[4], 'gemini'),
      ...geminiImages(user && user[4])
    ]);
    const cleanAttachments = userImages.length
      ? attachments.filter((n) => !IMAGE_EXT_RE.test(n))
      : attachments;
    const output = [];
    if (
      (typeof userText === 'string' && userText.trim()) ||
      cleanAttachments.length ||
      userImages.length
    )
      output.push({
        role: 'user',
        text: typeof userText === 'string' ? userText : '',
        time,
        attachments: cleanAttachments,
        images: userImages
      });
    const candidates = t[3] && t[3][0],
      selected = t[3] && t[3][3];
    let chosen = Array.isArray(candidates) ? candidates.find((c) => c && continued.has(c[0])) : null;
    if (!chosen && Array.isArray(candidates) && selected != null)
      chosen = candidates.find((c) => c && c[0] === selected);
    if (!chosen && Array.isArray(candidates)) chosen = candidates[0];
    const answer = chosen && chosen[1] && chosen[1][0];
    const images = dedupeImages([...collectProviderImages(chosen, 'gemini'), ...geminiImages(chosen)]);
    if ((typeof answer === 'string' && answer.trim()) || images.length)
      output.push({ role: 'assistant', text: typeof answer === 'string' ? answer : '', time, images });
    return { messages: output, userText: typeof userText === 'string' ? userText : '' };
  }
  async function geminiFetch(id, ctl) {
    id = geminiKey(id);
    let cursor = null,
      pageSize = 100,
      payload;
    try {
      payload = await googleRpc(
        'gemini',
        'hNvQHb',
        [id, pageSize, null, 1, [0], [4], null, 1],
        accountPrefix(location.pathname) + '/app',
        ctl
      );
    } catch (e) {
      pageSize = 10;
      payload = await googleRpc(
        'gemini',
        'hNvQHb',
        [id, pageSize, null, 1, [0], [4], null, 1],
        accountPrefix(location.pathname) + '/app',
        ctl
      );
    }
    const turns = [],
      seenTurn = new Set(),
      seenCursor = new Set();
    for (let page = 0; page < 100 && payload; page++) {
      const records = Array.isArray(payload[0]) ? payload[0] : [];
      let added = 0;
      for (const t of records) {
        const k = t && t[0] && t[0][1] ? String(t[0][1]) : JSON.stringify(t && t[0]);
        if (!seenTurn.has(k)) {
          seenTurn.add(k);
          turns.push(t);
          added++;
        }
      }
      const next = typeof payload[1] === 'string' && payload[1] ? payload[1] : null;
      if (!next) break;
      if (!added || seenCursor.has(next))
        throw new Error('Gemini history pagination зогсонги болсон; partial export хийхгүй.');
      seenCursor.add(next);
      cursor = next;
      if (page === 99)
        throw new Error('Gemini history 100 page safety limit-д хүрсэн; partial export хийхгүй.');
      payload = await googleRpc(
        'gemini',
        'hNvQHb',
        [id, pageSize, cursor, 1, [0], [4], null, 1],
        accountPrefix(location.pathname) + '/app',
        ctl
      );
    }
    if (!turns.length) throw new Error('Gemini chat history хоосон байна.');
    // API pages are newest-first. Restore chronological order without timestamp ties.
    turns.reverse();

    // Regenerated responses can leave several candidates. The candidate referenced
    // by a later turn's parent pointer is the branch the user actually continued.
    const continued = new Set();
    for (const t of turns)
      if (Array.isArray(t && t[1]) && typeof t[1][2] === 'string') continued.add(t[1][2]);

    const out = [],
      listedFiles = new Set();
    let title = '';
    for (const t of turns) {
      if (!Array.isArray(t)) continue;
      const parsed = parseGeminiTurn(t, continued, listedFiles);
      out.push(...parsed.messages);
      if (!title && parsed.userText) title = parsed.userText.slice(0, 80);
    }
    const catalogHit =
      exportState.catalog &&
      exportState.catalog.items &&
      exportState.catalog.items.find((x) => x.id === id);
    title =
      (catalogHit && catalogHit.title) ||
      (chatId() === id ? cleanDocTitle() : '') ||
      title ||
      'Gemini chat';
    return normalized(
      id,
      title,
      out,
      out[0] && out[0].time,
      location.origin + accountPrefix(location.pathname) + '/app/' + geminiBare(id),
      'Gemini'
    );
  }

  /* DeepSeek */
  // ── DeepSeek adapter ──
  function deepSeekToken() {
    try {
      for (const k of ['userToken', 'token', 'authToken']) {
        const raw = localStorage.getItem(k);
        if (!raw) continue;
        try {
          const j = JSON.parse(raw);
          if (typeof j === 'string' && j) return j;
          if (j && typeof j === 'object') {
            const v = j.value || j.token || j.access_token || j.accessToken;
            if (typeof v === 'string' && v) return v;
          }
        } catch (e) {
          return raw;
        }
      }
      const m = document.cookie.match(/(?:^|;\s*)auth_token=([^;]+)/);
      return m ? decodeURIComponent(m[1]) : '';
    } catch (e) {
      return '';
    }
  }
  async function deepSeekApi(path, ctl) {
    const headers = { Accept: '*/*' };
    const tok = deepSeekToken();
    if (tok) headers.Authorization = 'Bearer ' + tok;
    const r = await fetch('/api/v0/' + path, {
      credentials: 'include',
      headers,
      signal: requestSignal(ctl)
    });
    if (r.status === 429) throw new RateLimitError(r.headers.get('Retry-After'));
    if (!r.ok) throw new HttpError(r.status, r.statusText);
    const j = await r.json();
    if (!j || j.code !== 0 || !j.data || (j.data.biz_code != null && j.data.biz_code !== 0))
      throw new Error((j && j.msg) || (j && j.data && j.data.biz_msg) || 'DeepSeek API error');
    return j.data.biz_data || j.data;
  }
  async function deepSeekList(map) {
    let before = null;
    const seen = new Set();
    for (let page = 0; page < 500; page++) {
      const q = new URLSearchParams({ count: '100' });
      if (before != null) q.set('before_seq_id', String(before));
      const d = await withRetry(() => deepSeekApi('chat_session/fetch_page?' + q));
      const items = (d && d.chat_sessions) || [];
      for (const c of items)
        if (c && c.id)
          map.set(String(c.id), {
            id: String(c.id),
            title: c.title || String(c.id),
            create_time: epoch(c.inserted_at || c.updated_at),
            update_time: epoch(c.updated_at)
          });
      if (!d || !d.has_more || !items.length) break;
      const seqs = items.map((x) => Number(x && x.seq_id)).filter(Number.isFinite);
      const next = seqs.length ? Math.min(...seqs) : null;
      if (next == null)
        throw new Error('DeepSeek pagination cursor олдсонгүй; partial catalog хийхгүй.');
      if (seen.has(String(next)))
        throw new Error('DeepSeek pagination давтагдсан; partial catalog хийхгүй.');
      seen.add(String(next));
      before = next;
      if (page === 499) throw new Error('DeepSeek catalog page limit; partial list.');
    }
  }
  function deepSeekVisibleText(m, role) {
    const frags = Array.isArray(m && m.fragments) ? m.fragments : [];
    const wanted = role === 'user' ? 'REQUEST' : 'RESPONSE';
    const parts = frags
      .filter(
        (f) => f && String(f.type || '').toUpperCase() === wanted && typeof f.content === 'string'
      )
      .map((f) => f.content.trim())
      .filter(Boolean);
    if (parts.length) return parts.join('\n\n');
    return typeof (m && m.content) === 'string' ? m.content : '';
  }
  async function deepSeekFetch(id, ctl) {
    const d = await withRetry(
      () => deepSeekApi('chat/history_messages?chat_session_id=' + encodeURIComponent(id), ctl),
      ctl
    );
    const sess = (d && d.chat_session) || {},
      all = (d && (d.chat_messages || d.messages)) || [];
    let msgs = all;
    const leaf = sess.current_message_id;
    if (leaf != null) {
      const by = new Map(all.map((m) => [String(m.message_id), m]));
      const chain = [],
        seen = new Set();
      let cur = String(leaf);
      while (cur && !seen.has(cur) && by.has(cur)) {
        seen.add(cur);
        const m = by.get(cur);
        chain.push(m);
        cur = m.parent_id == null ? '' : String(m.parent_id);
      }
      if (!chain.length) throw new Error('DeepSeek active history branch not found.');
      msgs = chain.reverse();
    } else msgs = [...all].sort((a, b) => Number(a.message_id || 0) - Number(b.message_id || 0));
    const out = [];
    for (const m of msgs) {
      const r = String((m && m.role) || '').toLowerCase();
      const role = r === 'user' ? 'user' : r === 'assistant' ? 'assistant' : null;
      if (!role) continue;
      const text = deepSeekVisibleText(m, role);
      const fileRows = m.files || [];
      const at = fileRows.map((f) => f && (f.file_name || f.name)).filter(Boolean);
      const images = dedupeImages(collectProviderImages(fileRows, 'deepseek'));
      const imageNames = imageNameSet(images);
      const cleanAttachments = at.filter((name) => !imageNames.has(name));
      const src = dedupe(
        (m.search_results || [])
          .map((x) => ({ title: x && (x.title || x.url), url: x && x.url }))
          .filter((x) => x.url)
      );
      if (!text && !cleanAttachments.length && !src.length && !images.length) continue;
      out.push({
        role,
        text,
        time: epoch(m.inserted_at),
        attachments: cleanAttachments,
        sources: src,
        images
      });
    }
    return normalized(
      String(id),
      sess.title || (chatId() === String(id) ? cleanDocTitle() : '') || 'DeepSeek chat',
      out,
      epoch(sess.inserted_at || sess.updated_at) || (out[0] && out[0].time),
      location.origin + '/a/chat/s/' + id,
      'DeepSeek'
    );
  }

  /* NotebookLM / Gemini Notebook */
  const NB_OPTS = [2, null, null, [1, null, null, null, null, null, null, null, null, null, [1]]];
  const NB_HISTORY_LIMIT = 1000; // khqZz max turns requested in one call; fail closed if the returned set reaches this ceiling.
  const NB_GET_OPTS = [2, null, null, [1, null, null, null, null, null, null, null, null, null, [1]]];
  const SOURCE_ORIGINAL_MAX = 64 * 1024 * 1024;
  const SOURCE_ORIGINAL_TOTAL_MAX = 128 * 1024 * 1024;
  // ── NotebookLM sources and conversations ──
  function isNotebookSourceRow(x) {
    if (!Array.isArray(x)) return false;
    const id = Array.isArray(x[0]) && typeof x[0][0] === 'string' ? x[0][0] : '';
    return (
      /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(id) &&
      (typeof x[1] === 'string' || x[1] == null) &&
      (Array.isArray(x[2]) || x[2] == null) &&
      (Array.isArray(x[3]) || x[3] == null)
    );
  }
  function notebookSourceRows(v) {
    // Canonical GET_NOTEBOOK shape: result[0][1] is the flat source list.
    const direct = Array.isArray(v) && Array.isArray(v[0]) && Array.isArray(v[0][1]) ? v[0][1] : null;
    if (direct) {
      const rows = direct.filter(isNotebookSourceRow);
      if (rows.length || direct.length === 0) return rows;
    }
    // Fallback only for response-envelope drift; dedupe by source UUID.
    const out = [],
      seen = new Set();
    const walk = (x) => {
      if (!Array.isArray(x)) return;
      if (isNotebookSourceRow(x)) {
        const id = x[0][0];
        if (!seen.has(id)) {
          seen.add(id);
          out.push(x);
        }
        return;
      }
      for (const y of x) if (Array.isArray(y)) walk(y);
    };
    walk(v);
    if (!out.length && direct && direct.length)
      throw new Error('Notebook source response schema өөрчлөгдсөн.');
    return out;
  }
  function nbHttp(v) {
    return typeof v === 'string' && /^https?:\/\//i.test(v) ? v : '';
  }
  function notebookSourceMeta(row) {
    const id = Array.isArray(row && row[0]) ? String(row[0][0] || '') : '';
    const title = String((row && row[1]) || id || 'source').trim();
    const meta = row && Array.isArray(row[2]) ? row[2] : [];
    const blob = row && Array.isArray(row[7]) ? row[7] : [];
    const altBlob = Array.isArray(meta[9]) ? meta[9] : [];
    const mime = String(blob[2] || meta[19] || altBlob[2] || '')
      .trim()
      .toLowerCase();
    const typeCode = Number.isInteger(meta[4]) ? meta[4] : null;
    const url = nbHttp(meta[7]) || nbHttp(meta[5]) || nbHttp(meta[0]);
    return {
      id,
      title,
      type_code: typeCode,
      url,
      download_url: nbHttp(row && row[5]),
      viewer_url: nbHttp(row && row[6]),
      content_mime: mime,
      word_count: typeof meta[1] === 'number' && isFinite(meta[1]) ? meta[1] : null
    };
  }
  async function notebookSources(id, ctl) {
    const srcPath = '/notebook/' + encodeURIComponent(id);
    const variants = [
      [id, null, NB_GET_OPTS, null, 0],
      [id, null, NB_GET_OPTS, null, 0, [[null, null, []]]],
      [id, null, NB_GET_OPTS, null, 1, [[null, null, []]]]
    ];
    let sawEmpty = false,
      lastErr = null;
    for (let i = 0; i < variants.length; i++) {
      const args = variants[i];
      try {
        sourceTrace('rLM1Ne.request', 'variant=' + (i + 1) + ' slot4=' + args[4]);
        const r = await googleRpc('notebook', 'rLM1Ne', args, srcPath, ctl);
        const rows = notebookSourceRows(r);
        sourceTrace('rLM1Ne.response', 'variant=' + (i + 1) + ' rows=' + rows.length);
        if (rows.length) return rows.map(notebookSourceMeta);
        sawEmpty = true;
      } catch (e) {
        lastErr = e;
        sourceTrace('rLM1Ne.error', 'variant=' + (i + 1) + ' ' + errText(e));
      }
    }
    if (sawEmpty) return [];
    if (lastErr) throw lastErr;
    return [];
  }
  function notebookExtractAllText(data, maxDepth = 100) {
    if (!Array.isArray(data) || maxDepth <= 0) return [];
    const texts = [];
    for (const item of data) {
      if (typeof item === 'string' && item.length) texts.push(item);
      else if (Array.isArray(item)) texts.push(...notebookExtractAllText(item, maxDepth - 1));
    }
    return texts;
  }
  async function notebookSourceFulltext(notebookId, src, ctl) {
    const srcPath = '/notebook/' + encodeURIComponent(notebookId);
    const r = await googleRpc('notebook', 'hizoJc', [[src.id], [2], [2]], srcPath, ctl);
    if (!Array.isArray(r) || !r.length)
      throw new Error('GET_SOURCE response хоосон эсвэл бүтэц буруу байна.');
    // Current GET_SOURCE wire shape (notebooklm-py 0.8.4 SourceFulltextRow):
    // descriptor=result[0], TailwindDoc=result[3], Body=result[3][0].
    const info = Array.isArray(r[0]) ? r[0] : [];
    const tailwindDoc = Array.isArray(r[3]) ? r[3] : null;
    const body = tailwindDoc && Array.isArray(tailwindDoc[0]) ? tailwindDoc[0] : null;
    const content = body ? notebookExtractAllText(body).join('\n') : '';
    sourceTrace(
      'hizoJc.response',
      'source=' + src.id + ' top=' + r.length + ' body=' + !!body + ' chars=' + content.length
    );
    return {
      title: typeof info[1] === 'string' && info[1].trim() ? info[1].trim() : src.title,
      content
    };
  }
  function sourceMimeExt(mime) {
    const m = String(mime || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    const map = {
      'application/pdf': '.pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
      'application/epub+zip': '.epub',
      'text/csv': '.csv',
      'text/markdown': '.md',
      'text/plain': '.txt',
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/webp': '.webp',
      'image/gif': '.gif',
      'audio/mpeg': '.mp3',
      'audio/mp4': '.m4a',
      'audio/wav': '.wav',
      'video/mp4': '.mp4',
      'video/webm': '.webm'
    };
    return map[m] || '';
  }
  function sourceZipName(index, title, ext, forceExt) {
    let base = sanitizeName(title || 'source-' + (index + 1));
    if (ext) {
      if (forceExt) {
        if (!base.toLowerCase().endsWith(ext.toLowerCase())) base += ext;
      } else if (!/\.[a-z0-9]{1,8}$/i.test(base)) base += ext;
    }
    return String(index + 1).padStart(3, '0') + '_' + base;
  }
  function uniqueZipPath(used, folder, name) {
    let out = folder + '/' + name;
    if (!used.has(out)) {
      used.add(out);
      return out;
    }
    const m = name.match(/^(.*?)(\.[^.]+)?$/);
    const base = m ? m[1] : name,
      ext = m && m[2] ? m[2] : '';
    let n = 2;
    do {
      out = folder + '/' + base + '-' + n++ + ext;
    } while (used.has(out));
    used.add(out);
    return out;
  }
  function isGoogleTransferUrl(url) {
    try {
      const h = new URL(url, location.href).hostname.toLowerCase();
      return (
        h === 'google.com' ||
        h.endsWith('.google.com') ||
        h === 'googleusercontent.com' ||
        h.endsWith('.googleusercontent.com')
      );
    } catch (e) {
      return false;
    }
  }
  function isGoogleLoginResponse(r) {
    return !!(r && /accounts\.google\.com|ServiceLogin/i.test(r.url || ''));
  }
  async function fetchSourceBlob(url, maxBytes, expectedMime, signal) {
    const u = new URL(url, location.href);
    if (u.protocol !== 'https:' || u.username || u.password || !isGoogleTransferUrl(u.href)) {
      throw new Error('Notebook original URL зөвшөөрөгдөөгүй.');
    }
    const r = await fetch(u.href, {
      credentials: u.origin === location.origin ? 'same-origin' : 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: requestSignal({ signal })
    });
    if (!r.ok) throw new HttpError(r.status, r.statusText);
    if (isGoogleLoginResponse(r)) throw new Error('Original файл login page руу redirect хийсэн.');
    const announced = Number(r.headers.get('Content-Length') || 0);
    if (announced > maxBytes)
      throw new Error(
        'Original файл ' + Math.ceil(announced / 1048576) + 'MB тул memory-safe limit-ээс давсан.'
      );
    const type = r.headers.get('Content-Type') || '';
    const gotMime = String(type).split(';', 1)[0].trim().toLowerCase();
    const wantMime = String(expectedMime || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (gotMime === 'text/html' && wantMime && wantMime !== 'text/html')
      throw new Error('Original файлын оронд HTML/login response ирсэн.');
    if (!r.body || !r.body.getReader) {
      const blob = await r.blob();
      if (blob.size > maxBytes) throw new Error('Original файл memory-safe limit-ээс давсан.');
      return { blob, type, size: blob.size };
    }
    const reader = r.body.getReader(),
      chunks = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) {
        try {
          await reader.cancel();
        } catch (e) {}
        throw new Error('Original файл memory-safe limit-ээс давсан.');
      }
      chunks.push(part.value);
    }
    return { blob: new Blob(chunks, { type }), type, size };
  }
  function firstUuid(v) {
    if (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(v)) return v;
    if (Array.isArray(v))
      for (const x of v) {
        const r = firstUuid(x);
        if (r) return r;
      }
    return '';
  }
  function notebookProjectRows(v) {
    const out = [],
      seen = new Set();
    const walk = (x) => {
      if (!Array.isArray(x)) return;
      const title = typeof x[0] === 'string' ? x[0].trim() : '';
      const id = typeof x[2] === 'string' ? x[2] : '';
      if (title && /^[0-9a-f]{8}-[0-9a-f-]{20,}$/i.test(id)) {
        if (!seen.has(id)) {
          seen.add(id);
          out.push(x);
        }
        return;
      }
      for (const y of x) if (Array.isArray(y)) walk(y);
    };
    walk(v);
    return out;
  }
  function notebookTurnRows(v) {
    const out = [],
      seen = new Set();
    const walk = (x) => {
      if (!Array.isArray(x)) return;
      if ((x[2] === 1 && typeof x[3] === 'string') || x[2] === 2) {
        const answer = x[4] && x[4][0] && x[4][0][0];
        const key = String(x[0] || '') + ':' + String(x[2]) + ':' + String(x[3] || answer || '');
        if (!seen.has(key)) {
          seen.add(key);
          out.push(x);
        }
        return;
      }
      for (const y of x) if (Array.isArray(y)) walk(y);
    };
    walk(v);
    return out;
  }
  async function notebookList(map) {
    // wXbhsf ProjectRow: title=[0], id=[2]. Recursive extraction tolerates response wrapper changes.
    const r = await googleRpc('notebook', 'wXbhsf', [null, 1, null, [2]], '/');
    for (const row of notebookProjectRows(r)) {
      const id = row[2];
      const title = row[0].replace(/^thought\n/, '').trim() || id;
      const meta = Array.isArray(row[5]) ? row[5] : null;
      const created = meta && Array.isArray(meta[8]) ? epoch(meta[8]) : 0;
      map.set(id, { id, title, create_time: created });
    }
  }
  async function notebookFetch(id, ctl) {
    const srcPath = '/notebook/' + encodeURIComponent(id);
    const last = await googleRpc('notebook', 'hPTbtc', [NB_OPTS, null, id, 20], srcPath, ctl);
    const convId = firstUuid(last);
    if (!convId) throw new Error('Энэ notebook-д хадгалсан chat history олдсонгүй.');
    const r = await googleRpc(
      'notebook',
      'khqZz',
      [NB_OPTS, null, null, convId, NB_HISTORY_LIMIT],
      srcPath,
      ctl
    );
    const rows = notebookTurnRows(r);
    if (rows.length >= NB_HISTORY_LIMIT)
      throw new Error(
        'Notebook history ' +
          NB_HISTORY_LIMIT +
          ' turn limit-д хүрсэн тул бүрэн export гэдгийг батлах боломжгүй.'
      );
    const out = [];
    for (const t of [...rows].reverse()) {
      if (!Array.isArray(t)) continue;
      if (t[2] === 1 && typeof t[3] === 'string' && t[3].trim()) out.push({ role: 'user', text: t[3] });
      else if (t[2] === 2) {
        const a = t[4] && t[4][0] && t[4][0][0];
        if (typeof a === 'string' && a.trim()) out.push({ role: 'assistant', text: a });
      }
    }
    if (!out.length) throw new Error('Notebook chat history хоосон байна.');
    const hit =
      exportState.catalog &&
      exportState.catalog.items &&
      exportState.catalog.items.find((x) => x.id === String(id));
    const title =
      (hit && hit.title) || (chatId() === String(id) ? cleanDocTitle() : '') || 'Gemini Notebook';
    return normalized(
      String(id),
      title,
      out,
      (hit && hit.create_time) || 0,
      location.origin + srcPath,
      'Gemini Notebook'
    );
  }

  // ── Conversation format shared by provider adapters ──
  function cleanDocTitle() {
    const t = String(document.title || '')
      .replace(/\s*[|–—-]\s*(ChatGPT|Claude|Gemini|DeepSeek|NotebookLM|Gemini Notebook)\s*$/i, '')
      .trim();
    return /^(?:ChatGPT|Claude|Gemini|DeepSeek|NotebookLM|Gemini Notebook)$/i.test(t) ? '' : t;
  }
  function normalized(id, title, messages, createTime, sourceUrl, assistant, metadata) {
    return Object.assign(
      {
        __normalized: true,
        id,
        title: title || 'Chat',
        messages: messages || [],
        create_time: createTime || 0,
        sourceUrl,
        assistant: assistant || PLATFORM.assistant
      },
      metadata || {}
    );
  }
  function fmtAnyTime(v) {
    return fmtTime(epoch(v));
  }
  function buildNormalizedMarkdown(conv, o) {
    const msgs = (conv.messages || []).filter(
      (m) => m && (m.role === 'user' || m.role === 'assistant')
    );
    const title = String(conv.title || 'Chat')
      .replace(/\s+/g, ' ')
      .trim();
    const times = msgs.map((m) => metaEpoch(m.time)).filter((t) => t > 0);
    const created =
      metaEpoch(conv && conv.create_time) ||
      (times.length ? times.reduce((a, b) => Math.min(a, b), Infinity) : 0);
    const last = times.length ? times.reduce((a, b) => Math.max(a, b), 0) : created;
    const body = [];
    for (const m of msgs) {
      const who = m.role === 'user' ? 'Та' : conv.assistant || PLATFORM.assistant;
      let text = String(m.text || '').trim();
      if (m.role === 'assistant') text = mathFix(text);
      if (m.attachments && m.attachments.length) {
        const entries = [attachmentRows(m, m.attachments, o)];
        text += (text ? '\n\n' : '') + entries.join('\n\n');
      }
      const imgs = imagePlaceholderList(m.images || [], o);
      if (imgs) text += (text ? '\n\n' : '') + imgs;
      if (o.sources && m.sources && m.sources.length)
        text +=
          (text ? '\n\n' : '') +
          '**Эх сурвалж:**\n\n' +
          dedupe(m.sources)
            .map((x) => '- ' + mdLink(x))
            .join('\n');
      if (!text.trim()) continue;
      body.push('### ' + who + (o.time && m.time ? ' · ' + fmtAnyTime(m.time) : '') + '\n\n' + text);
    }
    if (conv.artifacts && conv.artifacts.length) {
      body.push(
        '## Эцсийн artifacts\n\n' +
          conv.artifacts
            .map(
              (a) =>
                '### ' +
                String(a.title).replace(/[\r\n]/g, ' ') +
                '\n\n' +
                fenceText(a.content, a.language)
            )
            .join('\n\n')
      );
    }
    const skips = conv.skippedReasons || {};
    const head = yamlFrontMatter(title, PLATFORM.name, created, last, body.length, o.timezone, {
      conversation_id: conv.id,
      source_url: conv.sourceUrl,
      project: conv.project,
      model: conv.model,
      skipped_messages: conv.skippedMessages || 0,
      skipped_reasons: skips
    });
    return head + '\n\n' + body.join('\n\n') + '\n';
  }
  function normalizedFileName(conv) {
    const d = new Date((conv.create_time || Date.now() / 1000) * 1000);
    return (
      ymd(d) +
      '_' +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      '_' +
      sanitizeName(conv.title) +
      '-' +
      sanitizeName(String(conv.id || 'no-id').slice(-8)) +
      '.md'
    );
  }

  /* Dots: use the authenticated, read-only messaging API, not the rendered DOM. */
  // ── ChatGPT Dots adapter ──
  function dotsId(path) {
    const m = String(path || '').match(/(?:^|\/)dots\/([^/?#]+)/);
    if (!m) return null;
    try {
      return decodeURIComponent(m[1]);
    } catch (_) {
      return null;
    }
  }
  function dotsCatalogItem(d) {
    if (!d || typeof d.id !== 'string' || !d.id) throw new Error('Invalid Dot catalog entry.');
    return {
      id: d.id,
      title: d.display_name || 'Dot',
      create_time: epoch(d.created_at),
      update_time: epoch(d.updated_at)
    };
  }
  async function dotsList(map) {
    let cursor = null;
    const seen = new Set();
    for (;;) {
      const q = new URLSearchParams({ limit: '10', include_room_preview: 'false' });
      if (cursor != null) q.set('cursor', cursor);
      const page = await gptRetry('/tbo?' + q);
      if (!Array.isArray(page.items)) throw new Error('Invalid Dot catalog response.');
      for (const d of page.items) {
        const item = dotsCatalogItem(d);
        map.set(item.id, item);
      }
      if (page.cursor == null || page.cursor === '') break;
      if (typeof page.cursor !== 'string' || seen.has(page.cursor))
        throw new Error('Dot catalog cursor repeated or invalid.');
      seen.add(page.cursor);
      cursor = page.cursor;
    }
    const id = dotsId(location.pathname);
    if (id && !map.has(id)) {
      const d = await gptRetry('/tbo/' + encodeURIComponent(id));
      const item = dotsCatalogItem(d);
      map.set(item.id, item);
    }
  }
  async function dotsFetch(id, ctl) {
    const d = await gptRetry('/tbo/' + encodeURIComponent(id), ctl);
    if (d.id !== id || typeof d.messaging_room_id !== 'string' || !d.messaging_room_id)
      throw new Error('Dot room identity could not be verified.');
    const base = '/messaging/rooms/' + encodeURIComponent(d.messaging_room_id);
    const room = await gptRetry(base, ctl);
    if (room.id !== d.messaging_room_id || !Array.isArray(room.members))
      throw new Error('Dot room member identity could not be verified.');
    const members = new Map(room.members.map((m) => [m.account_user_id, m]));
    const all = [],
      seen = new Set();
    let before = '';
    for (;;) {
      if (ctl && ctl.cancelled) throw new Error('cancelled');
      const page = await gptRetry(
        base + '/messages?limit=32' + (before ? '&before=' + encodeURIComponent(before) : ''),
        ctl
      );
      if (!Array.isArray(page.items)) throw new Error('Invalid Dot history response.');
      if (!page.items.length) break;
      const rows = page.items;
      for (let i = 0; i < rows.length; i++) {
        const m = rows[i];
        if (!m || typeof m.id !== 'string' || !m.id || seen.has(m.id))
          throw new Error('Dot pagination repeated or invalid message ID; export stopped.');
        const t = Date.parse(m.created_at);
        if (!Number.isFinite(t) || (i && t < Date.parse(rows[i - 1].created_at)))
          throw new Error('Unexpected Dot history order.');
        seen.add(m.id);
      }
      if (
        all.length &&
        Date.parse(rows[rows.length - 1].created_at) > Date.parse(all[all.length - 1][0].created_at)
      )
        throw new Error('Dot history pages overlap in time.');
      all.push(rows);
      before = rows[0].id;
    }
    const messages = [],
      skippedReasons = {},
      issues = [];
    const skip = (k) => {
      skippedReasons[k] = (skippedReasons[k] || 0) + 1;
    };
    for (const batch of all.reverse())
      for (const m of batch) {
        if (m.deleted_at) {
          skip('deleted');
          continue;
        }
        const member = members.get(m.account_user_id);
        if (m.role !== 'user' || !member) {
          skip('unknown_sender');
          continue;
        }
        const role = member.aeon_id ? 'assistant' : 'user';
        const c = m.content;
        if (!c || typeof c !== 'object') {
          skip('unknown_content');
          continue;
        }
        let text = typeof c.text === 'string' ? c.text : '';
        const images = [],
          attachments = [],
          sources = [],
          extra = [];
        for (const a of Array.isArray(c.attachments) ? c.attachments : []) {
          if (!a || typeof a !== 'object') {
            skip('unknown_attachment');
            continue;
          }
          if (a.type === 'file') {
            const f = a.file || {},
              name = String(f.name || 'attachment');
            const url = typeof f.download_url === 'string' ? f.download_url : '';
            const mime = String(f.mime_type || '');
            if (/^image\//i.test(mime)) {
              const img = imageDescriptor('dots', {
                url,
                pointer: a.file_id || f.file_id || '',
                name,
                mime
              });
              if (img) images.push(img);
              else extra.push('> [Зураг: ' + name + ']');
            } else attachments.push({ name, url, mime, id: a.file_id || f.file_id || '', size: 0 });
          } else if (a.type === 'link') {
            const label = String(a.title || a.url || 'Link');
            const url = String(a.url || '');
            // Link is part of the visible message, independent of citation settings.
            extra.push(mdLink({ title: label, url }));
            if (typeof a.description === 'string' && a.description) extra.push(a.description);
          } else if (a.type === 'call') {
            extra.push(
              '> [Call · ' +
                String(a.outcome || '') +
                ' · ' +
                Math.round((Number(a.duration_ms) || 0) / 1000) +
                's]'
            );
            if (a.transcript_status) extra.push('> Transcript status: ' + String(a.transcript_status));
            skip('call_transcript_not_exported');
          } else if (a.type === 'widget') {
            // Embedded widget payload can include private tool inputs; never serialize it.
            extra.push('> [Widget: interactive content not exported]');
            skip('widget_content_not_exported');
          } else {
            extra.push('> [Attachment: unsupported type]');
            skip('unknown_attachment');
          }
        }
        if (extra.length) text += (text ? '\n\n' : '') + extra.join('\n\n');
        if (!text.trim() && !attachments.length && !images.length) {
          skip('empty_message');
          continue;
        }
        messages.push({
          role,
          text,
          time: epoch(m.created_at),
          images,
          attachments: attachments.map((a) => a.name),
          _dotAttachments: attachments,
          sources
        });
      }
    if (Object.keys(skippedReasons).length)
      issues.push('Dot omissions: ' + JSON.stringify(skippedReasons));
    return normalized(
      id,
      d.display_name || room.name || 'Dot',
      messages,
      epoch(d.created_at),
      ORIGIN + '/dots/' + encodeURIComponent(id),
      d.display_name || 'Dot',
      {
        _dotRoomId: room.id,
        _dotHistoryCount: seen.size,
        _dotHistoryPages: all.length,
        skippedReasons,
        skippedMessages:
          (skippedReasons.deleted || 0) +
          (skippedReasons.unknown_sender || 0) +
          (skippedReasons.unknown_content || 0) +
          (skippedReasons.empty_message || 0),
        exportIssues: issues
      }
    );
  }

  // ── Provider dispatch ──
  async function fetchPlatformConversation(id, ctl) {
    if (PLATFORM.id === 'dots') return dotsFetch(id, ctl);
    if (PLATFORM.id === 'chatgpt') return gptFetch(id, ctl);
    if (PLATFORM.id === 'claude') return claudeFetch(id, ctl);
    if (PLATFORM.id === 'gemini') return geminiFetch(id, ctl);
    if (PLATFORM.id === 'deepseek') return deepSeekFetch(id, ctl);
    if (PLATFORM.id === 'notebook') return notebookFetch(id, ctl);
    throw new Error('Энэ сайт дэмжигдээгүй.');
  }
  async function listPlatform(map) {
    if (PLATFORM.id === 'dots') return dotsList(map);
    if (PLATFORM.id === 'chatgpt') return gptList(map);
    if (PLATFORM.id === 'claude') return claudeList(map);
    if (PLATFORM.id === 'gemini') return geminiList(map);
    if (PLATFORM.id === 'deepseek') return deepSeekList(map);
    if (PLATFORM.id === 'notebook') return notebookList(map);
    throw new Error('Энэ сайт дээр bulk export дэмжигдээгүй.');
  }
  function markdownFor(conv, opts) {
    const o = opts || exportState.opts;
    return conv && conv.__normalized ? buildNormalizedMarkdown(conv, o) : buildMarkdown(conv, o);
  }
  function nameFor(conv) {
    return conv && conv.__normalized ? normalizedFileName(conv) : fileName(conv);
  }

  /* ---------- Гаргалт ---------- */

  // ── File download, clipboard, and asset preparation ──
  function downloadBlob(name, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function downloadText(name, text) {
    downloadBlob(name, new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  }

  // Request the single clipboard write during the click, then publish only the
  // fully prepared payload. A cancellation rejects the payload, never writes an empty string.
  function reserveClipboard() {
    if (typeof ClipboardItem !== 'function' || typeof navigator.clipboard?.write !== 'function') {
      throw new Error('Clipboard ашиглах боломжгүй байна.');
    }
    let publish, abort;
    const data = new Promise((resolve, reject) => {
      publish = resolve;
      abort = reject;
    });
    data.catch(() => {});
    let written;
    try {
      written = Promise.resolve(
        navigator.clipboard.write([new ClipboardItem({ 'text/plain': data })])
      ).then(
        () => true,
        () => false
      );
    } catch (e) {
      abort(e);
      throw new Error('Clipboard хандалт хориглогдлоо.');
    }
    return {
      async commit(value) {
        publish(new Blob([value], { type: 'text/plain' }));
        if (!(await written))
          throw new Error('Clipboard хандалт хориглогдлоо. Хуулах товчийг дахин дарна уу.');
      },
      cancel() {
        abort(new Error('Clipboard write cancelled'));
      }
    };
  }

  async function copyText(text) {
    try {
      await reserveClipboard().commit(text);
      return true;
    } catch (e) {
      return false;
    }
  }

  function textTranscript(markdown) {
    return String(markdown).replace(/^---\n[\s\S]*?\n---\n\n/, '');
  }

  function dataUrlToBlob(url) {
    const m = String(url || '').match(/^data:([^;,]+)?(;base64)?,([\s\S]*)$/i);
    if (!m) throw new Error('Image data URL буруу байна.');
    const type = m[1] || 'application/octet-stream';
    const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new Blob([bytes], { type });
  }
  async function validateImageBlob(blob, declaredType) {
    const type = String(declaredType || blob.type || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (type === 'image/svg+xml')
      throw new Error('SVG image export аюулгүй байдлын үүднээс дэмжигдэхгүй.');
    const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const ascii = (a, n) => String.fromCharCode(...b.slice(a, a + n));
    let detected = '';
    if (
      b.length >= 8 &&
      b[0] === 0x89 &&
      ascii(1, 3) === 'PNG' &&
      b[4] === 0x0d &&
      b[5] === 0x0a &&
      b[6] === 0x1a &&
      b[7] === 0x0a
    )
      detected = 'image/png';
    else if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) detected = 'image/jpeg';
    else if (b.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a'))
      detected = 'image/gif';
    else if (b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP')
      detected = 'image/webp';
    else if (b.length >= 2 && ascii(0, 2) === 'BM') detected = 'image/bmp';
    else if (b.length >= 12 && ascii(4, 4) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 4)))
      detected = 'image/avif';
    if (!detected) throw new Error('Image magic bytes танигдсангүй.');
    if (type && type !== 'application/octet-stream' && /^image\//i.test(type) && type !== detected) {
      throw new Error('Image MIME/magic mismatch: ' + type + ' ≠ ' + detected);
    }
    return detected;
  }
  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error || new Error('Image Base64 conversion алдаа.'));
      r.readAsDataURL(blob);
    });
  }
  async function responseBlobLimited(r, maxBytes) {
    const announced = Number(r.headers.get('Content-Length') || 0);
    if (announced > maxBytes)
      throw new Error('Зураг ' + Math.ceil(announced / 1048576) + 'MB тул limit-ээс давсан.');
    const type = String(r.headers.get('Content-Type') || '')
      .split(';', 1)[0]
      .trim()
      .toLowerCase();
    if (type === 'text/html') throw new Error('Зургийн оронд HTML/login response ирсэн.');
    if (type && !/^image\//i.test(type) && type !== 'application/octet-stream')
      throw new Error('Image биш MIME ирсэн: ' + type);
    if (!r.body || !r.body.getReader) {
      const blob = await r.blob();
      if (blob.size > maxBytes) throw new Error('Зураг memory-safe limit-ээс давсан.');
      const detected = await validateImageBlob(blob, type || blob.type);
      return { blob, type: detected, size: blob.size };
    }
    const reader = r.body.getReader(),
      chunks = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxBytes) {
        try {
          await reader.cancel();
        } catch (e) {}
        throw new Error('Зураг memory-safe limit-ээс давсан.');
      }
      chunks.push(part.value);
    }
    const blob = new Blob(chunks, { type: type || 'application/octet-stream' });
    const detected = await validateImageBlob(blob, type);
    return { blob, type: detected, size };
  }
  async function fetchImageHttp(url, img, ctl) {
    const u = new URL(url, location.href);
    const same = u.origin === location.origin;
    if (u.protocol !== 'https:' && !same) throw new Error('HTTPS биш image URL хориглосон.');
    let headers = {};
    if (['chatgpt', 'dots'].includes(img.provider) && same && /\/backend-api\//.test(u.pathname))
      headers = await gptAuthHeaders();
    const r = await fetch(u.href, {
      credentials: same ? 'include' : 'omit',
      headers,
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: requestSignal(ctl)
    });
    if (r.status === 429) throw new RateLimitError(r.headers.get('Retry-After'));
    if (!r.ok) throw new HttpError(r.status, r.statusText);
    return responseBlobLimited(r, IMAGE_PER_MAX);
  }
  async function chatGptImageUrl(img, convId, ctl) {
    if (img.url) return img.url;
    if (img.data) return img.data;
    const p = String(img.pointer || '');
    if (!p) throw new Error('ChatGPT image pointer байхгүй.');
    if (/^(?:https?:|data:)/i.test(p)) return p;
    const fid = p.replace(/^(?:file-service|sediment):\/\//i, '');
    if (!fid) throw new Error('ChatGPT image file id байхгүй.');
    const path =
      '/files/download/' +
      encodeURIComponent(fid) +
      '?conversation_id=' +
      encodeURIComponent(convId) +
      '&inline=false';
    const j = await gptRetry(path, ctl);
    const url = j && (j.download_url || j.url);
    if (typeof url !== 'string' || !url) throw new Error('ChatGPT image download URL олдсонгүй.');
    return url;
  }
  async function resolveImageBlob(img, conv, ctl) {
    if (img.size && img.size > IMAGE_PER_MAX)
      throw new Error('Зураг ' + Math.ceil(img.size / 1048576) + 'MB тул limit-ээс давсан.');
    let src = img.data || img.url || '';
    if (img.provider === 'chatgpt') src = await chatGptImageUrl(img, conv.id, ctl);
    if (img.provider === 'dots' && !src && img.pointer && conv._dotRoomId) {
      const j = await gptRetry(
        '/messaging/rooms/' +
          encodeURIComponent(conv._dotRoomId) +
          '/files/' +
          encodeURIComponent(img.pointer),
        ctl
      );
      src = j.download_url || '';
    }
    if (/^data:image\//i.test(src)) {
      const blob = dataUrlToBlob(src);
      if (blob.size > IMAGE_PER_MAX) throw new Error('Зураг memory-safe limit-ээс давсан.');
      const detected = await validateImageBlob(blob, blob.type || img.mime);
      return { blob, type: detected, size: blob.size };
    }
    if (!/^https?:\/\//i.test(src) && !/^\//.test(src)) throw new Error('Image binary URL олдсонгүй.');
    return fetchImageHttp(src, img, ctl);
  }
  function conversationImages(conv) {
    const out = [];
    if (conv && conv.__normalized) {
      for (const m of conv.messages || []) out.push(...(m.images || []));
    } else {
      for (const n of branchNodes(conv || {})) {
        if (n && n.message && classify(n.message)) out.push(...chatGptImages(n.message));
      }
    }
    return dedupeImages(out);
  }
  function imageAlt(img, index) {
    return (
      String(img.name || 'image-' + index)
        .replace(/[\[\]\\]/g, '')
        .trim() || 'image-' + index
    );
  }
  function imageAssetName(img, index, got) {
    let base = sanitizeName(img.name || 'image-' + index);
    const ext = imageExt((got && got.type) || img.mime, img.name, img.url);
    if (!/\.(?:png|jpe?g|webp|gif|bmp|avif)$/i.test(base) && ext !== '.img') base += ext;
    if (!/\.[a-z0-9]{2,5}$/i.test(base) && ext === '.img') base += '.img';
    return String(index).padStart(3, '0') + '_' + base;
  }
  async function fetchAttachment(a, conv, ctl, limit) {
    if (a.size > limit) throw new Error('Attachment size exceeds budget.');
    let url = a.url;
    if (!url && a.id && PLATFORM.id === 'chatgpt')
      url = await chatGptImageUrl({ pointer: String(a.id) }, conv.id, ctl);
    if (!url && a.id && conv._dotRoomId) {
      const j = await gptRetry(
        '/messaging/rooms/' +
          encodeURIComponent(conv._dotRoomId) +
          '/files/' +
          encodeURIComponent(a.id),
        ctl
      );
      url = j.download_url || '';
    }
    if (!url) throw new Error('Original download URL unavailable.');
    const u = new URL(url, location.href);
    if (u.protocol !== 'https:') throw new Error('Invalid attachment URL.');
    const same = u.origin === location.origin;
    const headers =
      same && ['chatgpt', 'dots'].includes(PLATFORM.id) && u.pathname.startsWith('/backend-api/')
        ? await gptAuthHeaders()
        : {};
    const resp = await fetch(u.href, {
      credentials: same ? 'include' : 'omit',
      headers,
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: requestSignal(ctl)
    });
    if (!resp.ok) throw new HttpError(resp.status, resp.statusText);
    const type = (resp.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (type === 'text/html' && a.mime !== 'text/html')
      throw new Error('HTML/login response instead of file.');
    if (Number(resp.headers.get('Content-Length')) > limit)
      throw new Error('Attachment size exceeds budget.');
    let blob;
    if (resp.body && resp.body.getReader) {
      const reader = resp.body.getReader(),
        chunks = [];
      let size = 0;
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > limit) {
          await reader.cancel();
          throw new Error('Attachment size exceeds budget.');
        }
        chunks.push(part.value);
      }
      blob = new Blob(chunks, { type: type || a.mime || 'application/octet-stream' });
    } else blob = await resp.blob();
    if (blob.size > limit || (a.size && blob.size !== a.size))
      throw new Error('Attachment byte count mismatch / budget.');
    if (
      a.mime &&
      type &&
      type !== 'application/octet-stream' &&
      type !== String(a.mime).split(';')[0].toLowerCase()
    )
      throw new Error('Attachment MIME mismatch.');
    return blob;
  }

  function visibleAttachments(conv) {
    if (!conv.__normalized)
      return branchNodes(conv)
        .filter((n) => ['user', 'assistant'].includes(classify(n.message)))
        .map((n) => [n.message, gptAttachments(n.message)]);
    if (conv._dotRoomId) return (conv.messages || []).map((m) => [m, m._dotAttachments || []]);
    return (conv.messages || []).map((m) => [
      m,
      (m.attachments || []).map((name) => {
        const matches = (m.attachmentTexts || []).filter((x) => x.name === name);
        return { name, text: matches.length === 1 ? matches[0].text : null };
      })
    ]);
  }

  function finishPrepared(md, assets, ok, warnings, imageFailed) {
    const status = warnings.length ? 'PARTIAL' : 'COLLECTED_UNVERIFIED';
    md +=
      '\n## ChatVault export status\n\n' +
      status +
      ' — selected history only; provider completeness and browser download not verified.\n';
    for (const w of warnings)
      md +=
        '\n- ' +
        String(w.name).replace(/[\r\n]/g, ' ') +
        ': ' +
        String(w.reason).replace(/[\r\n]/g, ' ');
    return { md: md + '\n', assets, imageCount: ok, imageFailed, warnings, status };
  }

  async function prepareConversationExport(conv, opts, ctl, imageFolder) {
    const mode = ['none', 'base64', 'files'].includes(opts && opts.images) ? opts.images : 'none';
    const refs = mode === 'none' ? [] : conversationImages(conv);
    const tokenMap = new Map();
    refs.forEach((img, i) =>
      tokenMap.set(imageRefKey(img), '<!--CVIMG-' + String(i + 1).padStart(4, '0') + '-->')
    );
    const assets = [],
      warnings = [],
      used = new Set(),
      attachmentRowsMap = new Map();
    let attachmentBytes = 0,
      seq = 0;
    const folderA = String(imageFolder || 'files').replace(/^images/, 'attachments');
    for (const [owner, entries] of visibleAttachments(conv)) {
      const rows = [];
      for (const a of entries) {
        if (ctl && ctl.cancelled) throw new Error('cancelled');
        const label = 'Хавсралт: ' + a.name;
        let row = label;
        try {
          if (opts.attachments === 'name') {
            rows.push(label);
            continue;
          }
          const blob = await fetchAttachment(
            a,
            conv,
            ctl,
            Math.min(64 * 1024 * 1024, 96 * 1024 * 1024 - attachmentBytes)
          );
          if (opts.attachments === 'inline') {
            if (!/^text\/(?:plain|markdown)/i.test(blob.type) && !/\.(txt|md|csv|json)$/i.test(a.name))
              throw new Error('Binary attachment requires files mode.');
            if (blob.size > MAX_ATTACHMENT_INLINE) throw new Error('Inline limit; use files mode.');
            row += '\n\n' + fenceText(await blob.text());
          } else {
            if (attachmentBytes + blob.size > 96 * 1024 * 1024)
              throw new Error('Attachment total budget exceeded.');
            const path = folderA + '/' + ++seq + '-' + sanitizeName(a.name);
            assets.push({ path, blob });
            attachmentBytes += blob.size;
            row = 'Хавсралт: [' + a.name.replace(/[\[\]\r\n]/g, '') + '](<' + path + '>)';
          }
        } catch (e) {
          if (ctl && ctl.cancelled) throw e;
          warnings.push({ name: a.name, reason: errText(e) });
          row += ' [PARTIAL: file unavailable or omitted]';
        }
        rows.push(row);
      }
      attachmentRowsMap.set(owner, rows);
    }
    for (const reason of conv.exportIssues || []) warnings.push({ name: 'Content', reason });
    if (!conv.__normalized) {
      for (const [kind, count] of Object.entries(skippedGpt(conv)))
        if (kind.startsWith('unknown_content:'))
          warnings.push({ name: kind, reason: count + ' unsupported visible message(s)' });
    }
    if (mode === 'none' && !opts._transcriptOnly) {
      const count = conversationImages(conv).length;
      if (count) warnings.push({ name: 'Images', reason: count + ' omitted by settings' });
    }
    const renderOpts = Object.assign({}, opts || {}, {
      images: mode,
      _imageTokens: tokenMap,
      _attachmentRows: attachmentRowsMap
    });
    let md = markdownFor(conv, renderOpts);
    if (conv._dotRoomId)
      md +=
        '\n## Dot history collection\n\n' +
        conv._dotHistoryCount +
        ' API records across ' +
        conv._dotHistoryPages +
        ' nonempty pages; stopped at empty older page.\n';
    if (conv._cvRenderedAudit) {
      const audit = conv._cvRenderedAudit;
      md +=
        '\n## Visible-page reconciliation\n\n' +
        audit.matched +
        '/' +
        audit.renderedCount +
        ' rendered message IDs matched the selected API branch. This is not a full-history count.\n';
      if (audit.recovered) md += '\nSelected a longer branch confirmed by rendered message IDs.\n';
      if (!audit.renderedCount)
        warnings.push({
          name: 'Visible page',
          reason: 'No rendered message IDs available for comparison.'
        });
      if (audit.missing.length) {
        warnings.push({
          name: 'Visible page',
          reason:
            audit.missing.length +
            ' rendered messages missing from the API branch. No substitute content was used.'
        });
      }
    }
    if (mode === 'none' || !refs.length) return finishPrepared(md, assets, 0, warnings, 0);

    let ok = 0,
      imageFailed = 0;
    const budget =
      opts && opts._imageBudget ? { ...opts._imageBudget } : { used: 0, max: IMAGE_TOTAL_MAX };
    // Reserve space for text and already collected attachments; do not discard the whole chat for excess images.
    budget.max = Math.max(
      0,
      Math.min(
        budget.max,
        (MAX_ZIP_BYTES - attachmentBytes - new Blob([md]).size - 1024 * 1024) /
          (mode === 'base64' ? 1.4 : 1)
      )
    );
    if (!Number.isFinite(budget.max) || budget.max < 0) budget.max = 0;
    if (!Number.isFinite(budget.used) || budget.used < 0) budget.used = 0;
    const folder = String(imageFolder || 'images').replace(/^\/+|\/+$/g, '') || 'images';
    for (let i = 0; i < refs.length; i++) {
      if (ctl && ctl.cancelled) throw new Error('cancelled');
      const img = refs[i],
        token = tokenMap.get(imageRefKey(img));
      let replacement = '';
      try {
        const got = await resolveImageBlob(img, conv, ctl);
        if (budget.used + got.size > budget.max) {
          const e = new Error(
            'Зургийн нийт хэмжээ ' +
              Math.floor(budget.max / 1048576) +
              'MB safety limit-ээс давсан. Сонголтоо хэсэгчилж export хийнэ үү.'
          );
          // Budget overflow affects this image only; keep collected conversation data.
          throw e;
        }
        budget.used += got.size;
        if (mode === 'base64') {
          replacement = '![' + imageAlt(img, i + 1) + '](' + (await blobToDataUrl(got.blob)) + ')';
        } else {
          let name = imageAssetName(img, i + 1, got);
          let path = folder + '/' + name;
          let n = 2;
          while (used.has(path)) {
            const dot = name.lastIndexOf('.');
            const b = dot > 0 ? name.slice(0, dot) : name;
            const e = dot > 0 ? name.slice(dot) : '';
            path = folder + '/' + b + '-' + n++ + e;
          }
          used.add(path);
          assets.push({ path, blob: got.blob });
          replacement = '![' + imageAlt(img, i + 1) + '](<' + path + '>)';
        }
        ok++;
      } catch (e) {
        imageFailed++;
        if (ctl && ctl.cancelled) throw e;
        if (e && e.chatVaultFatal) throw e;
        const reason = errText(e);
        warnings.push({ name: img.name || 'image-' + (i + 1), reason });
        replacement =
          '> [Зураг экспортлож чадсангүй: ' +
          imageAlt(img, i + 1) +
          ' — ' +
          reason.replace(/[\r\n]+/g, ' ') +
          ']';
      }
      md = md.split(token).join(replacement);
    }
    md = md.replace(/<!--CVIMG-\d{4}-->/g, '');
    return finishPrepared(md, assets, ok, warnings, imageFailed);
  }

  /* ---------- Төлөв ---------- */

  // ── Preferences and export history ──
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem('yx:' + k);
        return v == null ? d : JSON.parse(v);
      } catch (e) {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem('yx:' + k, JSON.stringify(v));
      } catch (e) {
        /* хадгалж чадахгүй бол алгасна */
      }
    }
  };

  // IndexedDB tracks only successfully triggered exports, never conversation contents.
  // Download completion cannot be confirmed by page JS; this index is advisory.
  let dbPromise = null;
  function openExportDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (!window.indexedDB) return resolve(null);
      try {
        const req = indexedDB.open('chatvault-backup-index', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('completed'))
            req.result.createObjectStore('completed');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
    return dbPromise;
  }
  function accountScope() {
    return (
      PLATFORM.id +
      ':' +
      (['chatgpt', 'dots'].includes(PLATFORM.id)
        ? cookie('_account')
        : PLATFORM.id === 'claude'
          ? cookie('lastActiveOrg')
          : PLATFORM.id === 'gemini'
            ? accountPrefix(location.pathname)
            : PLATFORM.id === 'notebook'
              ? new URLSearchParams(location.search).get('authuser') || '0'
              : '')
    );
  }
  function catalogStamp(it) {
    return epoch(it && (it.update_time || it.updated_at || it.last_message_at || it.modified_at));
  }
  async function indexRead(id) {
    const db = await openExportDB();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const req = db
          .transaction('completed', 'readonly')
          .objectStore('completed')
          .get(accountScope() + ':' + id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (e) {
        resolve(null);
      }
    });
  }
  async function indexWrite(f) {
    const db = await openExportDB();
    if (!db) return;
    const stamp = Number(f && f.catalogUpdated) || 0;
    if (!stamp) return; // Never skip based only on export time or guessed timestamps.
    try {
      const t = db.transaction('completed', 'readwrite');
      t.objectStore('completed').put(
        { stamp, requested_at: new Date().toISOString(), title: f.title },
        accountScope() + ':' + f.id
      );
    } catch (e) {
      /* advisory index; failure does not affect export */
    }
  }
  async function unchanged(it) {
    const stamp = catalogStamp(it);
    if (!stamp) return false;
    const prev = await indexRead(it.id);
    return !!(
      prev &&
      prev.verified === true &&
      prev.version === EXPORTER_VERSION &&
      prev.stamp >= stamp
    );
  }

  // ── Export state, catalog, and selection ──
  const exportState = {
    panel: false,
    bulk: false,
    opts: (() => {
      const o = Object.assign(
        {
          time: true,
          timezone: true,
          sources: true,
          images: 'files',
          attachments: 'files',
          incremental: false
        },
        store.get('opts', {})
      );
      if (o.backupVersion !== EXPORTER_VERSION) {
        if (!o.backupVersion || !o.backupVersion.startsWith('ChatVault 4.7.')) {
          o.images = 'files';
          o.attachments = 'files';
          o.incremental = false;
        }
        o.backupVersion = EXPORTER_VERSION;
        store.set('opts', o);
      }
      return o;
    })(),
    fmt: ['zip', 'md', 'copy'].includes(store.get('fmt', 'zip')) ? store.get('fmt', 'zip') : 'zip',
    busy: null,
    msg: null,
    sel: new Map(),
    catalog: null,
    allLoading: false,
    note: '',
    job: null,
    done: null,
    showSk: false,
    confirmExit: false,
    navDir: 0,
    sourceProgress: null,
    sourceCtl: null,
    sourceDebug: [],
    sourceError: '',
    activeCtl: null,
    pendingExport: null,
    pickerSearch: '',
    dateFrom: '',
    dateTo: '',
    pickerLimit: MAX_PICKER_RENDER
  };

  function chatId() {
    let m;
    if (PLATFORM.id === 'dots') return dotsId(location.pathname);
    if (PLATFORM.id === 'chatgpt') {
      m = location.pathname.match(/\/c\/([0-9a-f-]{8,})/i);
      return m ? m[1] : null;
    }
    if (PLATFORM.id === 'claude') {
      m = location.pathname.match(/\/chat\/([^/?#]+)/i);
      return m ? m[1] : null;
    }
    if (PLATFORM.id === 'gemini') {
      m = location.pathname.match(/\/app\/([^/?#]+)/i);
      return m ? geminiKey(m[1]) : null;
    }
    if (PLATFORM.id === 'deepseek') {
      m = location.pathname.match(/\/a\/chat\/s\/([^/?#]+)/i);
      return m ? m[1] : null;
    }
    if (PLATFORM.id === 'notebook') {
      m = location.pathname.match(/\/notebook\/([^/?#]+)/i);
      return m ? m[1] : null;
    }
    return null;
  }

  const esc = (s) =>
    String(s).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );

  /* ---------- Каталог (Бүгд) ---------- */

  let catalogWarnings = [];
  function catalogWarn(msg) {
    catalogWarnings.push(String(msg).slice(0, 300));
    sourceTrace('catalog.warning', msg);
  }
  function ensureCatalog() {
    if (!PLATFORM.bulk)
      return Promise.resolve({ items: [], error: null, loading: false, ts: Date.now() });
    const c = exportState.catalog,
      scope = accountScope();
    if (c && c.scope === scope && (c.loading || Date.now() - c.ts < 300000)) return c.promise;
    if (c && c.scope !== scope) exportState.sel.clear();
    const cat = {
      items: [],
      groups: [],
      error: null,
      loading: true,
      ts: Date.now(),
      promise: null,
      scope
    };
    exportState.catalog = cat;
    catalogWarnings = [];
    cat.promise = (async () => {
      const map = new Map();
      try {
        await listPlatform(map);
      } catch (e) {
        cat.error = errText(e);
      }
      if (catalogWarnings.length)
        cat.error = [cat.error, ...catalogWarnings].filter(Boolean).join(' · ');
      cat.items = [...map.values()];
      if (PLATFORM.id === 'chatgpt') {
        const groups = new Map();
        for (const item of cat.items) {
          const gid = item && item._cvProjectId;
          if (!gid) continue;
          const title = String(item._cvProjectTitle || 'Project').trim() || 'Project';
          if (!groups.has(gid)) groups.set(gid, { id: gid, title, items: [] });
          groups.get(gid).items.push(item);
        }
        cat.groups = [...groups.values()].sort((a, b) => a.title.localeCompare(b.title));
      }
      cat.loading = false;
      cat.ts = Date.now();
      render();
      return cat;
    })();
    return cat.promise;
  }

  async function toggleAll(checked) {
    if (exportState.job) return;
    if (!checked) {
      exportState.sel.clear();
      syncRows();
      render();
      return;
    }
    exportState.allLoading = true;
    render();
    try {
      const cat = await ensureCatalog();
      if (
        cat.error &&
        !window.confirm(
          'Каталог бүрэн биш байж болно: ' +
            cat.error +
            '\nЗөвхөн олдсон ' +
            cat.items.length +
            ' бичлэгийг сонгох уу?'
        )
      )
        return;
      for (const c of cat.items) exportState.sel.set(c.id, c.title || c.id);
    } finally {
      exportState.allLoading = false;
      syncRows();
      render();
    }
  }

  function allState() {
    const c = exportState.catalog;
    if (!c || !c.items.length) return exportState.sel.size ? 1 : 0;
    const n = c.items.filter((x) => exportState.sel.has(x.id)).length;
    if (n === 0) return exportState.sel.size ? 1 : 0;
    return n === c.items.length ? 2 : 1;
  }

  function projectGroupState(id) {
    const c = exportState.catalog;
    const g = c && c.groups && c.groups.find((x) => x.id === id);
    if (!g || !g.items.length) return 0;
    const n = g.items.filter((x) => exportState.sel.has(x.id)).length;
    if (!n) return 0;
    return n === g.items.length ? 2 : 1;
  }

  function toggleProjectGroup(id, checked) {
    if (exportState.job) return;
    const c = exportState.catalog;
    const g = c && c.groups && c.groups.find((x) => x.id === id);
    if (!g) return;
    for (const item of g.items) {
      if (checked) exportState.sel.set(item.id, item.title || item.id);
      else exportState.sel.delete(item.id);
    }
    syncRows();
    render();
  }

  /* ---------- Sidebar checkbox ---------- */

  let mo = null;
  let syncT = 0;
  let lastId = null;

  function rowId(a) {
    const href = a.getAttribute('href') || '';
    let m;
    if (PLATFORM.id === 'chatgpt') {
      m = href.match(/\/c\/([0-9a-f-]{8,})/i);
      return m ? m[1] : null;
    }
    if (PLATFORM.id === 'claude') {
      m = href.match(/\/chat\/([^/?#]+)/i);
      return m ? m[1] : null;
    }
    if (PLATFORM.id === 'gemini') {
      m = href.match(/\/app\/([^/?#]+)/i);
      return m ? geminiKey(m[1]) : null;
    }
    if (PLATFORM.id === 'deepseek') {
      m = href.match(/\/a\/chat\/s\/([^/?#]+)/i);
      return m ? m[1] : null;
    }
    if (PLATFORM.id === 'notebook') {
      m = href.match(/\/notebook\/([^/?#]+)/i);
      return m ? m[1] : null;
    }
    return null;
  }

  function isSidebarLink(a) {
    if (host.contains(a)) return false;
    // Gemini Notebook uses notebook cards/list rows in main content, not a chat sidebar.
    if (PLATFORM.id === 'notebook') return !!rowId(a);
    if (a.closest('nav, aside, #history, [id*="sidebar" i]')) return true;
    return !a.closest('main') && a.getBoundingClientRect().left < 380;
  }

  function syncRows() {
    if (!exportState.bulk) return;
    if (!PLATFORM.rowQuery) return;
    document.querySelectorAll(PLATFORM.rowQuery).forEach((a) => {
      const id = rowId(a);
      if (!id || !isSidebarLink(a)) return;
      let cb = a.querySelector(':scope > .yx-cb');
      if (!cb) {
        cb = document.createElement('span');
        cb.className = 'yx-cb';
        cb.setAttribute('role', 'checkbox');
        a.classList.add('yx-row');
        a.appendChild(cb);
      }
      a.dataset.yxId = id;
      const on = exportState.sel.has(id);
      a.classList.toggle('yx-on', on);
      cb.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function startSync() {
    if (!PLATFORM.rowQuery) return;
    syncRows();
    mo = new MutationObserver(() => {
      clearTimeout(syncT);
      syncT = setTimeout(syncRows, 250);
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  function stopSync() {
    if (mo) mo.disconnect();
    mo = null;
    clearTimeout(syncT);
    document.querySelectorAll('.yx-cb').forEach((n) => n.remove());
    document.querySelectorAll('.yx-row').forEach((r) => r.classList.remove('yx-row', 'yx-on'));
    lastId = null;
  }

  function setSel(a, on) {
    const id = a.dataset.yxId;
    if (!id) return;
    if (on) exportState.sel.set(id, a.textContent.trim() || id);
    else exportState.sel.delete(id);
  }

  function toggleRow(a, shift) {
    const id = a.dataset.yxId || rowId(a);
    if (!id) return;
    const turnOn = !exportState.sel.has(id);
    const rows = [...document.querySelectorAll('a.yx-row')].filter((r) => r.dataset.yxId);
    const i = lastId ? rows.findIndex((r) => r.dataset.yxId === lastId) : -1;
    const j = rows.findIndex((r) => r.dataset.yxId === id);
    if (shift && i > -1 && j > -1) {
      const s = Math.min(i, j);
      const e = Math.max(i, j);
      for (let k = s; k <= e; k++) setSel(rows[k], turnOn);
    } else {
      setSel(a, turnOn);
    }
    lastId = id;
    syncRows();
    render();
  }

  /* ---------- Үйлдлүүд ---------- */

  let msgT = 0;
  // ── User-visible messages and redacted debug traces ──
  function setMsg(type, text) {
    exportState.msg = { type, text };
    clearTimeout(msgT);
    msgT = setTimeout(() => {
      exportState.msg = null;
      render();
    }, 6000);
  }

  function redactSourceDebug(v) {
    let s = String(v == null ? '' : v);
    s = s.replace(/([?&](?:at|f\.sid|SID|HSID|SSID|APISID|SAPISID)=)[^&\s]+/gi, '$1[redacted]');
    s = s.replace(/https?:\/\/([^\s/?#]+)([^\s?#]*)\?[^\s]*/gi, 'https://$1$2?[redacted]');
    return s.slice(0, 500);
  }
  function sourceTrace(stage, detail) {
    const row = {
      time: new Date().toISOString(),
      stage: String(stage || ''),
      detail: redactSourceDebug(detail)
    };
    exportState.sourceDebug.push(row);
    if (exportState.sourceDebug.length > 30)
      exportState.sourceDebug.splice(0, exportState.sourceDebug.length - 30);
    try {
      localStorage.setItem('yx:source-debug', JSON.stringify(exportState.sourceDebug));
    } catch (e) {}
    try {
      console.info('[ChatVault source]', row.stage, row.detail);
    } catch (e) {}
  }

  // ── Single-conversation export ──
  async function doSingle(kind) {
    const id = chatId();
    if (!id || exportState.busy || exportState.job) return;
    const transcriptOnly = kind === 'copy' || kind === 'txt';
    const imageMode = transcriptOnly ? 'none' : exportImageMode();
    const attachmentMode = transcriptOnly ? 'name' : exportState.opts.attachments;
    if (
      (kind === 'zip' || imageMode === 'files' || attachmentMode === 'files') &&
      typeof JSZip === 'undefined'
    ) {
      setMsg('err', 'ZIP сан ачаалагдаагүй. Хуудсаа шинэчилнэ үү.');
      render();
      return;
    }
    let clipboard;
    try {
      if (kind === 'copy') clipboard = reserveClipboard();
    } catch (e) {
      setMsg('err', errText(e));
      render();
      return;
    }
    exportState.busy = kind;
    exportState.msg = null;
    const ctl = newCtl((sec) => {
      exportState.msg = sec > 0 ? { type: '', text: '429: ' + sec + 'с хүлээж байна…' } : null;
      render();
    });
    exportState.activeCtl = ctl;
    const generating =
      PLATFORM.id === 'chatgpt' && !!document.querySelector('[data-testid="stop-button"]');
    render();
    try {
      const conv = await fetchPlatformConversation(id, ctl);
      if (ctl.cancelled) throw new Error('cancelled');
      if (chatId() !== id) throw new Error('Экспортын үед chat солигдсон. Дахин оролдоно уу.');
      if (PLATFORM.id === 'chatgpt')
        conv._cvRenderedAudit = renderedBranchCheck(conv, renderedChatMessages());
      const name = nameFor(conv);
      const opts = Object.assign({}, exportState.opts, {
        images: imageMode,
        attachments: attachmentMode,
        _transcriptOnly: transcriptOnly,
        _imageBudget: { used: 0, max: IMAGE_TOTAL_MAX }
      });
      if (generating)
        conv.exportIssues = [
          ...(conv.exportIssues || []),
          'Response was still generating when export began.'
        ];
      const prepared = await prepareConversationExport(conv, opts, ctl, 'images');
      if (preparedSize(prepared) > MAX_ZIP_BYTES)
        throw new Error('Нэг chat 128MB cap-аас давсан. Зургийг тусдаа татах горимоор оролдоно уу.');
      if (ctl.cancelled) throw new Error('cancelled');
      if (chatId() !== id) throw new Error('Экспортын үед chat солигдсон. Дахин оролдоно уу.');
      const warn = generating ? ' Хариулт үргэлжилж байгаа тул бүрэн биш байж болно.' : '';
      const fileNote =
        ' · ' +
        prepared.status +
        ' · ' +
        messageCountFromMarkdown(prepared.md) +
        ' мессеж · ' +
        new Blob([prepared.md]).size.toLocaleString() +
        ' bytes · зураг ' +
        prepared.imageCount +
        ' · дутуу ' +
        prepared.warnings.length;
      if (kind === 'copy') {
        await clipboard.commit(prepared.md);
        setMsg(
          prepared.warnings.length || generating ? 'err' : 'ok',
          'Clipboard-д хууллаа (текст).' + fileNote + warn
        );
      } else if (kind === 'txt') {
        const textName = name.replace(/\.md$/, '.txt');
        downloadBlob(
          textName,
          new Blob([textTranscript(prepared.md)], { type: 'text/plain;charset=utf-8' })
        );
        setMsg(
          prepared.warnings.length || generating ? 'err' : 'ok',
          'Таталт эхлүүлсэн: ' + textName + fileNote + warn
        );
      } else if (
        kind === 'zip' ||
        imageMode === 'files' ||
        exportState.opts.attachments === 'files' ||
        (prepared.assets && prepared.assets.length)
      ) {
        const packed = await makeSingleChatZip(name, prepared);
        if (ctl.cancelled) throw new Error('cancelled');
        if (chatId() !== id) throw new Error('Экспортын үед chat солигдсон. Дахин оролдоно уу.');
        downloadBlob(packed.name, packed.blob);
        setMsg(
          prepared.warnings.length || generating ? 'err' : 'ok',
          'Таталт эхлүүлсэн: ' + packed.name + fileNote + warn
        );
      } else {
        downloadText(name, prepared.md);
        setMsg(
          prepared.warnings.length || generating ? 'err' : 'ok',
          'Таталт эхлүүлсэн: ' + name + fileNote + warn
        );
      }
    } catch (e) {
      sourceTrace('single.error', errText(e));
      setMsg(ctl.cancelled ? '' : 'err', ctl.cancelled ? 'Экспорт зогслоо.' : errText(e));
    } finally {
      clipboard?.cancel();
      exportState.activeCtl = null;
      exportState.busy = null;
      render();
    }
  }

  // ── Notebook source export ──
  async function doNotebookSources(mode) {
    const id = chatId();
    if (
      PLATFORM.id !== 'notebook' ||
      !id ||
      exportState.busy ||
      !['original', 'indexed'].includes(mode)
    )
      return;
    if (typeof JSZip === 'undefined') {
      setMsg('err', 'ZIP сан ачаалагдаагүй байна. Хуудсаа refresh хийнэ үү.');
      return;
    }
    exportState.busy = 'sources';
    exportState.msg = null;
    exportState.sourceError = '';
    exportState.sourceDebug = [];
    exportState.sourceProgress = { done: 0, total: 0, wait: 0 };
    sourceTrace('start', 'notebook=' + id + ' jszip=' + (typeof JSZip !== 'undefined'));
    render();
    let sourceCancelled = false;
    const sourceAbort = new AbortController();
    const ctl = {
      get cancelled() {
        return sourceCancelled;
      },
      signal: sourceAbort.signal,
      cancel() {
        sourceCancelled = true;
        try {
          sourceAbort.abort();
        } catch (e) {}
      },
      onWait: (seconds) => {
        if (exportState.sourceProgress) exportState.sourceProgress.wait = seconds || 0;
        render();
      }
    };
    exportState.sourceCtl = ctl;
    try {
      const sources = await notebookSources(id, ctl);
      if (!sources.length) throw new Error('Энэ notebook-д source олдсонгүй.');
      sourceTrace('sources.ready', 'count=' + sources.length);
      exportState.sourceProgress = { done: 0, total: sources.length, wait: 0 };
      render();

      const zip = new JSZip();
      const used = new Set();
      let originalBytes = 0,
        indexedBytes = 0,
        exported = 0,
        failed = 0;
      const manifest = {
        notebook_id: id,
        notebook_title: cleanDocTitle() || 'Gemini Notebook',
        exported_at: new Date().toISOString(),
        source_count: sources.length,
        export_mode: mode,
        original_file_limits: {
          per_source_bytes: SOURCE_ORIGINAL_MAX,
          total_bytes: SOURCE_ORIGINAL_TOTAL_MAX
        },
        sources: []
      };

      for (let i = 0; i < sources.length; i++) {
        if (ctl.cancelled) break;
        const src = sources[i];
        const item = {
          id: src.id,
          title: src.title,
          type_code: src.type_code,
          source_url: src.url || null,
          viewer_url: src.viewer_url || null,
          original_download_available: !!src.download_url,
          content_mime: src.content_mime || null,
          word_count: src.word_count,
          exported_as: null,
          file: null
        };
        let done = false;
        if (mode === 'original' && src.download_url && originalBytes < SOURCE_ORIGINAL_TOTAL_MAX) {
          try {
            const remaining = SOURCE_ORIGINAL_TOTAL_MAX - originalBytes;
            const cap = Math.min(SOURCE_ORIGINAL_MAX, remaining);
            if (cap <= 0) throw new Error('Original файлын нийт memory-safe limit хүрсэн.');
            const got = await fetchSourceBlob(src.download_url, cap, src.content_mime, ctl.signal);
            if (!got.size) throw new Error('Original файл хоосон байна.');
            const ext = sourceMimeExt(src.content_mime) || sourceMimeExt(got.type);
            const path = uniqueZipPath(used, 'sources', sourceZipName(i, src.title, ext, !!ext));
            zip.file(path, got.blob, { binary: true, compression: 'STORE' });
            originalBytes += got.size;
            item.exported_as = 'original';
            item.file = path;
            item.bytes = got.size;
            done = true;
          } catch (e) {
            item.original_error = ctl.cancelled ? 'Цуцлагдсан' : errText(e);
            sourceTrace(
              'source.original.error',
              i + 1 + '/' + sources.length + ' ' + src.title + ' · ' + item.original_error
            );
          }
        } else if (mode === 'original')
          item.original_error = src.download_url
            ? 'Original файлын нийт memory-safe limit хүрсэн.'
            : 'Original файл байхгүй.';

        if (mode === 'indexed' && !ctl.cancelled) {
          try {
            const full = await notebookSourceFulltext(id, src, ctl);
            const text = String(full.content || '');
            if (text.trim()) {
              const path = uniqueZipPath(
                used,
                'sources',
                sourceZipName(i, full.title || src.title, '.txt', true)
              );
              const size = new Blob([text]).size;
              if (size > 4 * 1024 * 1024 || indexedBytes + size > 64 * 1024 * 1024)
                throw new Error('Indexed text 4MB/source, 64MB/ZIP cap хэтэрсэн.');
              zip.file(path, text, { compression: 'DEFLATE' });
              indexedBytes += size;
              item.exported_as = 'indexed-text';
              item.file = path;
              item.characters = text.length;
              done = true;
            } else {
              item.fulltext_error = 'GET_SOURCE content хоосон байсан. Raw RPC ZIP-д хадгалаагүй.';
            }
          } catch (e) {
            item.fulltext_error = ctl.cancelled ? 'Цуцлагдсан' : errText(e);
            sourceTrace(
              'source.fulltext.error',
              i + 1 + '/' + sources.length + ' ' + src.title + ' · ' + item.fulltext_error
            );
          }
        }
        if (done) exported++;
        else {
          item.exported_as = 'failed';
          failed++;
        }
        manifest.sources.push(item);
        if (exportState.sourceProgress) {
          exportState.sourceProgress.done = i + 1;
          exportState.sourceProgress.wait = 0;
        }
        render();
        if (ctl.cancelled) break;
        await sleep(120);
      }

      manifest.partial = ctl.cancelled || failed > 0;
      manifest.exported = exported;
      manifest.failed = failed;
      zip.file('manifest.json', JSON.stringify(manifest, null, 2), { compression: 'DEFLATE' });
      if (!exported)
        throw new Error(
          ctl.cancelled ? 'Зогслоо; хадгалах source байхгүй.' : 'Нэг ч source экспортлож чадсангүй.'
        );
      exportState.sourceProgress = { done: sources.length, total: sources.length, wait: 0, pack: true };
      sourceTrace('zip.pack', 'exported=' + exported + ' failed=' + failed);
      render();
      const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      });
      const notebookTitle = sanitizeName(cleanDocTitle() || 'Gemini-Notebook');
      const outName = 'gemini-notebook-sources-' + mode + '_' + ymd() + '_' + notebookTitle + '.zip';
      sourceTrace('zip.ready', 'bytes=' + blob.size + ' file=' + outName);
      downloadBlob(outName, blob);
      sourceTrace('download.trigger', outName);
      exportState.sourceError = '';
      setMsg(
        ctl.cancelled || failed ? 'err' : 'ok',
        (ctl.cancelled ? 'Дуусаагүй source архив татагдлаа: ' : 'Source татагдлаа: ') +
          exported +
          '/' +
          sources.length +
          (failed ? ' · алдаа ' + failed : '')
      );
    } catch (e) {
      if (ctl.cancelled || (e && e.name === 'AbortError') || (e && e.message === 'cancelled')) {
        exportState.sourceError = '';
        sourceTrace('cancel', 'user');
        exportState.msg = { type: '', text: 'Source таталт зогслоо.' };
      } else {
        exportState.sourceError = errText(e);
        sourceTrace('fatal', exportState.sourceError);
        exportState.msg = { type: 'err', text: exportState.sourceError };
      }
    } finally {
      exportState.busy = null;
      exportState.sourceProgress = null;
      exportState.sourceCtl = null;
      render();
    }
  }

  // ── Bulk export and cancellation ──
  function enterBulk() {
    if (!PLATFORM.bulk) return;
    exportState.navDir = 1;
    exportState.bulk = true;
    exportState.panel = true;
    exportState.msg = null;
    exportState.done = null;
    exportState.note = '';
    startSync();
    ensureCatalog();
  }

  function exitBulk() {
    stopSync();
    exportState.navDir = -1;
    exportState.bulk = false;
    exportState.panel = true;
    exportState.confirmExit = false;
    setTimeout(() => {
      if (exportState.bulk || exportState.job) return;
      exportState.sel.clear();
      exportState.done = null;
      exportState.pendingExport = null;
      exportState.showSk = false;
      exportState.note = '';
    }, 190);
  }

  function paint() {
    const j = exportState.job;
    if (!j) return;
    const t = root.getElementById('pgText');
    if (!t) return;
    t.textContent =
      j.stage === 'pack'
        ? 'Файл бэлтгэж байна…'
        : j.cancel
          ? 'Зогсоож байна…'
          : 'Татаж байна ' + j.done + '/' + j.total;
    t.title = j.name || '';
    const f = root.getElementById('pgFill');
    if (f) f.style.width = (j.total ? Math.round((j.done / j.total) * 100) : 0) + '%';
    const w = root.getElementById('pgWait');
    if (w) w.textContent = j.wait > 0 ? '429: ' + j.wait + 'с хүлээж байна' : '';
  }

  function preparedSize(f) {
    return (
      new Blob([f.md || '']).size + (f.assets || []).reduce((n, a) => n + (a.blob ? a.blob.size : 0), 0)
    );
  }
  function messageCountFromMarkdown(md) {
    const m = String(md).match(/^message_count:\s*(\d+)$/m);
    return m ? Number(m[1]) : 0;
  }

  async function savePart(files, stamp, job, isPartial) {
    if (!files.length) return 0;
    if (typeof JSZip === 'undefined') throw new Error('ZIP сан ачаалагдаагүй.');
    files.sort((a, b) => a.ts - b.ts);
    const chunks = await makeZips(files, stamp);
    for (const packed of chunks) {
      job.parts++;
      const name =
        PLATFORM.slug +
        '-export_' +
        stamp +
        '_part-' +
        String(job.parts).padStart(4, '0') +
        (isPartial ? '_partial' : '') +
        '.zip';
      downloadBlob(name, packed.blob);
      // Advisory: download was initiated, not verified as completed by the browser.
      // No verified on-disk receipt: do not mark this download as a completed backup.
      // File counts are computed from the successful set; part numbers remain global.
      await sleep(500);
    }
    files.length = 0;
    job.bufferBytes = 0;
    return chunks.length;
  }

  async function savePending() {
    const pending = exportState.pendingExport;
    if (!pending || exportState.busy) return;
    exportState.busy = 'partial';
    render();
    try {
      if (pending.fmt === 'zip') await savePart(pending.files, pending.stamp, pending.job, true);
      else {
        const name = PLATFORM.slug + '-export_' + pending.stamp + '_partial.md';
        downloadText(name, pending.files.map((f) => f.md).join(SEP));
        pending.files.length = 0;
      }
      exportState.pendingExport = null;
      if (exportState.done)
        exportState.done.text = 'Хэсэгчилсэн файл хадгалагдлаа. Үлдсэн сонголт хадгалагдсан.';
    } catch (e) {
      setMsg('err', errText(e));
    } finally {
      exportState.busy = null;
      render();
    }
  }

  async function runJob() {
    if (exportState.job || exportState.busy || exportState.pendingExport || !exportState.sel.size)
      return;
    const imageMode = exportImageMode();
    const realFiles = imageMode === 'files' || exportState.opts.attachments === 'files';
    const items = [...exportState.sel].map(([id, title]) => ({ id, title }));
    const fmt = realFiles ? 'zip' : exportState.fmt;
    if (fmt === 'zip' && typeof JSZip === 'undefined') {
      exportState.note = 'ZIP сан ачаалагдаагүй.';
      render();
      return;
    }
    let clipboard;
    try {
      if (fmt === 'copy') clipboard = reserveClipboard();
    } catch (e) {
      exportState.note = errText(e);
      render();
      return;
    }
    try {
      const abort = new AbortController();
      const job = (exportState.job = {
        total: items.length,
        done: 0,
        skipped: [],
        stage: 'fetch',
        wait: 0,
        cancel: false,
        name: '',
        bufferBytes: 0,
        parts: 0,
        saved: 0,
        warnings: 0,
        abort: () => {
          try {
            abort.abort();
          } catch (e) {}
        }
      });
      exportState.done = null;
      exportState.pendingExport = null;
      exportState.showSk = false;
      exportState.note = '';
      const ctl = {
        get cancelled() {
          return job.cancel;
        },
        signal: abort.signal,
        onWait: (s) => {
          job.wait = s;
          paint();
        }
      };
      const stamp = ymd();
      const files = [],
        completed = new Set();
      let unchangedCount = 0;
      const opts = Object.assign({}, exportState.opts, {
        images: imageMode,
        attachments: attachmentMode,
        _transcriptOnly: transcriptOnly,
        _imageBudget: { used: 0, max: IMAGE_TOTAL_MAX }
      });
      render();
      let fatal = null;
      for (const it of items) {
        if (job.cancel) break;
        job.name = it.title;
        paint();
        try {
          const cat = exportState.catalog && exportState.catalog.items.find((x) => x.id === it.id);
          if (exportState.opts.incremental && cat && (await unchanged(cat))) {
            completed.add(it.id);
            unchangedCount++;
            job.done++;
            paint();
            continue;
          }
          const conv = await fetchPlatformConversation(it.id, ctl);
          if (!conv.__normalized) {
            const cat = exportState.catalog && exportState.catalog.items.find((x) => x.id === it.id);
            if (cat) {
              conv._cvProjectTitle = cat._cvProjectTitle || conv._cvProjectTitle;
              conv._cvProjectId = cat._cvProjectId || conv._cvProjectId;
            }
          }
          if (job.cancel) break;
          // Each conversation is self-contained; per-file image safety budget resets here.
          opts._imageBudget.used = 0;
          const name = nameFor(conv);
          const base =
            sanitizeName(name.replace(/\.md$/i, '')) +
            '-' +
            Array.from(new TextEncoder().encode(String(it.id)), (b) =>
              b.toString(16).padStart(2, '0')
            ).join('');
          const prepared = await prepareConversationExport(conv, opts, ctl, 'images/' + base);
          if (job.cancel) break;
          const skips = conv.__normalized
            ? Number(conv.skippedMessages || 0)
            : Object.values(skippedGpt(conv)).reduce((a, b) => a + b, 0);
          const f = {
            id: it.id,
            title: conv.title,
            name,
            md: prepared.md,
            assets: prepared.assets,
            catalogUpdated: catalogStamp(cat),
            messageCount: messageCountFromMarkdown(prepared.md),
            skippedMessages: skips,
            imageCount: prepared.imageCount,
            imageFailed: prepared.imageFailed,
            warnings: prepared.warnings,
            status: prepared.status,
            ts: conv.create_time || 0,
            updated: conv.update_time || conv.updated_at || null
          };
          const bytes = preparedSize(f);
          if (bytes > MAX_ZIP_BYTES)
            throw new Error(
              'Нэг чат ' +
                Math.ceil(bytes / 1048576) +
                'MB: нэг ZIP хэсгийн хязгаар давсан. Хэмжээг багасгаж дахин оролдоно уу.'
            );
          // Flush before and after a large item to keep the live buffer bounded.
          if (
            fmt === 'zip' &&
            files.length &&
            (job.bufferBytes + bytes > ROLLING_PART_BYTES || files.length >= MAX_ZIP)
          ) {
            job.stage = 'pack';
            paint();
            await savePart(files, stamp, job, false);
            job.stage = 'fetch';
          }
          files.push(f);
          job.bufferBytes += bytes;
          job.warnings += f.warnings.length;
          completed.add(it.id);
          if (fmt === 'zip' && (job.bufferBytes >= ROLLING_PART_BYTES || files.length >= MAX_ZIP)) {
            job.stage = 'pack';
            paint();
            await savePart(files, stamp, job, false);
            job.stage = 'fetch';
          }
        } catch (e) {
          if (job.cancel) break;
          if (e && e.name === 'AbortError') {
            fatal = e;
            break;
          }
          sourceTrace('bulk.item.error', it.id + ' ' + errText(e));
          job.skipped.push({ id: it.id, title: it.title, reason: errText(e) });
        }
        job.done++;
        job.wait = 0;
        paint();
        if (!job.cancel) await sleep(150);
      }
      const remaining = new Map(
        items.filter((it) => !completed.has(it.id)).map((it) => [it.id, it.title])
      );
      for (const sk of job.skipped) remaining.set(sk.id, sk.title);
      exportState.sel = remaining;
      const finish = (kind, msg, pending) => {
        exportState.job = null;
        exportState.pendingExport = pending || null;
        exportState.done = { kind, text: msg, skipped: job.skipped, partial: !!pending };
        syncRows();
        render();
      };
      if (job.cancel || fatal) {
        const pending = files.length ? { files, fmt, stamp, job } : null;
        return finish(
          job.cancel ? 'cancel' : 'err',
          (job.cancel ? 'Зогслоо' : errText(fatal)) +
            ' · ' +
            completed.size +
            '/' +
            job.total +
            ' боловсруулсан · ' +
            job.parts +
            ' ZIP аль хэдийн татсан' +
            (pending ? ' · Бэлтгэсэн үр дүнг одоо хадгалах боломжтой.' : ''),
          pending
        );
      }
      if (!completed.size) return finish('err', 'Нэг ч бичлэг экспортлоогүй.');
      if (unchangedCount === completed.size)
        return finish('ok', unchangedCount + ' бичлэг өөрчлөгдөөгүй; шинэ файл шаардлагагүй.');
      job.stage = 'pack';
      render();
      try {
        let extra = '';
        if (fmt === 'zip') {
          if (files.length) await savePart(files, stamp, job, false);
          extra = ' · ' + job.parts + ' ZIP';
        } else {
          if (job.bufferBytes > MAX_ZIP_BYTES)
            throw new Error(
              'Нэг Markdown/clipboard 128MB cap хэтэрлээ; ZIP форматаар хэсэгчилж экспортлоно уу.'
            );
          const txt = files.map((f) => f.md).join(SEP);
          const name = PLATFORM.slug + '-export_' + stamp + '_' + files.length + '.md';
          if (fmt === 'md') {
            downloadText(name, txt);
          } else await clipboard.commit(txt);
        }
        const warnings = job.warnings;
        finish(
          job.skipped.length || warnings || (exportState.catalog && exportState.catalog.error)
            ? 'err'
            : 'ok',
          '✓ ' +
            (completed.size - unchangedCount) +
            ' бичлэг · ' +
            (fmt === 'copy' ? 'хуулсан' : 'татсан') +
            extra +
            (unchangedCount ? ' · ' + unchangedCount + ' өөрчлөгдөөгүй' : '') +
            (job.skipped.length ? ' · ' + job.skipped.length + ' алгассан' : '') +
            (warnings ? ' · PARTIAL: ' + warnings + ' warning(s)' : ' · COLLECTED_UNVERIFIED') +
            (exportState.catalog && exportState.catalog.error ? ' · catalog PARTIAL' : '')
        );
      } catch (e) {
        const pending = files.length ? { files, fmt, stamp, job } : null;
        finish('err', errText(e) + (pending ? ' · Бэлтгэсэн файлыг хадгалах боломжтой.' : ''), pending);
      }
    } finally {
      clipboard?.cancel();
    }
  }

  /* ---------- UI ---------- */

  const DOC_CSS =
    '.yx-row{position:relative !important;padding-inline-start:34px !important}' +
    '.yx-cb{position:absolute;inset-inline-start:9px;top:50%;margin-top:-8px;width:16px;height:16px;box-sizing:border-box;border:1.5px solid #8a8178;border-radius:4px;background:transparent;cursor:pointer;z-index:5;display:block}' +
    '.yx-cb:hover{border-color:#8a5a3b}' +
    '.yx-on{background:rgba(138,90,59,.18) !important}' +
    '.yx-on>.yx-cb{background:#8a5a3b;border-color:#8a5a3b}' +
    '.yx-on>.yx-cb::after{content:"";position:absolute;left:2.5px;top:2px;width:7px;height:4px;border-left:2px solid #fff;border-bottom:2px solid #fff;transform:rotate(-45deg)}';

  const CSS = `
*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif}
.w{--bg:#fff;--fg:#1c1917;--mut:#78716c;--bd:#e7e2dc;--bd2:#d6cfc7;--acc:#8a5a3b;--soft:#f5f1ed;--pri:#1c1917;--prif:#fff;--err:#b42318;--ok:#2f6f3e;--warn:#9a6700;--sh:0 8px 28px rgba(0,0,0,.16)}
.w[data-theme=dark]{--bg:#2a2724;--fg:#ece7e1;--mut:#a39a91;--bd:#3d3833;--bd2:#524b44;--acc:#c9966f;--soft:#35312d;--pri:#ece7e1;--prif:#1c1917;--err:#f19a8f;--ok:#8fd19e;--warn:#e3b341;--sh:0 8px 28px rgba(0,0,0,.5)}
button{font:inherit;color:inherit}
button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
input[type=checkbox]{accent-color:var(--acc);width:15px;height:15px;margin:0;cursor:pointer}
.fab{position:fixed;right:20px;bottom:24px;width:44px;height:44px;padding:0;border-radius:50%;border:1px solid var(--bd2);background:var(--bg);color:var(--fg);box-shadow:var(--sh);display:flex;align-items:center;justify-content:center;cursor:pointer}
.fab:hover{background:var(--soft)}
.panel{position:fixed;right:20px;bottom:80px;width:300px;height:280px;max-width:calc(100vw - 32px);max-height:calc(100vh - 112px);overflow:hidden;background:var(--bg);color:var(--fg);border:1px solid var(--bd2);border-radius:14px;box-shadow:var(--sh);font-size:14px}
.viewport{position:relative;width:100%;height:100%;overflow:hidden;border-radius:13px;background:var(--bg)}
.workspace{position:absolute;inset:0;padding:6px;background:var(--bg);overflow:hidden;will-change:transform;backface-visibility:hidden}
.main-workspace{overflow:auto}
.ws-hidden{visibility:hidden;pointer-events:none}
.ws-active{transform:translateX(0);visibility:visible;pointer-events:auto}
.ws-out-left{z-index:1;pointer-events:none;animation:yxOutLeft .18s cubic-bezier(.2,.8,.2,1) both}
.ws-in-right{z-index:2;animation:yxInRight .18s cubic-bezier(.2,.8,.2,1) both}
.ws-out-right{z-index:1;pointer-events:none;animation:yxOutRight .18s cubic-bezier(.2,.8,.2,1) both}
.ws-in-left{z-index:2;animation:yxInLeft .18s cubic-bezier(.2,.8,.2,1) both}
@keyframes yxOutLeft{from{transform:translateX(0)}to{transform:translateX(-100%)}}
@keyframes yxInRight{from{transform:translateX(100%)}to{transform:translateX(0)}}
@keyframes yxOutRight{from{transform:translateX(0)}to{transform:translateX(100%)}}
@keyframes yxInLeft{from{transform:translateX(-100%)}to{transform:translateX(0)}}
.hd{height:43px;display:flex;align-items:center;gap:8px;padding:7px 8px 6px}
.brand{width:23px;height:23px;flex:0 0 23px;border-radius:6px;display:block}
.hmeta{min-width:0;flex:1}
.hact{display:flex;align-items:center;gap:3px}
.t{font-size:13px;font-weight:650;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.s{font-size:10.5px;color:var(--mut);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mainbody{padding:2px 2px 6px}
.actionline{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;margin:1px 2px 0}
.actionline.solo{grid-template-columns:minmax(0,1fr)}
.hero{min-width:0;height:48px;border:0;border-radius:10px;padding:0 12px;background:var(--pri);color:var(--prif);display:flex;align-items:center;gap:10px;text-align:left;cursor:pointer}
.hero:hover:not(:disabled){filter:brightness(.94)}
.hero:disabled{opacity:.38;cursor:default}
.hero svg{flex:0 0 18px}
.hero-copy{min-width:0;display:flex;flex-direction:column;gap:1px}
.hero-title{font-size:13px;font-weight:700;line-height:1.2}
.hero-sub{font-size:10.5px;line-height:1.25;opacity:.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.copybtn{width:42px;height:48px;border:1px solid var(--bd2);border-radius:10px;background:var(--bg);color:var(--fg);display:flex;align-items:center;justify-content:center;cursor:pointer}
.copybtn:hover:not(:disabled){background:var(--soft)}
.copybtn:disabled{opacity:.38;cursor:default}
.setting-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:7px 2px 0;min-height:30px}
.setting-label{font-size:11px;font-weight:600;color:var(--mut);white-space:nowrap}
.seg{display:flex;align-items:center;gap:2px;padding:2px;border:1px solid var(--bd);border-radius:9px;background:var(--soft);min-width:0}
.seg button{height:24px;border:0;border-radius:6px;padding:0 8px;background:transparent;color:var(--mut);font-size:10.5px;font-weight:600;white-space:nowrap;cursor:pointer}
.seg button:hover:not(:disabled):not([aria-pressed=true]){color:var(--fg)}
.seg button[aria-pressed=true]{background:var(--bg);color:var(--fg);box-shadow:0 1px 3px rgba(0,0,0,.12)}
.seg button:disabled{opacity:.35;cursor:default}
.seg-image{flex:1;max-width:206px}
.seg-image button{flex:1;min-width:0;padding-inline:5px}
.seg-format{width:100%}
.seg-format button{flex:1;min-width:0;padding-inline:4px}
.chips{display:flex;align-items:center;gap:6px;margin:7px 2px 0;min-height:27px}
.chip{height:27px;padding:0 8px;border:1px solid var(--bd);border-radius:8px;background:var(--bg);display:flex;align-items:center;gap:5px;font-size:10.5px;color:var(--mut);cursor:pointer;white-space:nowrap}
.chip:hover{background:var(--soft);color:var(--fg)}
.chip input{width:13px;height:13px}
.navstack{display:flex;flex-direction:column;gap:4px;margin:7px 2px 0}
.navrow{width:100%;min-height:34px;padding:6px 8px;border:1px solid var(--bd);border-radius:9px;background:var(--bg);display:flex;align-items:center;gap:8px;text-align:left;cursor:pointer}
.navrow:hover:not(:disabled){background:var(--soft)}
.navrow:disabled{opacity:.42;cursor:default}
.navicon{width:22px;height:22px;flex:0 0 22px;border-radius:6px;background:var(--soft);display:flex;align-items:center;justify-content:center;color:var(--mut)}
.navicon svg{width:15px;height:15px}
.navcopy{min-width:0;flex:1}
.navtitle{font-size:11.5px;font-weight:650;line-height:1.2}
.navsub{font-size:10px;color:var(--mut);line-height:1.2;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.navmeta{font-size:10px;color:var(--mut);white-space:nowrap}
.msg{margin:6px 5px 1px;padding:5px 7px;border-radius:7px;background:var(--soft);font-size:10.5px;line-height:1.35;color:var(--mut)}
.msg.ok{color:var(--ok)}
.msg.err{color:var(--err)}
.srcdiag{margin:6px 4px 1px;padding:6px 7px;border:1px solid color-mix(in srgb,var(--err) 35%,var(--bd));border-radius:8px;color:var(--err);font-size:10px;line-height:1.35;display:flex;align-items:flex-start;gap:6px}
.srcdiag span{flex:1;min-width:0;overflow-wrap:anywhere}
.srcdiag .lnk{padding:0;white-space:nowrap;color:var(--err)}
.bulkbox{height:calc(100% - 43px);padding:7px 8px 8px;display:flex;flex-direction:column;gap:6px;border-top:1px solid var(--bd);font-size:11px;overflow:hidden}
.bulk-top{display:flex;align-items:center;gap:6px;min-height:27px}
.all{display:flex;align-items:center;gap:5px;cursor:pointer;white-space:nowrap;font-weight:600}
.bulk-miniopts{display:flex;align-items:center;gap:4px}
.miniopt{height:24px;padding:0 5px;border-radius:7px;display:flex;align-items:center;gap:3px;color:var(--mut);font-size:9.5px;cursor:pointer;white-space:nowrap}
.miniopt:hover{background:var(--soft);color:var(--fg)}
.miniopt input{width:12px;height:12px}
.sp{flex:1}
.bulk-picker{flex:1;min-height:0;display:flex;overflow:hidden}
.bulk-guidance{width:100%;border:1px dashed var(--bd2);border-radius:9px;display:flex;align-items:center;justify-content:center;padding:10px;text-align:center;color:var(--mut);font-size:10.5px;line-height:1.4}
.bulk-settings{display:flex;flex-direction:column;gap:5px}
.bulk-setting{display:grid;grid-template-columns:46px minmax(0,1fr);align-items:center;gap:7px}
.bulk-setting>span{font-size:10px;font-weight:650;color:var(--mut)}
.bulk-go{height:36px;border:0;border-radius:9px;background:var(--pri);color:var(--prif);padding:0 11px;display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11.5px;font-weight:700;cursor:pointer}
.bulk-go:hover:not(:disabled){filter:brightness(.94)}
.bulk-go:disabled{opacity:.35;cursor:default}
.bulk-go small{font-size:9.5px;font-weight:500;opacity:.72;white-space:nowrap}
.bulk-hint{font-size:9.5px;line-height:1.25;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stateview{height:100%;display:flex;flex-direction:column;justify-content:center;gap:9px;padding:12px 6px}
.state-title{font-size:12px;font-weight:650;line-height:1.35}
.state-sub{font-size:10px;color:var(--mut);line-height:1.35}
.state-actions{display:flex;align-items:center;gap:6px}
.state-actions .sec,.state-actions .pri{flex:1}
.trk{width:100%;height:5px;border-radius:999px;background:var(--bd);overflow:hidden}
.trk span{display:block;height:100%;width:0;background:var(--acc);transition:width .2s}
.warn{color:var(--warn)}
.ok{color:var(--ok)}
.err{color:var(--err)}
.sk{max-height:94px;overflow:auto;font-size:10px;line-height:1.4;border-top:1px solid var(--bd);padding-top:5px}
.sk span{color:var(--mut)}
.picker-tools{display:flex;gap:3px;flex-wrap:wrap;margin:0 0 4px}.picker-tools input{min-width:0;width:76px;font-size:10px;border:1px solid var(--bd);border-radius:5px;background:var(--bg);color:var(--fg)}.picker-tools input[type=search]{width:100%;flex:1 1 100%}.cv-list{width:100%;height:100%;overflow:auto;border:1px solid var(--bd);border-radius:9px;background:var(--bg)}
.cv-item{display:flex;align-items:center;gap:7px;padding:5px 7px;border-bottom:1px solid var(--bd);cursor:pointer;min-width:0;min-height:29px}
.cv-item:last-child{border-bottom:0}
.cv-item:hover{background:var(--soft)}
.cv-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.foldermark{width:17px;flex:0 0 17px;display:flex;color:var(--mut)}
.foldermark svg{width:15px;height:15px}
.cv-main{flex:1;min-width:0}
.cv-meta{flex:0 0 auto;font-size:9.5px;color:var(--mut)}
select{font:inherit;font-size:11px;color:var(--fg);background:var(--bg);border:1px solid var(--bd2);border-radius:8px;padding:5px 7px;cursor:pointer}
select:disabled{opacity:.5;cursor:default}
.pri{border:0;border-radius:8px;padding:6px 12px;background:var(--pri);color:var(--prif);font-weight:650;cursor:pointer}
.pri:disabled{opacity:.35;cursor:default}
.sec{border:1px solid var(--bd2);border-radius:8px;padding:5px 10px;background:var(--bg);cursor:pointer}
.sec:hover:not(:disabled){background:var(--soft)}
.sec:disabled{opacity:.4;cursor:default}
.lnk{border:0;background:none;padding:4px;color:var(--mut);font-size:10.5px;cursor:pointer}
.lnk:hover:not(:disabled){color:var(--fg)}
.lnk:disabled{opacity:.4;cursor:default}
.ico{border:0;background:none;padding:4px;color:var(--mut);cursor:pointer;display:flex}
.ico:hover{color:var(--fg)}
`;

  const ico = (p) =>
    '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    p +
    '</svg>';
  // ── UI icons and document mounting ──
  const uiIcons = {
    dl: ico(
      '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><path d="M7 11l5 5l5-5"/><path d="M12 4v12"/>'
    ),
    copy: ico(
      '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'
    ),
    list: ico(
      '<path d="M3.5 5.5l1.5 1.5l2.5-2.5"/><path d="M3.5 11.5l1.5 1.5l2.5-2.5"/><path d="M3.5 17.5l1.5 1.5l2.5-2.5"/><path d="M11 6h9"/><path d="M11 12h9"/><path d="M11 18h9"/>'
    ),
    sources: ico('<path d="M4 4h6l2 2h8v14H4z"/><path d="M8 11h8"/><path d="M8 15h6"/>'),
    x: ico('<path d="M18 6l-12 12"/><path d="M6 6l12 12"/>'),
    back: ico('<path d="M15 18l-6-6l6-6"/><path d="M9 12h10"/>')
  };

  const host = document.createElement('div');
  host.id = 'yx-root';
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483000';
  const root = host.attachShadow({ mode: 'open' });
  const wrap = document.createElement('div');
  wrap.className = 'w';
  wrap.appendChild(Object.assign(document.createElement('div'), { id: 'ui' }));

  function addCSS(target, css) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      target.adoptedStyleSheets = [...target.adoptedStyleSheets, sheet];
    } catch (e) {
      const st = document.createElement('style');
      st.textContent = css;
      (target === document ? document.head : target).appendChild(st);
    }
  }

  const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function theme() {
    const h = document.documentElement;
    if (h.classList.contains('dark')) return 'dark';
    if (h.classList.contains('light')) return 'light';
    const bg = getComputedStyle(document.body).backgroundColor || getComputedStyle(h).backgroundColor;
    const rgb = bg.match(/rgba?\((\d+)[, ]+([0-9]+)[, ]+([0-9]+)/);
    if (rgb && Number(rgb[1]) + Number(rgb[2]) + Number(rgb[3]) > 0) {
      const luminosity = [rgb[1], rgb[2], rgb[3]].reduce(
        (a, x, i) => a + [0.2126, 0.7152, 0.0722][i] * Number(x),
        0
      );
      return luminosity < 128 ? 'dark' : 'light';
    }
    return darkMQ && darkMQ.matches ? 'dark' : 'light';
  }

  function fabHTML() {
    return (
      '<button class="fab" data-act="toggle" aria-label="ChatVault экспорт" aria-expanded="' +
      exportState.panel +
      '" title="Export (Ctrl+Shift+E)">' +
      uiIcons.dl +
      '</button>'
    );
  }

  function faviconURL() {
    const el = document.querySelector('link[rel~="icon"]');
    return (el && el.href) || ORIGIN + '/favicon.ico';
  }
  function exportImageMode() {
    return PLATFORM.id === 'notebook'
      ? 'none'
      : ['none', 'base64', 'files'].includes(exportState.opts.images)
        ? exportState.opts.images
        : 'none';
  }
  function sourceOptionSupported() {
    return PLATFORM.id === 'chatgpt' || PLATFORM.id === 'deepseek';
  }
  function imageModeSelect() {
    if (PLATFORM.id === 'notebook') return '';
    const mode = exportImageMode();
    const item = (v, label, title) =>
      '<button type="button" data-act="img-mode" data-value="' +
      v +
      '" aria-pressed="' +
      (mode === v) +
      '" title="' +
      esc(title || label) +
      '">' +
      label +
      '</button>';
    return (
      '<div class="seg seg-image" role="group" aria-label="Зураг export">' +
      item('none', 'Үгүй', 'Зураггүй') +
      item('base64', 'Base64', 'Зургийг Markdown дотор Base64-аар оруулах') +
      item('files', 'Тусдаа', 'Зургийг тусдаа бодит файл болгон ZIP-д хийх') +
      '</div>'
    );
  }
  function attachmentModeSelect() {
    const mode = ['name', 'inline', 'files'].includes(exportState.opts.attachments)
      ? exportState.opts.attachments
      : 'name';
    return (
      '<div class="seg" role="group" aria-label="Хавсралтын горим">' +
      [
        ['name', 'Нэр'],
        ['inline', 'Дотор'],
        ['files', 'Файл']
      ]
        .map(
          ([v, label]) =>
            '<button type="button" data-act="attachment-mode" data-value="' +
            v +
            '" aria-pressed="' +
            (mode === v) +
            '">' +
            label +
            '</button>'
        )
        .join('') +
      '</div>'
    );
  }
  function formatSegment(forceZip) {
    const mode = forceZip ? 'zip' : exportState.fmt;
    const item = (v, label) =>
      '<button type="button" data-act="fmt-mode" data-value="' +
      v +
      '" aria-pressed="' +
      (mode === v) +
      '" ' +
      (forceZip && v !== 'zip' ? 'disabled title="Тусдаа зураг mode ZIP шаарддаг"' : '') +
      '>' +
      label +
      '</button>';
    return (
      '<div class="seg seg-format" role="group" aria-label="Гаргалтын төрөл">' +
      item('zip', 'ZIP') +
      item('md', 'Нэг .md') +
      item('copy', 'Хуулах') +
      '</div>'
    );
  }
  function optionChips() {
    const rows = [
      '<label class="chip"><input type="checkbox" data-opt="time" ' +
        (exportState.opts.time ? 'checked' : '') +
        '>Цаг</label>',
      '<label class="chip" title="Export-ийн local timezone-ийг metadata-д бичнэ"><input type="checkbox" data-opt="timezone" ' +
        (exportState.opts.timezone ? 'checked' : '') +
        '>TZ</label>'
    ];
    if (sourceOptionSupported()) {
      rows.push(
        '<label class="chip"><input type="checkbox" data-opt="sources" ' +
          (exportState.opts.sources ? 'checked' : '') +
          '>Эх сурвалж</label>'
      );
    }
    return '<div class="chips">' + rows.join('') + '</div>';
  }
  function mainWorkspaceHTML() {
    const id = chatId();
    const off = !id || exportState.busy ? 'disabled' : '';
    const title = id
      ? cleanDocTitle() || document.title || 'Chat'
      : PLATFORM.id === 'notebook'
        ? 'Notebook нээгдээгүй байна'
        : 'Chat нээгдээгүй байна';
    const logo = '<img class="brand" src="' + esc(faviconURL()) + '" alt="' + esc(PLATFORM.name) + '">';
    const imageMode = exportImageMode();
    const downloadTitle =
      imageMode === 'files' || exportState.opts.attachments === 'files' ? 'ZIP татах' : '.md татах';
    const downloadSub =
      imageMode === 'files'
        ? '.md + images/'
        : imageMode === 'base64'
          ? 'Base64 зурагтай Markdown'
          : PLATFORM.id === 'notebook'
            ? 'Notebook chat · Markdown'
            : 'Markdown файл';
    const copyButton =
      '<button class="copybtn" data-act="copy" ' +
      off +
      ' aria-label="Чатын текстийг Clipboard-д хуулах" title="Текст ба хавсралтын нэрийг хуулах">' +
      uiIcons.copy +
      '</button>';
    const attachSetting =
      PLATFORM.id !== 'notebook'
        ? '<div class="setting-row"><span class="setting-label">Хавсралт</span>' +
          attachmentModeSelect() +
          '</div>'
        : '';
    const imageSetting =
      PLATFORM.id === 'notebook'
        ? ''
        : '<div class="setting-row"><span class="setting-label">Зураг</span>' +
          imageModeSelect() +
          '</div>';

    let msg = '';
    if (exportState.busy === 'sources' && exportState.sourceProgress) {
      const p = exportState.sourceProgress;
      const text = p.pack
        ? 'ZIP бэлтгэж байна…'
        : p.total
          ? 'Source татаж байна ' + p.done + '/' + p.total
          : 'Source жагсаалт авч байна…';
      msg =
        '<div class="msg" role="status">' +
        esc(text + (p.wait > 0 ? ' · 429: ' + p.wait + 'с' : '')) +
        '</div>';
    } else if (exportState.busy) {
      msg =
        '<div class="msg" role="status">Боловсруулж байна…</div>' +
        (exportState.activeCtl ? '<button class="sec" data-act="single-stop">Зогсоох</button>' : '');
    } else if (exportState.msg) {
      msg =
        '<div class="msg ' +
        exportState.msg.type +
        '" role="status">' +
        esc(exportState.msg.text) +
        '</div>';
    }

    const sourceAction =
      PLATFORM.id === 'notebook'
        ? exportState.busy === 'sources'
          ? '<button class="navrow" data-act="source-stop" ' +
            (exportState.sourceProgress && exportState.sourceProgress.pack ? 'disabled' : '') +
            '><span class="navicon">' +
            uiIcons.sources +
            '</span><span class="navcopy"><span class="navtitle">' +
            (exportState.sourceProgress && exportState.sourceProgress.pack
              ? 'ZIP бэлтгэж байна…'
              : 'Source таталтыг зогсоох') +
            '</span><span class="navsub">Одоогийн notebook-ийн бүх source</span></span></button>'
          : '<button class="navrow" data-act="sources" ' +
            off +
            '><span class="navicon">' +
            uiIcons.sources +
            '</span><span class="navcopy"><span class="navtitle">Эх файл татах</span><span class="navsub">Зөвхөн эх файл · солихгүй</span></span><span class="navmeta">ZIP</span></button>' +
            '<button class="navrow" data-act="sources-text" ' +
            off +
            '><span class="navicon">' +
            uiIcons.sources +
            '</span><span class="navcopy"><span class="navtitle">Индексжүүлсэн текст татах</span><span class="navsub">Notebook-д боловсруулсан текст</span></span><span class="navmeta">ZIP</span></button>'
        : '';

    const bulkAction = PLATFORM.bulk
      ? '<button class="navrow" data-act="bulk" ' +
        (exportState.busy ? 'disabled' : '') +
        '><span class="navicon">' +
        uiIcons.list +
        '</span><span class="navcopy"><span class="navtitle">' +
        (PLATFORM.id === 'notebook' ? 'Олон notebook' : 'Олон chat') +
        '</span><span class="navsub">Сонгож бөөнөөр export хийх</span></span></button>'
      : '';

    const sourceDiag =
      PLATFORM.id === 'notebook' && exportState.sourceError
        ? '<div class="srcdiag" role="alert"><span>' +
          esc(exportState.sourceError) +
          '</span><button class="lnk" data-act="source-log">Log хуулах</button></div>'
        : '';

    const sub =
      PLATFORM.id === 'notebook' ? 'Одоогийн notebook chat' : 'Одоогийн chat · ' + PLATFORM.name;
    return (
      '<div class="hd">' +
      logo +
      '<div class="hmeta"><div class="t">' +
      esc(title) +
      '</div><div class="s">' +
      esc(sub) +
      '</div></div></div>' +
      '<div class="mainbody">' +
      '<div class="actionline' +
      (copyButton ? '' : ' solo') +
      '">' +
      '<button class="hero" data-act="md" ' +
      off +
      '>' +
      uiIcons.dl +
      '<span class="hero-copy"><span class="hero-title">' +
      downloadTitle +
      '</span><span class="hero-sub">' +
      esc(downloadSub) +
      '</span></span></button>' +
      copyButton +
      '</div>' +
      (PLATFORM.id === 'dots' && imageMode !== 'files' && exportState.opts.attachments !== 'files'
        ? '<button class="sec" data-act="dot-zip" ' + off + '>ZIP татах</button>'
        : '') +
      '<button class="sec" data-act="txt" ' +
      off +
      ' title="Текст ба хавсралтын нэр, зураггүй">TXT татах</button>' +
      imageSetting +
      attachSetting +
      optionChips() +
      (sourceAction || bulkAction
        ? '<div class="navstack">' + sourceAction + bulkAction + '</div>'
        : '') +
      sourceDiag +
      (exportState.sourceDebug.length
        ? '<button class="lnk" data-act="source-log">Log хуулах</button>'
        : '') +
      msg +
      '</div>'
    );
  }

  function bulkWorkspaceHTML() {
    const logo = '<img class="brand" src="' + esc(faviconURL()) + '" alt="' + esc(PLATFORM.name) + '">';
    const unit = PLATFORM.id === 'notebook' ? 'notebook' : 'chat';
    const sub = exportState.sel.size
      ? exportState.sel.size + ' ' + unit + ' сонгосон'
      : 'Сонголт хийгээгүй';
    return (
      '<div class="hd"><button class="ico" data-act="exit" aria-label="Буцах" title="Буцах">' +
      uiIcons.back +
      '</button>' +
      logo +
      '<div class="hmeta"><div class="t">Олон ' +
      unit +
      '</div><div class="s">' +
      esc(sub) +
      '</div></div></div>' +
      barHTML()
    );
  }

  function panelHTML() {
    const dir = exportState.navDir;
    let mainClass = 'workspace main-workspace';
    let bulkClass = 'workspace bulk-workspace';
    if (dir === 1) {
      mainClass += ' ws-out-left';
      bulkClass += ' ws-in-right';
    } else if (dir === -1) {
      mainClass += ' ws-in-left';
      bulkClass += ' ws-out-right';
    } else if (exportState.bulk) {
      mainClass += ' ws-hidden';
      bulkClass += ' ws-active';
    } else {
      mainClass += ' ws-active';
      bulkClass += ' ws-hidden';
    }
    return (
      '<div class="panel" role="dialog" aria-label="ChatVault экспорт"><div class="viewport">' +
      '<section class="' +
      mainClass +
      '" aria-hidden="' +
      (exportState.bulk && dir === 0) +
      '">' +
      mainWorkspaceHTML() +
      '</section>' +
      '<section class="' +
      bulkClass +
      '" aria-hidden="' +
      (!exportState.bulk && dir === 0) +
      '">' +
      bulkWorkspaceHTML() +
      '</section>' +
      '</div></div>'
    );
  }

  function barHTML() {
    if (exportState.job) {
      const stop = exportState.job.stage === 'pack' ? 'disabled' : '';
      return (
        '<div class="bulkbox" role="status"><div class="stateview">' +
        '<div id="pgText" class="state-title"></div>' +
        '<div class="trk"><span id="pgFill"></span></div>' +
        '<div id="pgWait" class="state-sub warn"></div>' +
        '<div class="state-actions"><button class="sec" data-act="stop" ' +
        stop +
        '>' +
        (exportState.job.stage === 'pack' ? 'ZIP бэлтгэж байна' : 'Зогсоох') +
        '</button></div>' +
        '</div></div>'
      );
    }
    if (exportState.done) {
      const d = exportState.done;
      const cls = d.kind === 'ok' ? 'ok' : d.kind === 'cancel' ? '' : 'err';
      const list =
        exportState.showSk && d.skipped.length
          ? '<div class="sk">' +
            d.skipped
              .map((x) => '<div>' + esc(x.title) + ' <span>— ' + esc(x.reason) + '</span></div>')
              .join('') +
            '</div>'
          : '';
      return (
        '<div class="bulkbox" role="status"><div class="stateview">' +
        '<div class="state-title ' +
        cls +
        '">' +
        esc(d.text) +
        '</div>' +
        (d.skipped.length
          ? '<div class="state-sub">' + d.skipped.length + ' item алгассан</div>'
          : '') +
        list +
        '<div class="state-actions">' +
        (d.partial
          ? '<button class="sec" data-act="save-partial">Одоог хүртэлхийг хадгалах</button>'
          : '') +
        (d.skipped.length
          ? '<button class="sec" data-act="skipped">' +
            (exportState.showSk ? 'Жагсаалт нуух' : 'Алдааг харах') +
            '</button>'
          : '') +
        '<button class="pri" data-act="ok">Дуусгах</button>' +
        '</div>' +
        '</div></div>'
      );
    }

    const n = exportState.sel.size;
    if (exportState.confirmExit) {
      return (
        '<div class="bulkbox" role="alertdialog"><div class="stateview">' +
        '<div class="state-title">' +
        n +
        ' сонголтыг цэвэрлээд гарах уу?</div>' +
        '<div class="state-sub">Одоогийн selection арилна.</div>' +
        '<div class="state-actions"><button class="sec" data-act="exit-no">Үгүй</button><button class="pri" data-act="exit-yes">Тийм, гарах</button></div>' +
        '</div></div>'
      );
    }

    const cat = exportState.catalog;
    const cnt = cat ? (cat.loading ? '…' : cat.items.length ? String(cat.items.length) : '0') : '';
    const imageMode = exportImageMode();
    const realImages = imageMode === 'files' || exportState.opts.attachments === 'files';
    const eff = realImages ? 'zip' : exportState.fmt;
    const actionLabel = eff === 'copy' ? 'Хуулах' : eff === 'zip' ? 'ZIP татах' : '.md татах';
    const actionSub = realImages
      ? '.md + images/'
      : eff === 'zip'
        ? n + ' тусдаа .md'
        : eff === 'copy'
          ? n + ' ' + (PLATFORM.id === 'notebook' ? 'notebook' : 'chat')
          : n === 1
            ? '1 Markdown файл'
            : 'Нэгтгэсэн Markdown';

    const hints = [];
    if (!n) {
      hints.push(
        PLATFORM.id === 'chatgpt' && cat && cat.groups && cat.groups.length
          ? 'Folder эсвэл sidebar chat checkbox-оор сонгоно'
          : PLATFORM.rowQuery
            ? 'Sidebar дээрх checkbox-оор сонгоно'
            : 'Доорх жагсаалтаас сонгоно'
      );
    }
    if (realImages) hints.push('Тусдаа зураг ZIP шаарддаг');
    if (exportState.note) hints.push(exportState.note);
    if (cat && cat.error) hints.push('Жагсаалт дутуу: ' + cat.error);

    const filtered = ((cat && cat.items) || []).filter((x) => {
      const title = String(x.title || x.id).toLocaleLowerCase();
      if (exportState.pickerSearch && !title.includes(exportState.pickerSearch.toLocaleLowerCase()))
        return false;
      const day = x.create_time ? ymd(new Date(epoch(x.create_time) * 1000)) : '';
      return (
        (!exportState.dateFrom || (day && day >= exportState.dateFrom)) &&
        (!exportState.dateTo || (day && day <= exportState.dateTo))
      );
    });
    const visibleCount =
      PLATFORM.id === 'chatgpt' &&
      cat &&
      cat.groups &&
      cat.groups.length &&
      !exportState.pickerSearch &&
      !exportState.dateFrom &&
      !exportState.dateTo
        ? cat.groups.length
        : filtered.length;
    const pickerTools =
      '<div class="picker-tools"><input data-filter="search" type="search" autocomplete="off" placeholder="Гарчиг хайх" value="' +
      esc(exportState.pickerSearch) +
      '">' +
      '<input data-filter="from" type="date" title="Эхлэх огноо" value="' +
      esc(exportState.dateFrom) +
      '">' +
      '<input data-filter="to" type="date" title="Дуусах огноо" value="' +
      esc(exportState.dateTo) +
      '">' +
      '<button class="lnk" data-act="reload" title="Каталог дахин ачаалах">↻</button></div>';
    let picker = '';
    if (cat && cat.loading) {
      picker = '<div class="bulk-guidance">Жагсаалт ачаалж байна…</div>';
    } else if (
      PLATFORM.id === 'chatgpt' &&
      cat &&
      cat.groups &&
      cat.groups.length &&
      !exportState.pickerSearch &&
      !exportState.dateFrom &&
      !exportState.dateTo
    ) {
      picker =
        '<div class="cv-list" role="group" aria-label="Folder-оор сонгох">' +
        cat.groups
          .filter(
            (g) =>
              !exportState.pickerSearch ||
              g.title.toLocaleLowerCase().includes(exportState.pickerSearch.toLocaleLowerCase())
          )
          .slice(0, exportState.pickerLimit)
          .map(
            (g) =>
              '<label class="cv-item"><input type="checkbox" data-project-id="' +
              esc(g.id) +
              '">' +
              '<span class="foldermark">' +
              uiIcons.sources +
              '</span><span class="cv-main" title="' +
              esc(g.title) +
              '">' +
              esc(g.title) +
              '</span>' +
              '<span class="cv-meta">' +
              g.items.length +
              '</span></label>'
          )
          .join('') +
        '</div>';
    } else if (
      (!PLATFORM.rowQuery || PLATFORM.id === 'chatgpt') &&
      cat &&
      cat.items.length &&
      (exportState.pickerSearch || exportState.dateFrom || exportState.dateTo || !PLATFORM.rowQuery)
    ) {
      picker =
        '<div class="cv-list" role="group" aria-label="Сонгох">' +
        filtered
          .slice(0, exportState.pickerLimit)
          .map(
            (x) =>
              '<label class="cv-item"><input type="checkbox" data-pick-id="' +
              esc(x.id) +
              '" ' +
              (exportState.sel.has(x.id) ? 'checked' : '') +
              '><span class="cv-main" title="' +
              esc(x.title || x.id) +
              '">' +
              esc(x.title || x.id) +
              '</span></label>'
          )
          .join('') +
        '</div>';
    } else if (PLATFORM.rowQuery) {
      picker = '<div class="bulk-guidance">Chat бүрийн зүүн талын checkbox-оор сонгоно.</div>';
    } else {
      picker = '<div class="bulk-guidance">Export хийх зүйл олдсонгүй.</div>';
    }

    return (
      '<div class="bulkbox" role="region" aria-label="' +
      (PLATFORM.id === 'notebook' ? 'Олон notebook export' : 'Олон chat export') +
      '">' +
      '<div class="bulk-top">' +
      '<label class="all"><input type="checkbox" data-act="all" ' +
      (exportState.allLoading ? 'disabled' : '') +
      '>Бүгд' +
      (cnt ? ' · ' + cnt : '') +
      '</label>' +
      '<span class="sp"></span>' +
      '<div class="bulk-miniopts">' +
      '<label class="miniopt"><input type="checkbox" data-opt="time" ' +
      (exportState.opts.time ? 'checked' : '') +
      '>Цаг</label>' +
      '<label class="miniopt" title="Export-ийн local timezone-ийг metadata-д бичнэ"><input type="checkbox" data-opt="timezone" ' +
      (exportState.opts.timezone ? 'checked' : '') +
      '>TZ</label>' +
      (sourceOptionSupported()
        ? '<label class="miniopt"><input type="checkbox" data-opt="sources" ' +
          (exportState.opts.sources ? 'checked' : '') +
          '>Source</label>'
        : '') +
      '' +
      '</div>' +
      '<button class="lnk" data-act="clear" ' +
      (n ? '' : 'disabled') +
      '>Цэвэрлэх</button>' +
      '</div>' +
      '<div class="bulk-picker">' +
      pickerTools +
      picker +
      (visibleCount > exportState.pickerLimit
        ? '<button class="lnk" data-act="more">Илүү харуулах · ' +
          (visibleCount - exportState.pickerLimit) +
          '</button>'
        : '') +
      '</div>' +
      '<div class="bulk-settings">' +
      '<div class="bulk-setting"><span>Формат</span>' +
      formatSegment(realImages) +
      '</div>' +
      (PLATFORM.id === 'notebook'
        ? ''
        : '<div class="bulk-setting"><span>Зураг</span>' + imageModeSelect() + '</div>') +
      (PLATFORM.id !== 'notebook'
        ? '<div class="bulk-setting"><span>Хавсралт</span>' + attachmentModeSelect() + '</div>'
        : '') +
      '</div>' +
      (hints.length
        ? '<div class="bulk-hint" title="' +
          esc(hints.join(' · ')) +
          '">' +
          esc(hints.join(' · ')) +
          '</div>'
        : '') +
      '<button class="bulk-go" data-act="go" ' +
      (n ? '' : 'disabled') +
      '><span>' +
      actionLabel +
      '</span><small>' +
      esc(actionSub) +
      '</small></button>' +
      '</div>'
    );
  }

  let trustedPolicy = null;
  try {
    if (window.trustedTypes)
      trustedPolicy = window.trustedTypes.createPolicy('chatvault-render', { createHTML: (s) => s });
  } catch (e) {
    /* Trusted Types policies can be disabled by host CSP. */
  }
  // ── UI rendering and event routing ──
  function render() {
    wrap.dataset.theme = theme();
    const ui = root.getElementById('ui');
    if (!ui) return;
    const list = root.querySelector('.cv-list');
    const scrollTop = list ? list.scrollTop : 0;
    const focus = root.activeElement;
    const identity =
      focus && focus.dataset
        ? Object.entries(focus.dataset).find(([k]) =>
            ['filter', 'pickId', 'projectId', 'act'].includes(k)
          )
        : null;
    const cursor = focus && typeof focus.selectionStart === 'number' ? focus.selectionStart : null;
    const navDir = exportState.navDir;
    const html = fabHTML() + (exportState.panel ? panelHTML() : '');
    ui.innerHTML = trustedPolicy ? trustedPolicy.createHTML(html) : html;
    if (navDir) exportState.navDir = 0;
    const nextList = root.querySelector('.cv-list');
    if (nextList) nextList.scrollTop = scrollTop;
    if (identity) {
      const prop = identity[0].replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
      const found = [...root.querySelectorAll('[data-' + prop + ']')].find(
        (el) => el.dataset[identity[0]] === identity[1]
      );
      if (found) {
        found.focus({ preventScroll: true });
        if (cursor != null && typeof found.setSelectionRange === 'function') {
          try {
            found.setSelectionRange(cursor, cursor);
          } catch (e) {}
        }
      }
    }
    const all = root.querySelector('input[data-act="all"]');
    if (all) {
      const st = allState();
      all.checked = st === 2;
      all.indeterminate = st === 1;
    }
    root.querySelectorAll('input[data-project-id]').forEach((el) => {
      const st = projectGroupState(el.dataset.projectId);
      el.checked = st === 2;
      el.indeterminate = st === 1;
    });
    paint();
  }

  function onClick(e) {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const a = b.dataset.act;
    if (a === 'toggle') {
      if (exportState.busy || exportState.job || exportState.bulk) return;
      exportState.panel = !exportState.panel;
      exportState.msg = null;
    } else if (a === 'copy' || a === 'md' || a === 'txt' || a === 'dot-zip') {
      doSingle(a === 'dot-zip' ? 'zip' : a);
      return;
    } else if (a === 'attachment-mode') {
      if (['name', 'inline', 'files'].includes(b.dataset.value)) {
        exportState.opts.attachments = b.dataset.value;
        store.set('opts', exportState.opts);
      }
    } else if (a === 'img-mode') {
      const v = b.dataset.value;
      if (['none', 'base64', 'files'].includes(v)) {
        exportState.opts.images = v;
        store.set('opts', exportState.opts);
      }
    } else if (a === 'fmt-mode') {
      const v = b.dataset.value;
      if (['zip', 'md', 'copy'].includes(v)) {
        exportState.fmt = v;
        store.set('fmt', exportState.fmt);
      }
    } else if (a === 'sources' || a === 'sources-text') {
      doNotebookSources(a === 'sources' ? 'original' : 'indexed');
      return;
    } else if (a === 'single-stop') {
      if (exportState.activeCtl) exportState.activeCtl.cancel();
      return;
    } else if (a === 'save-partial') {
      savePending();
      return;
    } else if (a === 'reload') {
      if (exportState.job || exportState.busy) return;
      exportState.catalog = null;
      exportState.pickerLimit = MAX_PICKER_RENDER;
      ensureCatalog();
      return;
    } else if (a === 'more') {
      exportState.pickerLimit += MAX_PICKER_RENDER;
    } else if (a === 'source-stop') {
      if (exportState.sourceCtl && !exportState.sourceCtl.cancelled) exportState.sourceCtl.cancel();
      return;
    } else if (a === 'source-log') {
      copyText(JSON.stringify(exportState.sourceDebug, null, 2)).then((ok) => {
        setMsg(ok ? 'ok' : 'err', ok ? 'Source log хуулагдлаа.' : 'Source log хуулахад алдаа гарлаа.');
        render();
      });
      return;
    } else if (a === 'bulk') enterBulk();
    else if (a === 'go') {
      runJob();
      return;
    } else if (a === 'stop') {
      if (exportState.job) {
        exportState.job.cancel = true;
        if (exportState.job.abort) exportState.job.abort();
      }
    } else if (a === 'clear') {
      exportState.sel.clear();
      syncRows();
    } else if (a === 'exit') {
      if (exportState.job) return;
      if (exportState.pendingExport) {
        if (!window.confirm('Хадгалаагүй хэсэгчилсэн үр дүн байна. Үнэхээр хаях уу?')) return;
        exportState.pendingExport = null;
      }
      if (exportState.sel.size) exportState.confirmExit = true;
      else exitBulk();
    } else if (a === 'exit-yes') exitBulk();
    else if (a === 'exit-no') exportState.confirmExit = false;
    else if (a === 'skipped') exportState.showSk = !exportState.showSk;
    else if (a === 'ok') {
      if (
        exportState.pendingExport &&
        !window.confirm('Бэлтгэсэн хэсэгчилсэн экспорт хадгалагдаагүй байна. Үнэхээр хаях уу?')
      )
        return;
      exportState.done = null;
      exportState.pendingExport = null;
      exportState.showSk = false;
    }
    render();
  }

  function onChange(e) {
    const t = e.target;
    if (t.dataset.act === 'all') {
      toggleAll(t.checked);
    } else if (t.dataset.projectId) {
      toggleProjectGroup(t.dataset.projectId, t.checked);
    } else if (t.dataset.pickId) {
      const id = t.dataset.pickId;
      const item =
        exportState.catalog &&
        exportState.catalog.items &&
        exportState.catalog.items.find((x) => x.id === id);
      if (t.checked) exportState.sel.set(id, (item && item.title) || id);
      else exportState.sel.delete(id);
      render();
    } else if (t.hasAttribute('data-image-mode')) {
      if (['none', 'base64', 'files'].includes(t.value)) exportState.opts.images = t.value;
      store.set('opts', exportState.opts);
      render();
    } else if (t.dataset.opt) {
      exportState.opts[t.dataset.opt] = t.checked;
      store.set('opts', exportState.opts);
    } else if (t.hasAttribute('data-fmt')) {
      exportState.fmt = t.value;
      store.set('fmt', exportState.fmt);
      render();
    }
  }

  function onInput(e) {
    const t = e.target;
    if (!t || !t.dataset || !t.dataset.filter) return;
    const f = t.dataset.filter;
    if (f === 'search') exportState.pickerSearch = t.value;
    else if (f === 'from') exportState.dateFrom = t.value;
    else if (f === 'to') exportState.dateTo = t.value;
    exportState.pickerLimit = MAX_PICKER_RENDER;
    render();
  }
  /* ---------- Эхлүүлэх ---------- */

  addCSS(root, CSS);
  root.appendChild(wrap);
  root.addEventListener('click', onClick);
  root.addEventListener('change', onChange);
  root.addEventListener('input', onInput);
  addCSS(document, DOC_CSS);
  document.body.appendChild(host);
  render();

  window.addEventListener('beforeunload', (e) => {
    if (exportState.busy || exportState.job || exportState.pendingExport) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Sidebar-ийн checkbox: capture үед барьж, chat руу шилжихээс сэргийлнэ.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (exportState.bulk && e.target.closest && e.target.closest('.yx-cb')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );
  document.addEventListener(
    'click',
    (e) => {
      const cb = exportState.bulk && e.target.closest && e.target.closest('.yx-cb');
      if (!cb) return;
      e.preventDefault();
      e.stopPropagation();
      if (exportState.job) return;
      const a = cb.closest('a');
      if (a) toggleRow(a, e.shiftKey);
    },
    true
  );

  // Цонхны гадна дарвал хаана.
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (
        exportState.panel &&
        !exportState.bulk &&
        !exportState.busy &&
        !e.composedPath().includes(host)
      ) {
        exportState.panel = false;
        render();
      }
    },
    true
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'KeyE') {
        e.preventDefault();
        e.stopPropagation();
        if (exportState.bulk || exportState.job || exportState.busy) return;
        exportState.panel = !exportState.panel;
        exportState.msg = null;
        render();
      } else if (e.key === 'Escape' && exportState.panel) {
        if (exportState.bulk || exportState.busy || exportState.job) return;
        exportState.panel = false;
        render();
      }
    },
    true
  );

  new MutationObserver(() => {
    wrap.dataset.theme = theme();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  if (darkMQ && darkMQ.addEventListener)
    darkMQ.addEventListener('change', () => (wrap.dataset.theme = theme()));

  let lastPath = location.pathname;
  setInterval(() => {
    if (!host.isConnected) document.body.appendChild(host);
    if (location.pathname !== lastPath) {
      lastPath = location.pathname;
      exportState.msg = null;
      if (!exportState.bulk) exportState.catalog = null;
      if (exportState.panel) render();
    }
  }, 1000);
})();
