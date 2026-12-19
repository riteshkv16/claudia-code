'use strict';
/* Claudia Code. Single-file coding agent for any OpenAI-compatible provider. */

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const tid = (t, r = document) => r.querySelector('[data-testid="' + t + '"]');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
/** h('div.cls', {testid:'x', onclick:fn, text:'..'}, child, ...) */
function h(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'testid') el.setAttribute('data-testid', v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;            // only ever given renderer output (escaped)
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'data') for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

/* ---------- state ---------- */
const LS_KEY = 'rkv.state.v1';
const MODES = { ask: 'Ask before changes', 'accept-edits': 'Accept edits', plan: 'Plan only', bypass: 'Bypass' };
const EFFORTS = ['default', 'low', 'medium', 'high'];
const defaultProviders = () => [
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: '', builtin: true },
  { id: 'abliteration', name: 'Abliteration', baseUrl: 'https://api.abliteration.ai/v1', apiKey: '', builtin: true }
];
const freshState = () => ({
  settings: {
    providers: defaultProviders(), defaultModel: { provider: 'openrouter', id: 'deepseek/deepseek-v4.1-flash' },
    defaultMode: 'ask', defaultEffort: 'default', theme: 'light', instructions: ''
  },
  sessions: [], currentId: null,
  ui: { sidebar: true, pane: false, tab: 'files', archivedOpen: false, tasksOpen: true }
});
let state = freshState();
const rt = {};                         // per-session runtime state, never saved
const R = id => rt[id] || (rt[id] = { running: false, waiting: 0, queue: [], abort: null, folder: null, sel: null, openDiffs: {} });
const modelCache = {};                 // providerId -> {models, at, error}
let saveTimer = null;

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (raw && raw.settings && Array.isArray(raw.sessions)) {
      const f = freshState();
      state = { ...f, ...raw, settings: { ...f.settings, ...raw.settings }, ui: { ...f.ui, ...(raw.ui || {}) } };
      for (const d of defaultProviders()) if (!state.settings.providers.some(p => p.id === d.id)) state.settings.providers.push(d);
    }
  } catch (e) { state = freshState(); }
  for (const s of state.sessions) {            // anything mid-flight when the page closed becomes settled
    for (const it of s.items) {
      if (it.kind === 'tool' && (it.status === 'running' || it.approval === 'pending')) { it.status = 'error'; it.result = it.result || 'Interrupted when the page was closed.'; if (it.approval === 'pending') it.approval = 'denied'; }
      if (it.kind === 'question' && it.pending) { it.pending = false; it.answer = it.answer || '(not answered)'; }
      if (it.kind === 'assistant' && it.streaming) {
        it.streaming = false; it.stopped = true;
        const lastMsg = s.history[s.history.length - 1];
        if (it.text && lastMsg && lastMsg.role === 'user') s.history.push({ role: 'assistant', content: it.text });
      }
    }
    repairHistory(s);
  }
  if (!state.sessions.length) newSession(false);
  if (!state.sessions.some(s => s.id === state.currentId)) state.currentId = state.sessions[0].id;
}
function saveNow() {
  clearTimeout(saveTimer); saveTimer = null;
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); }
  catch (e) { console.warn('Claudia Code: could not save (storage full?)', e); }
}
function save() { if (!saveTimer) saveTimer = setTimeout(saveNow, 250); }
/** The API rejects a history where a tool call has no result; patch any gap left by a stop or reload. */
function repairHistory(s) {
  const out = [];
  for (let i = 0; i < s.history.length; i++) {
    const m = s.history[i]; out.push(m);
    if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length) {
      const have = new Set();
      let j = i + 1;
      while (j < s.history.length && s.history[j].role === 'tool') { have.add(s.history[j].tool_call_id); out.push(s.history[j]); j++; }
      for (const tc of m.tool_calls) if (!have.has(tc.id)) out.push({ role: 'tool', tool_call_id: tc.id, content: 'Interrupted before this tool finished.' });
      i = j - 1;
    }
  }
  s.history = out;
}

function newSession(select = true) {
  const st = state.settings;
  const s = {
    id: uid(), title: '', created: Date.now(), updated: Date.now(), pinned: false, archived: false,
    model: { ...st.defaultModel }, mode: st.defaultMode, effort: st.defaultEffort,
    items: [], history: [], plan: [], files: {}, orig: {}, allow: {},
    usage: { inp: 0, out: 0, cost: 0, costKnown: true }
  };
  state.sessions.unshift(s);
  if (select) state.currentId = s.id;
  save();
  return s;
}
const cur = () => state.sessions.find(s => s.id === state.currentId);
const provider = id => state.settings.providers.find(p => p.id === id);
const sessionTitle = s => s.title || 'New session';
const statusOf = s => { const r = R(s.id); return r.waiting > 0 ? 'waiting' : r.running ? 'working' : 'idle'; };
const touch = s => { s.updated = Date.now(); save(); };

/* ---------- markdown (escape first, then format) ---------- */
function mdInline(src, files) {
  const codes = [];
  let s = String(src).replace(/`([^`\n]+)`/g, (m, c) => { codes.push(c); return '\u0000' + (codes.length - 1) + '\u0000'; });
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    const u = url.replace(/&amp;/g, '&');
    if (files && Object.prototype.hasOwnProperty.call(files, u)) return '<a class="flink" role="button" data-path="' + esc(u) + '">' + label + '</a>';
    if (!/^(https?:|mailto:)/i.test(u)) return label;
    return '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  });
  s = s.replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w])__(?=\S)([^\n]*?\S)__(?!\w)/g, '$1<strong>$2</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>').replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => {
    const c = codes[+i];
    return files && Object.prototype.hasOwnProperty.call(files, c)
      ? '<code class="flink" role="button" data-path="' + esc(c) + '">' + esc(c) + '</code>' : '<code>' + esc(c) + '</code>';
  });
}
function md(src, files) {
  const lines = String(src == null ? '' : src).replace(/\r\n?/g, '\n').split('\n');
  const out = []; let i = 0; let para = [];
  const flush = () => { if (para.length) { out.push('<p>' + mdInline(para.join('\n'), files).replace(/\n/g, '<br>') + '</p>'); para = []; } };
  const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  while (i < lines.length) {
    const l = lines[i]; let m;
    if ((m = /^\s*(```|~~~)\s*([\w+#.-]*)\s*$/.exec(l))) {
      flush(); const body = []; i++;
      while (i < lines.length && !new RegExp('^\\s*' + m[1] + '\\s*$').test(lines[i])) body.push(lines[i++]);
      i++;
      out.push('<div class="code"><div class="code-top"><span>' + esc(m[2] || 'text') + '</span><button data-testid="code-copy" type="button">Copy</button></div><pre><code>' + esc(body.join('\n')) + '</code></pre></div>');
      continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
    if ((m = /^(#{1,4})\s+(.*)$/.exec(l))) { flush(); out.push('<h' + m[1].length + '>' + mdInline(m[2], files) + '</h' + m[1].length + '>'); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push('<hr>'); i++; continue; }
    if (/^\s*>/.test(l)) {
      flush(); const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push('<blockquote>' + md(q.join('\n'), files) + '</blockquote>'); continue;
    }
    if (/\|/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      flush(); const head = cells(l); i += 2; const rows = [];
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) rows.push(cells(lines[i++]));
      out.push('<table><thead><tr>' + head.map(c => '<th>' + mdInline(c, files) + '</th>').join('') + '</tr></thead><tbody>' +
        rows.map(r => '<tr>' + r.map(c => '<td>' + mdInline(c, files) + '</td>').join('') + '</tr>').join('') + '</tbody></table>');
      continue;
    }
    if ((m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l))) {
      flush(); const ordered = /\d/.test(m[2]); const base = m[1].length; const items = [];
      while (i < lines.length) {
        const mm = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]);
        if (mm && mm[1].length <= base + 1 && /\d/.test(mm[2]) === ordered) { items.push([mm[3]]); i++; }
        else if (items.length && lines[i].trim() && /^\s{2,}/.test(lines[i])) { items[items.length - 1].push(lines[i].slice(Math.min(base + 2, lines[i].search(/\S/)))); i++; }
        else break;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push('<' + tag + '>' + items.map(it => '<li>' + (it.length > 1 ? mdInline(it[0], files) + md(it.slice(1).join('\n'), files) : mdInline(it[0], files)) + '</li>').join('') + '</' + tag + '>');
      continue;
    }
    para.push(l); i++;
  }
  flush();
  return out.join('');
}

/* ---------- text diff (line based) ---------- */
const toLines = t => { if (t == null || t === '') return []; const a = String(t).split('\n'); if (a[a.length - 1] === '') a.pop(); return a; };
function diffLines(a, b) {
  a = toLines(a); b = toLines(b);
  const n = a.length, m = b.length;
  if (n * m > 4e6) return { ops: [...a.map(t => ['-', t]), ...b.map(t => ['+', t])], add: m, del: n };
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = []; let i = 0, j = 0, add = 0, del = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push([' ', a[i]]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) { ops.push(['-', a[i++]]); del++; }
    else { ops.push(['+', b[j++]]); add++; }
  }
  while (i < n) { ops.push(['-', a[i++]]); del++; }
  while (j < m) { ops.push(['+', b[j++]]); add++; }
  return { ops, add, del };
}
