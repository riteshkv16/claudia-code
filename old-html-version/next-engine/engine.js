/*
 * Claudia Code engine: state, providers, tools, the agent loop and all rendering.
 * It runs in the browser only. app/ClaudiaApp.js calls startEngine() once the page shell is mounted.
 */
export function startEngine() {
  if (window.__rkv) return;   // already running (React strict mode and hot reload call this twice)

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
  ui: { layout: 2, sidebar: true, pane: false, tab: 'files', archivedOpen: false, tasksOpen: true }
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
      if (!raw.ui || raw.ui.layout !== 2) state.ui.pane = false;   // the side pane now starts closed; applied once to older saved layouts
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

/* ---------- providers ---------- */
const hostOf = u => { try { return new URL(u).hostname; } catch (e) { return ''; } };
const isLocal = p => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostOf(p.baseUrl));
const isOpenRouter = p => /(^|\.)openrouter\.ai$/i.test(hostOf(p.baseUrl));
const usable = p => !!p && !!p.baseUrl && (!!p.apiKey || isLocal(p));
const apiUrl = (p, path) => p.baseUrl.replace(/\/+$/, '') + path;
function authHeaders(p) {
  const hd = {};
  if (p.apiKey) hd.Authorization = 'Bearer ' + p.apiKey;
  if (isOpenRouter(p)) hd['X-Title'] = 'Claudia Code';   // only where the provider's CORS policy allows it
  return hd;
}
/** Builds the request for one model call. Provider quirks live here and nowhere else. */
function requestFor(p, modelId, effort, messages, tools) {
  const body = { model: modelId, messages, stream: true, stream_options: { include_usage: true } };
  if (tools && tools.length) body.tools = tools;
  if (isOpenRouter(p)) body.usage = { include: true };
  if (effort && effort !== 'default') { if (isOpenRouter(p)) body.reasoning = { effort }; else body.reasoning_effort = effort; }
  return { url: apiUrl(p, '/chat/completions'), headers: { 'Content-Type': 'application/json', ...authHeaders(p) }, body };
}
async function fetchModels(p, force) {
  const c = modelCache[p.id];
  if (c && !force && c.base === p.baseUrl && Date.now() - c.at < 6e5 && !c.error) return c.models;
  try {
    const res = await fetch(apiUrl(p, '/models'), { headers: authHeaders(p) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const j = await res.json();
    const list = (Array.isArray(j) ? j : j.data || j.models || []).filter(m => m && m.id).map(m => ({
      id: String(m.id), name: m.name || m.display_name || '', ctx: m.context_length || m.context_window || 0,
      pin: m.pricing ? Number(m.pricing.prompt) : NaN, pout: m.pricing ? Number(m.pricing.completion) : NaN,
      pcache: m.pricing && m.pricing.input_cache_read != null ? Number(m.pricing.input_cache_read) : NaN
    }));
    modelCache[p.id] = { models: list, at: Date.now(), base: p.baseUrl };
    return list;
  } catch (e) { modelCache[p.id] = { models: [], at: Date.now(), base: p.baseUrl, error: String(e.message || e) }; return []; }
}
function addUsage(s, u) {
  if (!u) return;
  const inp = Number(u.prompt_tokens) || 0, out = Number(u.completion_tokens) || 0;
  s.usage.inp += inp; s.usage.out += out;
  if (typeof u.cost === 'number') { s.usage.cost += u.cost; return; }
  const c = modelCache[s.model.provider]; const m = c && c.models.find(x => x.id === s.model.id);
  if (m && isFinite(m.pin) && isFinite(m.pout)) {
    const cached = Math.min(inp, Number(u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) || 0);
    s.usage.cost += (inp - cached) * m.pin + cached * (isFinite(m.pcache) ? m.pcache : m.pin) + out * m.pout;
  } else if (inp || out) s.usage.costKnown = false;
}
/** One streaming model call. Returns {text, reasoning, calls}. Throws on HTTP, network or stream errors. */
async function streamChat(s, messages, tools, onDelta) {
  const p = provider(s.model.provider);
  const rq = requestFor(p, s.model.id, s.effort, messages, tools);
  const res = await fetch(rq.url, { method: 'POST', headers: rq.headers, body: JSON.stringify(rq.body), signal: R(s.id).abort.signal });
  if (!res.ok) {
    let msg = '';
    try { const t = await res.text(); try { const j = JSON.parse(t); msg = (j.error && (j.error.message || j.error)) || j.message || t; } catch (e) { msg = t; } } catch (e) {}
    throw new Error(res.status + ' ' + clip(typeof msg === 'string' ? msg : JSON.stringify(msg), 600));
  }
  const out = { text: '', reasoning: '', calls: [] };
  const byIndex = {};
  const handle = payload => {
    if (payload === '[DONE]') return;
    let j; try { j = JSON.parse(payload); } catch (e) { return; }
    if (j.error) throw new Error(clip((j.error.code ? j.error.code + ' ' : '') + (j.error.message || JSON.stringify(j.error)), 600));
    if (j.usage) addUsage(s, j.usage);
    const d = j.choices && j.choices[0] && j.choices[0].delta;
    if (!d) return;
    const rs = typeof d.reasoning === 'string' ? d.reasoning : typeof d.reasoning_content === 'string' ? d.reasoning_content : '';
    if (rs) out.reasoning += rs;
    if (typeof d.content === 'string' && d.content) out.text += d.content;
    for (const tc of d.tool_calls || []) {
      const k = tc.index == null ? 0 : tc.index;
      const c = byIndex[k] || (byIndex[k] = { id: '', name: '', args: '' });
      if (tc.id) c.id = tc.id;
      if (tc.function) { if (tc.function.name) c.name += tc.function.name; if (tc.function.arguments) c.args += tc.function.arguments; }
    }
    if (rs || d.content) onDelta && onDelta(out);
  };
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    buf += done ? dec.decode() : dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, nl).replace(/\r$/, ''); buf = buf.slice(nl + 1);
      if (line.startsWith('data:')) handle(line.slice(5).trim());
    }
    if (done) { if (buf.startsWith('data:')) handle(buf.slice(5).trim()); break; }
  }
  out.calls = Object.keys(byIndex).sort((a, b) => a - b).map(k => byIndex[k]).filter(c => c.name).map(c => ({ ...c, id: c.id || 'call_' + uid() }));
  return out;
}

/* ---------- workspace: private per-session files, or a real folder the user connects ---------- */
const SKIP_DIRS = new Set(['.git', 'node_modules', '.next', 'dist', 'build', '.venv', '__pycache__']);
function cleanPath(p) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('a file path is required');
  const parts = p.trim().replace(/\\/g, '/').replace(/^\.?\/+/, '').split('/').filter(x => x && x !== '.');
  if (!parts.length || parts.includes('..')) throw new Error('invalid path: ' + p);
  return parts.join('/');
}
const ws = {
  async list(s) {
    const f = R(s.id).folder;
    if (!f) return Object.keys(s.files).sort();
    const out = [];
    const walk = async (dir, pre) => {
      for await (const [name, hnd] of dir.entries()) {
        if (out.length >= 3000) return;
        if (hnd.kind === 'directory') { if (!SKIP_DIRS.has(name)) await walk(hnd, pre + name + '/'); } else out.push(pre + name);
      }
    };
    await walk(f, '');
    R(s.id).known = Object.fromEntries(out.map(p => [p, 1]));
    return out.sort();
  },
  async handle(s, path, create) {
    const parts = path.split('/'); let dir = R(s.id).folder;
    for (const d of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(d, { create });
    return [dir, parts[parts.length - 1]];
  },
  async read(s, path) {
    if (!R(s.id).folder) return Object.prototype.hasOwnProperty.call(s.files, path) ? s.files[path] : null;
    try { const [dir, name] = await ws.handle(s, path, false); const file = await (await dir.getFileHandle(name)).getFile(); if (file.size > 2e6) return '(file is larger than 2 MB and was not loaded)'; return await file.text(); }
    catch (e) { return null; }
  },
  async remember(s, path) { if (!Object.prototype.hasOwnProperty.call(s.orig, path)) s.orig[path] = await ws.read(s, path); },
  async write(s, path, content) {
    await ws.remember(s, path);
    if (!R(s.id).folder) { s.files[path] = content; return; }
    const [dir, name] = await ws.handle(s, path, true);
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(content); await w.close();
    (R(s.id).known || (R(s.id).known = {}))[path] = 1;
  },
  async remove(s, path) {
    await ws.remember(s, path);
    if (!R(s.id).folder) { delete s.files[path]; return; }
    const [dir, name] = await ws.handle(s, path, false); await dir.removeEntry(name);
    if (R(s.id).known) delete R(s.id).known[path];
  }
};
const knownFiles = s => R(s.id).folder ? (R(s.id).known || {}) : s.files;

/* ---------- tools ---------- */
const fn = (name, description, properties, required) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required: required || [] } } });
const S = d => ({ type: 'string', description: d });
const TOOLS = [
  fn('list_files', 'List the file paths in the workspace, optionally only those under a folder.', { path: S('Optional folder prefix, for example "src".') }),
  fn('read_file', 'Read a text file from the workspace.', { path: S('File path relative to the workspace root.') }, ['path']),
  fn('write_file', 'Create a file or overwrite it with new content.', { path: S('File path relative to the workspace root.'), content: S('The complete new content of the file.') }, ['path', 'content']),
  fn('edit_file', 'Replace one exact piece of text in a file. old_text must occur exactly once in the file.', { path: S('File path.'), old_text: S('Exact text to find. Include enough context to be unique.'), new_text: S('Replacement text.') }, ['path', 'old_text', 'new_text']),
  fn('delete_file', 'Delete a file from the workspace.', { path: S('File path.') }, ['path']),
  fn('search_files', 'Case-insensitive text search across all workspace files. Returns matching lines as path:line: text.', { query: S('Text to look for.') }, ['query']),
  fn('run_javascript', 'Run JavaScript in an isolated browser sandbox (no network, no access to workspace files or the page). Returns console output and the value of the last expression. Use it to compute or to test pure logic.', { code: S('JavaScript source to run.') }, ['code']),
  fn('update_plan', 'Publish or replace the task list shown to the user. Keep exactly one item in_progress while working.', { items: { type: 'array', description: 'The whole plan, in order.', items: { type: 'object', properties: { content: S('Short imperative step.'), status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] } }, required: ['content', 'status'] } } }, ['items']),
  fn('ask_user', 'Ask the user one multiple-choice question when a decision is theirs. They may also type a free answer.', { question: S('The question.'), options: { type: 'array', description: '2 to 4 short answer options.', items: { type: 'string' } }, multi_select: { type: 'boolean', description: 'Allow several options.' } }, ['question', 'options']),
  fn('wrap_up', 'End a multi-step turn with a short recap and, if a decision is pending, one question with up to two reply buttons.', { recap: S('Two or three sentences on what is now true and what is not done.'), ask: S('Optional single question for the user.'), actions: { type: 'array', description: 'Optional button labels (at most 2) that answer the question.', items: { type: 'string' } } }, ['recap']),
  fn('mark_chapter', 'Mark the start of a new phase of work with a divider in the transcript.', { title: S('Short noun phrase.') }, ['title'])
];
const CHANGING = new Set(['write_file', 'edit_file', 'delete_file', 'run_javascript']);
const UI_TOOLS = new Set(['update_plan', 'ask_user', 'wrap_up', 'mark_chapter']);

function runJs(code) {
  return new Promise(resolve => {
    const token = uid();
    const src = '<script>(function(){var logs=[];function fmt(v){try{return typeof v==="string"?v:JSON.stringify(v)}catch(e){return String(v)}}' +
      '["log","info","warn","error","debug"].forEach(function(k){console[k]=function(){logs.push([].map.call(arguments,fmt).join(" "))}});' +
      'addEventListener("message",async function(ev){var d=ev.data||{};if(d.token!=="' + token + '"||!("code" in d))return;var out={token:d.token,logs:logs};' +
      'try{var v=(0,eval)(d.code);if(v&&typeof v.then==="function")v=await v;out.value=v===undefined?"undefined":fmt(v)}catch(e){out.error=String(e&&e.message?e.name+": "+e.message:e)}' +
      'parent.postMessage(out,"*")});parent.postMessage({token:"' + token + '",ready:true},"*")})()<\/script>';
    const frame = h('iframe', { sandbox: 'allow-scripts', style: 'display:none', 'aria-hidden': 'true' });
    const finish = text => { clearTimeout(timer); removeEventListener('message', onMsg); frame.remove(); resolve(text); };
    const onMsg = ev => {
      const d = ev.data || {};
      if (ev.source !== frame.contentWindow || d.token !== token) return;
      if (d.ready) { frame.contentWindow.postMessage({ token, code: String(code) }, '*'); return; }
      const logs = (d.logs || []).join('\n');
      finish((logs ? 'console output:\n' + clip(logs, 8000) + '\n' : '') + (d.error ? 'Error: ' + d.error : 'result: ' + clip(d.value, 8000)));
    };
    const timer = setTimeout(() => finish('Error: timed out after 5 seconds'), 5000);
    addEventListener('message', onMsg);
    frame.srcdoc = src;
    document.body.append(frame);
  });
}

/** Runs a non-UI tool. Returns {ok, text}; never throws. */
async function execTool(s, name, a) {
  try {
    if (name === 'list_files') {
      let list = await ws.list(s);
      if (a.path) { const pre = cleanPath(a.path).replace(/\/?$/, '/'); list = list.filter(p => p.startsWith(pre)); }
      return { ok: true, text: list.length ? list.join('\n') : '(no files)' };
    }
    if (name === 'search_files') {
      const q = String(a.query || '').toLowerCase(); if (!q) throw new Error('query is required');
      const hits = [];
      for (const p of await ws.list(s)) {
        if (hits.length >= 100) break;
        const c = await ws.read(s, p); if (c == null) continue;
        c.split('\n').forEach((line, i) => { if (hits.length < 100 && line.toLowerCase().includes(q)) hits.push(p + ':' + (i + 1) + ': ' + clip(line.trim(), 200)); });
      }
      return { ok: true, text: hits.length ? hits.join('\n') : 'No matches.' };
    }
    if (name === 'run_javascript') { if (typeof a.code !== 'string') throw new Error('code is required'); const t = await runJs(a.code); return { ok: !/(^|\n)Error: /.test(t), text: t }; }
    const path = cleanPath(a.path);
    if (name === 'read_file') {
      const c = await ws.read(s, path); if (c == null) throw new Error('file not found: ' + path);
      return { ok: true, text: c.length > 200000 ? c.slice(0, 200000) + '\n…(truncated)' : c };
    }
    if (name === 'write_file') {
      if (typeof a.content !== 'string') throw new Error('content must be a string');
      const existed = (await ws.read(s, path)) != null; await ws.write(s, path, a.content);
      return { ok: true, text: (existed ? 'Overwrote ' : 'Created ') + path + ' (' + toLines(a.content).length + ' lines).' };
    }
    if (name === 'edit_file') {
      if (typeof a.old_text !== 'string' || typeof a.new_text !== 'string' || !a.old_text) throw new Error('old_text and new_text are required');
      const c = await ws.read(s, path); if (c == null) throw new Error('file not found: ' + path);
      const n = c.split(a.old_text).length - 1;
      if (n !== 1) throw new Error('old_text must match exactly once, but it was found ' + n + ' times in ' + path + '. Nothing was changed.');
      await ws.write(s, path, c.replace(a.old_text, () => a.new_text));
      return { ok: true, text: 'Edited ' + path + '.' };
    }
    if (name === 'delete_file') {
      if ((await ws.read(s, path)) == null) throw new Error('file not found: ' + path);
      await ws.remove(s, path); return { ok: true, text: 'Deleted ' + path + '.' };
    }
    throw new Error('unknown tool: ' + name);
  } catch (e) { return { ok: false, text: 'Error: ' + (e.message || e) }; }
}
const toolSummary = (name, a) => clip(a.path || a.query || (a.code ? String(a.code).replace(/\s+/g, ' ') : '') || '', 120);

/* ---------- agent loop ---------- */
function systemPrompt(s) {
  const real = !!R(s.id).folder;
  return [
    'You are Claudia Code, a coding agent working inside a browser app. You act through tools; you cannot run shell commands.',
    'Workspace: ' + (real ? 'a real folder on the user\'s computer that they connected.' : 'a private in-app workspace for this session (starts empty).') + ' Paths are relative, for example "src/app.js".',
    'Working rules:',
    '- Look before you change: list or read files instead of guessing their contents.',
    '- For work with several steps, publish a task list with update_plan and keep it current.',
    '- Prefer edit_file for small changes and write_file for new files or full rewrites.',
    '- run_javascript runs in an isolated sandbox: it cannot see workspace files, so pass any code it needs inline.',
    '- When a decision belongs to the user, call ask_user instead of assuming.',
    '- If a tool result says the user denied the action, do not retry it; ask what they would prefer.',
    '- Finish multi-step work by calling wrap_up with a short honest recap, including what was not done or not checked.',
    '- Write replies in Markdown. Refer to files by their path in backticks.',
    'Permission mode: ' + s.mode + '. ' + ({
      ask: 'The user approves each change before it runs.',
      'accept-edits': 'File changes run without asking; running code still needs approval.',
      plan: 'PLAN MODE. Do not change anything. Investigate with read-only tools, then present a clear step-by-step plan and stop. The user will approve it before you build.',
      bypass: 'All tools run without asking.'
    })[s.mode],
    'Today is ' + new Date().toISOString().slice(0, 10) + '.',
    state.settings.instructions.trim() ? 'Instructions from the user that always apply:\n' + state.settings.instructions.trim() : ''
  ].filter(Boolean).join('\n');
}
const buildMessages = s => [{ role: 'system', content: systemPrompt(s) }, ...s.history];

function addItem(s, it) { it.id = uid(); s.items.push(it); ui.itemAdded(s, it); save(); return it; }
function removeItem(s, it) { const i = s.items.indexOf(it); if (i !== -1) s.items.splice(i, 1); ui.itemRemoved(s, it); save(); }
const upd = (s, it) => { ui.itemChanged(s, it); save(); };
function setWaiting(s, d) { R(s.id).waiting = Math.max(0, R(s.id).waiting + d); ui.status(s); }
/** Waits for the user; a Stop resolves it with `fallback`. */
function userDecision(s, fallback, register) {
  return new Promise(resolve => {
    const r = R(s.id); let done = false;
    const finish = v => { if (done) return; done = true; r.cancels.delete(cancel); setWaiting(s, -1); resolve(v); };
    const cancel = () => finish(fallback);
    r.cancels.add(cancel); setWaiting(s, 1); register(finish);
  });
}

async function runToolCall(s, call) {
  let args; try { args = call.args.trim() ? JSON.parse(call.args) : {}; } catch (e) { args = null; }
  const bad = args == null || typeof args !== 'object' || Array.isArray(args);
  const name = call.name;
  if (UI_TOOLS.has(name)) {
    if (bad) return 'Error: the tool arguments were not valid JSON. Send the call again with a complete JSON object.';
    if (name === 'update_plan') {
      if (!Array.isArray(args.items)) return 'Error: items must be an array.';
      s.plan = args.items.filter(x => x && x.content).slice(0, 40).map(x => ({ content: String(x.content), status: ['pending', 'in_progress', 'completed'].includes(x.status) ? x.status : 'pending' }));
      ui.plan(s); save();
      return 'Plan updated: ' + s.plan.filter(x => x.status === 'completed').length + ' of ' + s.plan.length + ' steps completed.';
    }
    if (name === 'mark_chapter') { addItem(s, { kind: 'chapter', title: clip(args.title || 'Next phase', 80) }); return 'Chapter marked.'; }
    if (name === 'wrap_up') {
      addItem(s, { kind: 'summary', recap: String(args.recap || ''), ask: args.ask ? String(args.ask) : '', actions: (Array.isArray(args.actions) && args.ask ? args.actions : []).slice(0, 2).map(String) });
      return 'Summary shown to the user. Now end your turn with your closing message.';
    }
    const options = (Array.isArray(args.options) ? args.options : []).map(String).slice(0, 4);
    if (!args.question || options.length < 2) return 'Error: ask_user needs a question and 2 to 4 options.';
    const q = addItem(s, { kind: 'question', question: String(args.question), options, multi: !!args.multi_select, sel: [], other: '', pending: true });
    const answer = await userDecision(s, null, finish => { q._answer = finish; });
    q.pending = false; q._answer = null; q.answer = answer == null ? '(stopped before answering)' : answer; upd(s, q);
    return answer == null ? 'The user stopped the turn without answering.' : 'The user answered: ' + answer;
  }
  const it = addItem(s, { kind: 'tool', name, args: bad ? {} : args, argsRaw: bad ? call.args : '', summary: bad ? '' : toolSummary(name, args), status: 'running', result: '', open: false });
  const end = (status, text) => { it.status = status; it.result = text; upd(s, it); return text; };
  if (bad) return end('error', 'Error: the tool arguments were not valid JSON. Send the call again with a complete JSON object.');
  if (!TOOLS.some(t => t.function.name === name)) return end('error', 'Error: unknown tool: ' + name);
  if (CHANGING.has(name) && s.mode !== 'bypass') {
    if (s.mode === 'plan') return end('denied', 'Plan mode is on: propose a plan instead of making changes.');
    const asks = name === 'run_javascript' ? !s.allow[name] : s.mode === 'ask' && !s.allow[name];
    if (asks) {
      if (name === 'edit_file' || name === 'write_file') { try { it.before = await ws.read(s, cleanPath(args.path)); } catch (e) { it.before = null; } }
      it.approval = 'pending'; upd(s, it);
      const choice = await userDecision(s, 'deny', finish => { it._decide = finish; });
      it._decide = null; it.approval = choice === 'deny' ? 'denied' : choice === 'always' ? 'always' : 'allowed';
      if (choice === 'always') s.allow[name] = true;
      if (choice === 'deny') return end('denied', 'The user denied this action.');
      upd(s, it);
    }
  }
  const r = await execTool(s, name, args);
  ui.filesChanged(s);
  return end(r.ok ? 'done' : 'error', r.text);
}

async function runTurn(s) {
  const r = R(s.id);
  if (r.running) return;
  r.running = true; r.abort = new AbortController(); r.stop = false; r.cancels = new Set();
  ui.status(s);
  let ended = 'ok';
  try {
    for (let n = 0; n < 25 && ended === 'ok'; n++) {
      const a = addItem(s, { kind: 'assistant', text: '', reasoning: '', streaming: true });
      let res;
      try {
        res = await streamChat(s, buildMessages(s), TOOLS, o => { a.text = o.text; a.reasoning = o.reasoning; ui.streaming(s, a); });
      } catch (e) {
        a.streaming = false;
        if (r.stop || (e && e.name === 'AbortError')) {
          ended = 'stopped'; a.stopped = true;
          if (a.text) { s.history.push({ role: 'assistant', content: a.text }); upd(s, a); } else removeItem(s, a);
        } else {
          ended = 'error';
          if (a.text || a.reasoning) { a.stopped = true; upd(s, a); if (a.text) s.history.push({ role: 'assistant', content: a.text }); } else removeItem(s, a);
          addItem(s, { kind: 'error', message: String(e && e.message || e) || 'The request failed.', hint: /Failed to fetch|NetworkError|Load failed/i.test(String(e && e.message)) ? 'The browser could not reach the provider. Check the base URL, your connection, and that the provider allows browser requests.' : '' });
        }
        break;
      }
      a.streaming = false; a.text = res.text; a.reasoning = res.reasoning;
      const msg = { role: 'assistant', content: res.text || '' };
      if (res.calls.length) msg.tool_calls = res.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args || '{}' } }));
      s.history.push(msg);
      if (!res.calls.length) { if (!res.text) a.text = '_The model returned an empty reply._'; upd(s, a); break; }
      if (res.text || res.reasoning) upd(s, a); else removeItem(s, a);
      for (const c of res.calls) {
        const text = r.stop ? 'Stopped by the user before this tool ran.' : await runToolCall(s, c);
        s.history.push({ role: 'tool', tool_call_id: c.id, content: String(text) });
      }
      ui.usage(s); save();
      if (r.stop) { ended = 'stopped'; break; }
      if (n === 24) { ended = 'limit'; addItem(s, { kind: 'note', text: 'Paused after 25 model calls in one turn. Send a message to let it continue.' }); }
    }
  } finally {
    r.running = false; r.abort = null; r.waiting = 0;
    if (ended === 'ok' && s.mode === 'plan') { s.items.filter(x => x.kind === 'planok').forEach(x => removeItem(s, x)); addItem(s, { kind: 'planok' }); }
    touch(s); ui.status(s); ui.usage(s);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification('Claudia Code', { body: sessionTitle(s) + (ended === 'error' ? ': stopped on an error' : ': finished') }); } catch (e) {}
    }
    if (r.queue.length && ended !== 'error') { const q = r.queue.shift(); ui.queue(s); sendUser(s, q.text, q.images); } else ui.queue(s);
  }
}
function stopTurn(s) {
  const r = R(s.id); if (!r.running) return;
  r.stop = true;
  for (const c of [...(r.cancels || [])]) c();
  if (r.abort) r.abort.abort();
}
/** Returns false when the message was not accepted (no key). */
function sendUser(s, text, images) {
  text = String(text || '').trim(); images = images || [];
  if (!text && !images.length) return false;
  const r = R(s.id);
  if (r.running) { r.queue.push({ text, images }); ui.queue(s); return true; }
  const p = provider(s.model.provider);
  if (!usable(p)) { ui.noKey(s, p); return false; }
  ui.noKey(s, null, true);
  s.items.filter(x => x.kind === 'planok').forEach(x => removeItem(s, x));
  s.items.filter(x => x.kind === 'summary' && !x.answered && x.actions.length).forEach(x => { x.answered = true; upd(s, x); });
  s.items.filter(x => x.kind === 'error' && !x.dismissed).forEach(x => { x.dismissed = true; upd(s, x); });
  if (!s.title) { s.title = clip(text.replace(/\s+/g, ' '), 40) || 'Image'; ui.sessions(); ui.header(); }
  addItem(s, { kind: 'user', text, images });
  repairHistory(s);
  s.history.push({ role: 'user', content: images.length ? [{ type: 'text', text: text || 'See the attached image.' }, ...images.map(u => ({ type: 'image_url', image_url: { url: u } }))] : text });
  touch(s);
  runTurn(s);
  return true;
}
function retry(s, item) { if (R(s.id).running) return; removeItem(s, item); repairHistory(s); runTurn(s); }
function approvePlan(s) {
  if (R(s.id).running) return;
  s.mode = 'accept-edits'; ui.header(); save();
  sendUser(s, 'Plan approved. Go ahead.', []);
}
async function compact(s) {
  const r = R(s.id);
  if (r.running) return;
  if (s.history.length < 2) { addItem(s, { kind: 'note', text: 'There is nothing to compact yet.' }); return; }
  const p = provider(s.model.provider); if (!usable(p)) { ui.noKey(s, p); return; }
  r.running = true; r.abort = new AbortController(); r.stop = false; r.cancels = new Set(); ui.status(s);
  const flat = s.history.map(m => {
    const c = typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map(x => x.text || '[image]').join(' ') : '';
    const calls = (m.tool_calls || []).map(t => '[called ' + t.function.name + ' ' + clip(t.function.arguments, 300) + ']').join(' ');
    return m.role.toUpperCase() + ': ' + clip(c, 4000) + (calls ? ' ' + calls : '');
  }).join('\n\n');
  try {
    const res = await streamChat(s, [
      { role: 'system', content: 'You compress coding-agent conversations. Write a faithful summary that lets the work continue: the user\'s goal, decisions made, files created or changed and their purpose, the current state, and what remains. Be specific. No preamble.' },
      { role: 'user', content: 'Summarise this conversation:\n\n' + flat }], null, null);
    if (!res.text.trim()) throw new Error('the model returned an empty summary');
    let tail = s.history.slice(-4);
    while (tail.length && tail[0].role === 'tool') tail = tail.slice(1);
    s.history = [{ role: 'user', content: 'Summary of our conversation so far (older messages were compacted):\n\n' + res.text.trim() }, ...tail];
    addItem(s, { kind: 'compact', summary: res.text.trim() });
  } catch (e) {
    if (!r.stop) addItem(s, { kind: 'error', message: 'Could not compact: ' + (e.message || e), noRetry: true });
  } finally { r.running = false; r.abort = null; ui.status(s); ui.usage(s); touch(s); }
}

/* ---------- transcript ---------- */
const T = () => $('#transcript');
let follow = true;
const isCur = s => s && s.id === state.currentId;
const scrollDown = () => { const t = T(); t.scrollTop = t.scrollHeight; };
const afterChange = () => { if (follow) scrollDown(); else $('#jump').hidden = false; };

function previewEl(it) {
  const a = it.args, box = h('div.prev');
  const add = t => toLines(t).slice(0, 80).forEach(l => box.append(h('span.add', { text: '+ ' + l })));
  const del = t => toLines(t).slice(0, 80).forEach(l => box.append(h('span.del', { text: '- ' + l })));
  if (it.name === 'edit_file') { del(a.old_text); add(a.new_text); }
  else if (it.name === 'write_file') { if (it.before != null) box.append(h('span', { text: 'Replaces the existing file (' + toLines(it.before).length + ' lines) with:' })); add(a.content); }
  else if (it.name === 'run_javascript') box.textContent = String(a.code || '');
  else box.textContent = 'This removes the file from the workspace.';
  return box;
}
const VERB = { write_file: 'write', edit_file: 'edit', delete_file: 'delete', run_javascript: 'run JavaScript' };
function itemEl(s, it) {
  const wrap = h('div.item', { data: { itemId: it.id } });
  if (it.kind === 'user') {
    wrap.classList.add('u');
    wrap.append(h('div.bub', { testid: 'msg-user' }, it.text, (it.images || []).map(u => h('img', { src: u, alt: 'attached image' }))));
  } else if (it.kind === 'assistant') {
    wrap.classList.add('a'); wrap.dataset.testid = 'msg-assistant';
    if (it.reasoning) wrap.append(h('details.think', { testid: 'thinking' }, h('summary', { text: 'Thinking' }), h('div', { text: it.reasoning })));
    wrap.append(h('div.md', { html: it.text ? md(it.text, knownFiles(s)) : (it.streaming ? '<span class="working">Working…</span>' : '') }));
    if (it.stopped) wrap.append(h('div.stopped', { text: 'Stopped' }));
  } else if (it.kind === 'tool') {
    const card = h('div.card', { testid: 'tool-card', data: { tool: it.name, status: it.status } },
      h('div.tool-head', { role: 'button', tabindex: '0', 'aria-expanded': String(!!it.open), onclick: () => { it.open = !it.open; upd(s, it); } },
        h('span.tname', { text: it.name }), h('span.tsum', { text: it.summary || '' }), h('span.st.' + it.status, { text: it.approval === 'pending' ? 'needs approval' : it.status })));
    if (it.open) card.append(h('div.tool-body', null,
      h('div', null, h('div.lbl', { text: 'Arguments' }), h('pre', { text: it.argsRaw || JSON.stringify(it.args, null, 2) })),
      it.result ? h('div', null, h('div.lbl', { text: 'Result' }), h('pre', { text: clip(it.result, 20000) })) : null));
    wrap.append(card);
    if (it.approval) {
      const ap = h('div.card.appr', { testid: 'approval-card' },
        h('div.q', { text: 'Allow Claudia Code to ' + (VERB[it.name] || it.name) + (it.args.path ? ' ' + it.args.path : '') + '?' }), previewEl(it));
      if (it.approval === 'pending') ap.append(h('div.acts', null,
        h('button.btn.sm.primary', { testid: 'approve-once', text: 'Allow once', onclick: () => it._decide && it._decide('once') }),
        h('button.btn.sm', { testid: 'approve-always', text: 'Always allow ' + it.name, onclick: () => it._decide && it._decide('always') }),
        h('button.btn.sm.danger', { testid: 'approve-deny', text: 'Deny', onclick: () => it._decide && it._decide('deny') })));
      else ap.append(h('div.small.muted', { style: 'margin-top:7px', text: { allowed: 'You allowed this once.', always: 'You allowed this tool for the rest of the session.', denied: 'You denied this.' }[it.approval] }));
      wrap.append(ap);
    }
  } else if (it.kind === 'question') {
    const submit = () => {
      const picks = it.multi ? it.sel : it.sel.slice(0, 1); const other = (it.other || '').trim();
      const ans = [...picks, ...(other ? [other] : [])].join(', ');
      if (ans && it._answer) it._answer(ans);
    };
    wrap.append(h('div.card.qcard', { testid: 'question-card' }, h('div.q', { text: it.question }),
      h('div.acts', { style: 'margin:0 0 9px' }, it.options.map(o => h('button.opt' + (it.sel.includes(o) ? '.sel' : ''), {
        testid: 'question-option', text: o, disabled: !it.pending, 'aria-pressed': String(it.sel.includes(o)),
        onclick: () => { it.sel = it.multi ? (it.sel.includes(o) ? it.sel.filter(x => x !== o) : [...it.sel, o]) : (it.sel[0] === o ? [] : [o]); upd(s, it); }
      }))),
      it.pending
        ? h('div.row', null, h('input.field', { testid: 'question-other', placeholder: 'Or type another answer', value: it.other || '', oninput: e => { it.other = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } } }),
          h('button.btn.primary', { testid: 'question-submit', text: 'Answer', onclick: submit }))
        : h('div.row', null, h('span.small.muted', { text: 'Answered: ' + (it.answer || '') }), h('button.btn.sm', { testid: 'question-submit', text: 'Answer', disabled: true, hidden: true }))));
  } else if (it.kind === 'chapter') {
    wrap.append(h('div.chapter', { testid: 'chapter', text: it.title }));
  } else if (it.kind === 'compact') {
    wrap.append(h('div.chapter', { testid: 'compact-divider', text: 'Conversation compacted' }),
      h('details.think', null, h('summary', { text: 'Summary the model now works from' }), h('div', { text: it.summary || '' })));
  } else if (it.kind === 'error') {
    wrap.append(h('div.card.err', { testid: 'error-card' }, h('div.m', null, h('b', { text: 'Request failed. ' }), it.message, it.hint ? h('div.small', { style: 'margin-top:4px', text: it.hint }) : null),
      it.noRetry || it.dismissed ? null : h('button.btn.sm', { testid: 'retry', text: 'Retry', onclick: () => retry(s, it) })));
  } else if (it.kind === 'summary') {
    const box = h('div.card.sum', { testid: 'summary-box' }, h('div.lbl', { text: 'Summary', style: 'margin-bottom:6px' }), h('div.md', { html: md(it.recap, knownFiles(s)) }));
    if (it.ask) box.append(h('div.ask', { text: it.ask }));
    if (it.ask && it.actions.length && !it.answered) box.append(h('div.acts', null, it.actions.map((a, i) =>
      h('button.btn.sm' + (i === 0 ? '.primary' : ''), { testid: 'summary-action', text: a, onclick: () => { sendUser(s, a, []); } }))));
    wrap.append(box);
  } else if (it.kind === 'planok') {
    wrap.append(h('div.card.planok', null, h('span.grow', { text: 'Plan mode: nothing has been changed. Approve the plan to let Claudia Code build it.' }),
      h('button.btn.sm.primary', { testid: 'approve-plan', text: 'Approve plan', onclick: () => approvePlan(s) })));
  } else if (it.kind === 'note') {
    wrap.append(h('div.card.note.md', { html: md(it.text) }));
  }
  return wrap;
}
const findEl = it => T().querySelector('[data-item-id="' + it.id + '"]');
function renderTranscript() {
  const s = cur(), t = T();
  t.innerHTML = '';
  const col = h('div.col', { id: 'items' });
  if (!s.items.length) col.append(h('div.empty', null, h('b', { text: 'What are we building?' })));
  else s.items.forEach(it => col.append(itemEl(s, it)));
  t.append(col); setFresh(s); follow = true; scrollDown(); $('#jump').hidden = true;
}
/* an empty session shows the greeting and the message box together in the middle of the window */
function setFresh(s) { const f = !s.items.length; $('#main').classList.toggle('fresh', f); tid('new-session').classList.toggle('on', f); }

/* ---------- sidebar, header, dock ---------- */
let menuFor = null;
function sessionRow(s) {
  return h('div.srow' + (isCur(s) ? '.active' : ''), { testid: 'session-row', data: { sessionId: s.id, status: statusOf(s) }, title: sessionTitle(s),
    onclick: e => { if (!e.target.closest('.smenu')) openSession(s.id); } },
    h('span.dot'), h('span.ttl', { text: sessionTitle(s) }),
    h('button.smenu', { testid: 'session-menu', 'aria-label': 'Session options', text: '⋯', onclick: e => { e.stopPropagation(); openRowMenu(s, e.currentTarget); } }));
}
function renderSessions() {
  const box = $('#sessions'); box.innerHTML = '';
  const q = tid('session-search').value.trim().toLowerCase();
  const all = state.sessions.filter(s => !q || sessionTitle(s).toLowerCase().includes(q));
  const pinned = all.filter(s => s.pinned && !s.archived), normal = all.filter(s => !s.pinned && !s.archived), archived = all.filter(s => s.archived);
  if (pinned.length) box.append(h('div.sec.lbl', { text: 'Pinned' }), ...pinned.map(sessionRow));
  box.append(h('div.sec.lbl', { text: 'Sessions' }), ...(normal.length ? normal.map(sessionRow) : [h('div.small.muted', { style: 'padding:4px 10px', text: q ? 'No matches.' : 'No open sessions.' })]));
  box.append(h('button.arch.sec.lbl', { testid: 'archived-toggle', 'aria-expanded': String(state.ui.archivedOpen), onclick: () => { state.ui.archivedOpen = !state.ui.archivedOpen; save(); renderSessions(); } },
    h('span', { text: 'Archived (' + archived.length + ')' }), h('span', { text: state.ui.archivedOpen ? '▾' : '▸' })));
  if (state.ui.archivedOpen) box.append(...archived.map(sessionRow));
}
function closeRowMenu() { $('#row-menu').hidden = true; menuFor = null; }
function openRowMenu(s, anchor) {
  const m = $('#row-menu');
  if (menuFor === s.id) return closeRowMenu();
  menuFor = s.id; m.innerHTML = '';
  const item = (label, testid, run, cls) => m.append(h('button' + (cls || ''), { testid, text: label, onclick: () => { closeRowMenu(); run(); } }));
  item('Rename', 'menu-rename', () => { const n = window.prompt('Name this session', sessionTitle(s)); if (n && n.trim()) { s.title = clip(n.trim(), 80); touch(s); renderSessions(); renderHeader(); } });
  item(s.pinned ? 'Unpin' : 'Pin', 'menu-pin', () => { s.pinned = !s.pinned; touch(s); renderSessions(); });
  item(s.archived ? 'Unarchive' : 'Archive', 'menu-archive', () => {
    s.archived = !s.archived; touch(s);
    if (s.archived && isCur(s)) { const next = state.sessions.find(x => !x.archived) || newSession(false); state.currentId = next.id; renderAll(); } else renderSessions();
  });
  item('Delete', 'menu-delete', () => {
    if (!window.confirm('Delete "' + sessionTitle(s) + '" and its files? This cannot be undone.')) return;
    stopTurn(s); state.sessions = state.sessions.filter(x => x !== s); delete rt[s.id];
    if (!state.sessions.length) newSession(false);
    if (!cur()) state.currentId = (state.sessions.find(x => !x.archived) || state.sessions[0]).id;
    save(); renderAll();
  }, '.danger');
  const r = anchor.getBoundingClientRect();
  m.hidden = false;
  m.style.left = Math.min(r.left, innerWidth - 170) + 'px'; m.style.top = Math.min(r.bottom + 4, innerHeight - 160) + 'px';
}
function openSession(id) { if (id === state.currentId) return; state.currentId = id; save(); renderAll(); }
function modelLabel(s) { return s.model.id; }
function renderUsage() {
  const u = cur().usage;
  tid('usage').textContent = u.inp || u.out ? u.inp + ' in · ' + u.out + ' out · ' + (u.costKnown ? '' : '≥ ') + '$' + u.cost.toFixed(4) : '';
}
function renderHeader() {
  const s = cur();
  tid('session-title').textContent = sessionTitle(s);
  document.title = sessionTitle(s) + ' · Claudia Code';
  const mp = provider(s.model.provider);
  const mb = tid('model-button'); mb.textContent = modelLabel(s); mb.title = 'Choose a model';
  if (mp) mb.append(h('span.prov-name', { text: mp.name }));
  tid('mode-select').value = s.mode; tid('effort-select').value = s.effort;
  renderUsage(); renderSendState();
  const fold = R(s.id).folder;
  $('#folder-note').textContent = fold ? fold.name : 'Private workspace';
  tid('connect-folder').title = fold ? 'Working in the folder "' + fold.name + '". Click to connect a different one.' : 'Files live in this session\'s private workspace. Click to connect a folder on this computer.';
}
const SVG_SEND = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 13V3.6M3.6 7.6 8 3.2l4.4 4.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_STOP = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.8" fill="currentColor"/></svg>';
function renderSendState() {
  const b = tid('send'), run = R(cur().id).running;
  b.dataset.state = run ? 'stop' : 'send'; b.innerHTML = run ? SVG_STOP : SVG_SEND;
  b.setAttribute('aria-label', run ? 'Stop' : 'Send'); b.title = run ? 'Stop (Esc)' : 'Send (Enter)';
}
const ICON = { completed: '✓', in_progress: '▸', pending: '○' };
const taskEl = t => h('div.titem', { testid: 'task-item', data: { status: t.status } }, h('span.ic', { text: ICON[t.status] }), h('span.tx', { text: t.content }));
const planCount = s => s.plan.filter(t => t.status === 'completed').length + '/' + s.plan.length;
function renderTasks() {
  const s = cur(), box = $('#tasks');
  box.hidden = !s.plan.length; box.innerHTML = '';
  if (!s.plan.length) return;
  const now = s.plan.find(t => t.status === 'in_progress');
  box.append(h('div.tasks-head', { role: 'button', 'aria-expanded': String(state.ui.tasksOpen), onclick: () => { state.ui.tasksOpen = !state.ui.tasksOpen; save(); renderTasks(); } },
    h('span.lbl', { text: 'Tasks' }), h('span.mono.small', { testid: 'task-count', text: planCount(s) }),
    h('span.grow.small.muted', { text: !state.ui.tasksOpen && now ? now.content : '', style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }),
    h('span.muted', { text: state.ui.tasksOpen ? '▾' : '▸' })));
  if (state.ui.tasksOpen) box.append(...s.plan.map(taskEl));
}
function renderQueue() {
  const s = cur(), box = $('#queue'); box.innerHTML = '';
  R(s.id).queue.forEach((q, i) => box.append(h('span.chip', { testid: 'queue-chip', title: 'Will be sent when the current turn ends' },
    h('span', { text: 'Queued: ' + (q.text || 'image') }), h('button', { 'aria-label': 'Remove queued message', text: '×', onclick: () => { R(s.id).queue.splice(i, 1); renderQueue(); } }))));
}

/* ---------- hooks the agent loop calls ---------- */
let streamRaf = 0;
const ui = {
  itemAdded(s, it) { if (!isCur(s)) return; const col = $('#items'); if (s.items.length === 1) col.innerHTML = ''; setFresh(s); col.append(itemEl(s, it)); afterChange(); },
  itemRemoved(s, it) { if (!isCur(s)) return; const el = findEl(it); if (el) el.remove(); if (!s.items.length) renderTranscript(); },
  itemChanged(s, it) { if (!isCur(s)) return; const el = findEl(it); if (el) el.replaceWith(itemEl(s, it)); afterChange(); },
  streaming(s, it) {
    if (!isCur(s) || streamRaf) return;
    streamRaf = requestAnimationFrame(() => { streamRaf = 0; const el = findEl(it); if (el && s.items.includes(it)) { const open = el.querySelector('details') && el.querySelector('details').open; const n = itemEl(s, it); if (open) n.querySelector('details').open = true; el.replaceWith(n); afterChange(); } });
  },
  status(s) {
    document.querySelectorAll('[data-session-id="' + s.id + '"]').forEach(r => { r.dataset.status = statusOf(s); });
    if (isCur(s)) renderSendState();
  },
  plan(s) { if (isCur(s)) { renderTasks(); if (state.ui.tab === 'tasks') renderPane(); } },
  filesChanged(s) { if (isCur(s) && paneOpen() && state.ui.tab !== 'tasks') renderPane(); },
  usage(s) { if (isCur(s)) renderUsage(); },
  queue(s) { if (isCur(s)) renderQueue(); },
  sessions: () => renderSessions(), header: () => renderHeader(),
  noKey(s, p, hide) {
    if (!isCur(s)) return;
    $('#nokey').hidden = !!hide;
    if (!hide) $('#nokey-text').textContent = p ? 'Add an API key for ' + p.name + ' in Settings to use ' + s.model.id + '.' : 'This session\'s provider no longer exists. Choose another model.';
  }
};
const sysDark = matchMedia('(prefers-color-scheme: dark)');
const themeNow = () => { const t = state.settings.theme; return t === 'dark' || (t === 'system' && sysDark.matches) ? 'dark' : 'light'; };
function applyTheme() { document.documentElement.dataset.theme = themeNow(); }
/* in a narrow window the side pane starts closed and opens over the chat, without changing the saved layout */
let narrowPane = false;
const isNarrow = () => matchMedia('(max-width:720px)').matches;
const paneOpen = () => isNarrow() ? narrowPane : state.ui.pane;
const setPane = v => { if (isNarrow()) narrowPane = v; else state.ui.pane = v; };
function applyLayout() {
  $('#sidebar').hidden = !state.ui.sidebar; $('#pane').hidden = !paneOpen();
  (state.ui.sidebar ? $('.brand') : $('#head')).prepend(tid('toggle-sidebar'));   // the sidebar button lives in the sidebar while it is open
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === state.ui.tab));
}
function renderAll() {
  applyTheme(); applyLayout(); renderSessions(); renderHeader(); renderTranscript(); renderTasks(); renderQueue(); renderAtts(); renderPane();
  $('#nokey').hidden = true; hideSlash();
}

/* ---------- composer ---------- */
let atts = [];
const SLASH = [
  ['/help', 'List these commands'], ['/clear', 'Empty this conversation and plan (files stay)'], ['/compact', 'Summarise older messages to free up context'],
  ['/model', 'Choose a model'], ['/mode', 'Set the permission mode: ask, accept-edits, plan, bypass'], ['/export', 'Download the transcript as Markdown'],
  ['/settings', 'Open settings'], ['/theme', 'Switch between light and dark']
];
let slashAt = 0;
const hideSlash = () => { $('#slash').hidden = true; };
const slashMatches = () => { const v = tid('composer').value; if (v[0] !== '/' || v.includes('\n')) return []; const w = v.split(/\s/)[0].toLowerCase(); return SLASH.filter(c => c[0].startsWith(w)); };
function renderSlash() {
  const box = $('#slash'), list = slashMatches();
  box.hidden = !list.length; if (!list.length) return;
  slashAt = Math.min(slashAt, list.length - 1); box.innerHTML = '';
  list.forEach((c, i) => box.append(h('button.sl' + (i === slashAt ? '.on' : ''), { testid: 'slash-item', type: 'button', onclick: () => pickSlash(c[0]) }, h('b', { text: c[0] }), h('span.muted', { text: c[1] }))));
}
function pickSlash(cmd) {
  const ta = tid('composer'); const arg = ta.value.split(/\s+/).slice(1).join(' ').trim();
  if (cmd === '/mode' && !arg) { ta.value = '/mode '; ta.focus(); renderSlash(); return; }
  ta.value = ''; autosize(); hideSlash(); runSlash(cmd, arg);
}
function runSlash(cmd, arg) {
  const s = cur();
  if (cmd === '/help') addItem(s, { kind: 'note', text: '**Commands**\n\n' + SLASH.map(c => '- `' + c[0] + '` ' + c[1]).join('\n') + '\n\n**Keys:** Enter sends, Shift+Enter adds a line, Esc stops, Ctrl/Cmd+B hides the sidebar, Ctrl/Cmd+Shift+O starts a session, Ctrl/Cmd+, opens settings.' });
  else if (cmd === '/clear') { if (R(s.id).running) stopTurn(s); s.items = []; s.history = []; s.plan = []; s.allow = {}; R(s.id).queue = []; touch(s); renderAll(); }
  else if (cmd === '/compact') compact(s);
  else if (cmd === '/model') openModelDialog();
  else if (cmd === '/settings') openSettings();
  else if (cmd === '/export') exportTranscript(s);
  else if (cmd === '/theme') { state.settings.theme = themeNow() === 'dark' ? 'light' : 'dark'; applyTheme(); save(); }
  else if (cmd === '/mode') {
    if (MODES[arg]) { s.mode = arg; touch(s); renderHeader(); } else addItem(s, { kind: 'note', text: 'Unknown mode `' + arg + '`. Use one of: ' + Object.keys(MODES).map(m => '`' + m + '`').join(', ') + '.' });
  }
}
function autosize() { const ta = tid('composer'); ta.style.height = 'auto'; ta.style.height = Math.min(220, ta.scrollHeight) + 'px'; }
function submit() {
  const ta = tid('composer'), text = ta.value;
  const list = slashMatches();
  if (list.length) { const w = text.split(/\s/)[0].toLowerCase(); const exact = list.find(c => c[0] === w); return pickSlash((exact || list[slashAt] || list[0])[0]); }
  if (sendUser(cur(), text, atts)) { ta.value = ''; atts = []; renderAtts(); autosize(); follow = true; scrollDown(); }
}
function renderAtts() {
  const box = $('#atts'); box.innerHTML = '';
  atts.forEach((u, i) => box.append(h('div.att', { testid: 'attachment' }, h('img', { src: u, alt: 'attachment ' + (i + 1) }), h('button', { 'aria-label': 'Remove image', text: '×', onclick: () => { atts.splice(i, 1); renderAtts(); } }))));
}
function addImages(files) {
  [...files].filter(f => /^image\//.test(f.type)).slice(0, 6 - atts.length).forEach(f => {
    if (f.size > 5e6) { addItem(cur(), { kind: 'note', text: 'That image is larger than 5 MB and was not attached.' }); return; }
    const rd = new FileReader(); rd.onload = () => { atts.push(String(rd.result)); renderAtts(); }; rd.readAsDataURL(f);
  });
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
  const a = h('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function exportTranscript(s) {
  const out = ['# ' + sessionTitle(s), '', '_Exported from Claudia Code on ' + new Date().toISOString().slice(0, 10) + '. Model: ' + s.model.id + '._', ''];
  for (const it of s.items) {
    if (it.kind === 'user') out.push('## You', '', it.text + (it.images && it.images.length ? '\n\n_(' + it.images.length + ' image attached)_' : ''), '');
    else if (it.kind === 'assistant') out.push('## Claudia Code', '', it.text + (it.stopped ? '\n\n_(stopped)_' : ''), '');
    else if (it.kind === 'tool') out.push('- **' + it.name + '** `' + (it.summary || '') + '` (' + it.status + ')', '');
    else if (it.kind === 'question') out.push('> **Question:** ' + it.question + '  \n> **Answer:** ' + (it.answer || ''), '');
    else if (it.kind === 'summary') out.push('> **Summary:** ' + it.recap + (it.ask ? '  \n> ' + it.ask : ''), '');
    else if (it.kind === 'chapter') out.push('---', '', '### ' + it.title, '');
    else if (it.kind === 'compact') out.push('---', '', '_Conversation compacted here._', '');
    else if (it.kind === 'error') out.push('> **Error:** ' + it.message, '');
  }
  download((sessionTitle(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'session') + '.md', out.join('\n'), 'text/markdown');
}

/* ---------- right pane ---------- */
let paneSeq = 0;
async function renderPane() {
  applyLayout();
  if (!paneOpen()) return;
  const s = cur(), r = R(s.id), seq = ++paneSeq, tab = state.ui.tab;
  const kids = [];
  if (tab === 'files') {
    const list = await ws.list(s);
    if (r.sel && !list.includes(r.sel)) r.sel = null;
    const content = r.sel ? await ws.read(s, r.sel) : null;
    kids.push(h('div.row', null, h('span.lbl.grow', { text: list.length + (list.length === 1 ? ' file' : ' files') + (r.folder ? ' in ' + r.folder.name : ' in this workspace') }),
      h('button.btn.sm', { testid: 'file-download', text: 'Download', disabled: content == null, onclick: () => download(r.sel.split('/').pop(), content) })));
    kids.push(h('div', null, list.length ? list.map(p => h('div.frow' + (p === r.sel ? '.on' : ''), { testid: 'file-row', text: p, onclick: () => { r.sel = p; renderPane(); } }))
      : h('div.small.muted', { text: 'No files yet. Ask Claudia Code to create one, or connect a folder.' })));
    const view = h('div.fview', { testid: 'file-view' });
    if (content == null) view.append(h('div.small.muted', { style: 'padding:6px 12px', text: 'Select a file to read it.' }));
    else content.split('\n').slice(0, 5000).forEach((line, i) => view.append(h('div.ln', null, h('span.n', { text: String(i + 1) }), h('span.c', { text: line }))));
    kids.push(view);
  } else if (tab === 'changes') {
    const rows = [];
    for (const p of Object.keys(s.orig).sort()) {
      const now = await ws.read(s, p), was = s.orig[p];
      if (now === was) continue;
      const d = diffLines(was, now), open = !!r.openDiffs[p];
      const row = h('div.crow', { testid: 'change-row', onclick: e => { if (!e.target.closest('.diff')) { r.openDiffs[p] = !open; renderPane(); } } }, h('div.chead', { role: 'button', 'aria-expanded': String(open) },
        h('span.grow', { text: p + (was == null ? ' (new)' : now == null ? ' (deleted)' : '') }), h('span.cnt-a', { text: '+' + d.add }), h('span.cnt-d', { text: '-' + d.del })));
      if (open) row.append(h('div.diff', null, d.ops.slice(0, 3000).map(([k, t]) => h('div.' + (k === '+' ? 'da' : k === '-' ? 'dd' : 'dc'), { testid: k === '+' ? 'diff-add' : k === '-' ? 'diff-del' : null, text: k + ' ' + t }))));
      rows.push(row);
    }
    kids.push(h('div.lbl', { text: rows.length + (rows.length === 1 ? ' file changed' : ' files changed') + ' in this session' }),
      rows.length ? rows : h('div.small.muted', { text: 'Nothing has been changed yet.' }));
  } else if (tab === 'preview') {
    const pages = (await ws.list(s)).filter(p => /\.html?$/i.test(p));
    if (!pages.includes(r.page)) r.page = pages[0] || '';
    const frame = h('iframe', { id: 'preview-frame', testid: 'preview-frame', sandbox: 'allow-scripts', title: 'Page preview' });
    const loadPage = async () => { frame.srcdoc = r.page ? await inlineAssets(s, r.page) : '<p style="font:14px system-ui;color:#666;padding:16px">No HTML file to preview yet.</p>'; };
    kids.push(h('div.row', null,
      h('select.field.grow', { testid: 'preview-select', 'aria-label': 'Page to preview', onchange: e => { r.page = e.target.value; loadPage(); } }, pages.length ? pages.map(p => h('option', { value: p, text: p, selected: p === r.page })) : h('option', { value: '', text: 'No HTML files' })),
      h('button.btn.sm', { testid: 'preview-refresh', text: 'Refresh', onclick: loadPage })), frame);
    await loadPage();
  } else {
    kids.push(h('div.row', null, h('span.lbl.grow', { text: 'Plan' }), h('span.mono.small', { text: s.plan.length ? planCount(s) : '' })),
      s.plan.length ? h('div', null, s.plan.map(taskEl)) : h('div.small.muted', { text: 'No task list yet. Claudia Code publishes one when the work has several steps.' }));
  }
  if (seq !== paneSeq) return;                       // a newer render started while this one awaited
  const body = $('#pane-body'); body.innerHTML = ''; body.append(...kids.flat());
}
/** Pulls workspace CSS and JS referenced by a page into it so the sandboxed preview can show them. */
async function inlineAssets(s, page) {
  let html = (await ws.read(s, page)) || '';
  const dir = page.includes('/') ? page.slice(0, page.lastIndexOf('/') + 1) : '';
  const get = async ref => { if (/^([a-z]+:)?\/\//i.test(ref) || ref.startsWith('data:')) return null; try { return await ws.read(s, cleanPath(ref.startsWith('/') ? ref : dir + ref)); } catch (e) { return null; } };
  for (const m of [...html.matchAll(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi)]) {
    const hr = /href=["']([^"']+)["']/i.exec(m[0]); const css = hr && await get(hr[1]);
    if (css != null) html = html.replace(m[0], () => '<style>' + css.replace(/<\/style/gi, '<\\/style') + '</style>');
  }
  for (const m of [...html.matchAll(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi)]) {
    const js = await get(m[2]);
    if (js != null) html = html.replace(m[0], () => '<script' + m[1] + m[3] + '>' + js.replace(/<\/script/gi, '<\\/script') + '</' + 'script>');
  }
  return html;
}
function openFile(path) { const s = cur(); R(s.id).sel = path; setPane(true); state.ui.tab = 'files'; save(); renderPane(); }
async function connectFolder() {
  const s = cur();
  if (!window.showDirectoryPicker) { addItem(s, { kind: 'note', text: 'This browser cannot open folders. Use Chrome, Edge or Brave, or keep using the private workspace.' }); return; }
  try { R(s.id).folder = await window.showDirectoryPicker({ mode: 'readwrite' }); await ws.list(s); renderHeader(); renderPane(); }
  catch (e) { if (e && e.name !== 'AbortError') addItem(s, { kind: 'note', text: 'Could not open that folder: ' + (e.message || e) }); }
}

/* ---------- dialogs ---------- */
function closeDialog() { $('#dialogs').innerHTML = ''; }
function dialog(testid, title, body, foot) {
  closeDialog();
  const veil = h('div.veil', { onmousedown: e => { if (e.target === veil) closeDialog(); } },
    h('div.dlg', { testid, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div.dlg-head', null, h('span', { text: title }), h('button.icon', { 'aria-label': 'Close', text: '×', onclick: closeDialog, testid: testid === 'settings-dialog' ? null : 'dialog-close' })),
      h('div.dlg-body', null, body), foot ? h('div.dlg-foot', null, foot) : null));
  $('#dialogs').append(veil);
  return veil;
}
function chooseModel(pid, id) {
  const s = cur(); id = String(id || '').trim(); if (!id || !provider(pid)) return;
  s.model = { provider: pid, id }; state.settings.defaultModel = { provider: pid, id };
  touch(s); closeDialog(); renderHeader(); $('#nokey').hidden = true;
}
const price = v => isFinite(v) ? '$' + (v * 1e6 >= 100 ? (v * 1e6).toFixed(0) : (v * 1e6).toFixed(2).replace(/\.?0+$/, '')) : '?';
async function openModelDialog() {
  const s = cur(), provs = state.settings.providers.filter(usable);
  const list = h('div.mlist'), search = h('input.field', { testid: 'model-search', placeholder: 'Search models, for example deepseek, claude, flash', 'aria-label': 'Search models' });
  const status = h('div.small.muted');
  const custProv = h('select.field', { testid: 'model-custom-provider', 'aria-label': 'Provider for the model ID', style: 'max-width:170px' }, provs.map(p => h('option', { value: p.id, text: p.name, selected: p.id === s.model.provider })));
  const custId = h('input.field.mono', { testid: 'model-custom', placeholder: 'Or type any model ID', 'aria-label': 'Model ID', onkeydown: e => { if (e.key === 'Enter') chooseModel(custProv.value, custId.value); } });
  let all = [];
  const paint = () => {
    const q = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hit = all.filter(m => q.every(w => (m.id + ' ' + m.name + ' ' + m.pname).toLowerCase().includes(w)));
    list.innerHTML = '';
    hit.slice(0, 300).forEach(m => list.append(h('button.mopt' + (m.pid === s.model.provider && m.id === s.model.id ? '.on' : ''), { testid: 'model-option', type: 'button', data: { modelId: m.id, providerId: m.pid }, onclick: () => chooseModel(m.pid, m.id) },
      h('span.tag', { text: m.pname }), h('span.id', { text: m.id }),
      h('span.meta', { text: [m.ctx ? (m.ctx >= 1e6 ? (m.ctx / 1e6).toFixed(m.ctx % 1e6 ? 1 : 0) + 'M' : Math.round(m.ctx / 1000) + 'k') + ' ctx' : '', isFinite(m.pin) ? price(m.pin) + ' in / ' + price(m.pout) + ' out per 1M' : ''].filter(Boolean).join(' · ') }))));
    if (!hit.length) list.append(h('div.small.muted', { style: 'padding:12px', text: all.length ? 'No model matches that search.' : 'Loading models…' }));
    if (hit.length > 300) list.append(h('div.small.muted', { style: 'padding:8px 12px', text: 'Showing 300 of ' + hit.length + '. Type to narrow the list.' }));
  };
  search.addEventListener('input', paint);
  if (!provs.length) {
    dialog('model-dialog', 'Choose a model', [h('div', { text: 'No provider has an API key yet. Add your OpenRouter or Abliteration key in Settings, then come back here.' })],
      [h('button.btn.primary', { text: 'Open settings', onclick: openSettings })]);
    return;
  }
  dialog('model-dialog', 'Choose a model', [search, list, status, h('div.row', null, custProv, custId, h('button.btn', { testid: 'model-custom-use', text: 'Use', onclick: () => chooseModel(custProv.value, custId.value) }))]);
  paint(); search.focus();
  const errs = [];
  await Promise.all(provs.map(async p => {
    const ms = await fetchModels(p);
    if (modelCache[p.id].error) errs.push(p.name + ': could not load the model list (' + modelCache[p.id].error + '). You can still type a model ID.');
    all = all.concat(ms.map(m => ({ ...m, pid: p.id, pname: p.name })));
    all.sort((a, b) => (a.pid === s.model.provider ? 0 : 1) - (b.pid === s.model.provider ? 0 : 1) || a.pid.localeCompare(b.pid) || a.id.localeCompare(b.id));
    if (!document.body.contains(list)) return;
    status.textContent = errs.join(' '); paint();
  }));
  if (document.body.contains(list) && !all.length) { list.innerHTML = ''; list.append(h('div.small.muted', { style: 'padding:12px', text: 'No models were returned. Type a model ID below.' })); }
}
function openSettings() {
  const st = state.settings;
  const draft = st.providers.map(p => ({ ...p }));
  const provBox = h('div', { style: 'display:grid;gap:8px' });
  const paintProvs = () => {
    provBox.innerHTML = '';
    draft.forEach((p, i) => {
      const saved = !!p.apiKey && !p._new;
      provBox.append(h('div.prov', { testid: 'provider-row', data: { providerId: p.id } },
        h('div.row', null,
          h('input.field', { testid: 'provider-name', value: p.name, 'aria-label': 'Provider name', readOnly: !!p.builtin, style: 'max-width:180px;font-weight:700', oninput: e => { p.name = e.target.value; } }),
          h('input.field.mono.grow', { testid: 'set-base-url', value: p.baseUrl, placeholder: 'https://example.com/v1', 'aria-label': p.name + ' base URL', oninput: e => { p.baseUrl = e.target.value.trim(); } }),
          p.builtin ? null : h('button.btn.sm.danger', { testid: 'provider-delete', text: 'Remove', onclick: () => { draft.splice(i, 1); paintProvs(); } })),
        h('div.row', null,
          h('input.field.mono.grow', { testid: 'set-api-key', type: 'password', autocomplete: 'off', placeholder: saved ? 'Paste a new key to replace the saved one' : 'Paste API key', 'aria-label': p.name + ' API key', oninput: e => { p._typed = e.target.value.trim(); } }),
          h('span.small.muted', { testid: 'key-status', text: p.apiKey ? 'Saved, ends in ' + p.apiKey.slice(-4) : 'No key saved' }),
          p.apiKey ? h('button.btn.sm', { testid: 'key-remove', text: 'Remove key', onclick: () => { p.apiKey = ''; p._typed = ''; paintProvs(); } }) : null)));
    });
  };
  paintProvs();
  const sel = (testid, opts, val, label) => h('select.field', { testid, 'aria-label': label }, opts.map(([v, t]) => h('option', { value: v, text: t, selected: v === val })));
  const defProv = h('select.field', { testid: 'set-default-provider', 'aria-label': 'Default provider' }, draft.map(p => h('option', { value: p.id, text: p.name, selected: p.id === st.defaultModel.provider })));
  const defModel = h('input.field.mono', { testid: 'set-default-model', value: st.defaultModel.id, 'aria-label': 'Default model ID' });
  const defMode = sel('set-default-mode', Object.entries(MODES), st.defaultMode, 'Default permission mode');
  const theme = sel('set-theme', [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match this computer']], st.theme, 'Colour mode');
  const instr = h('textarea.field', { testid: 'set-instructions', rows: '4', placeholder: 'Standing instructions sent with every request, for example your stack or code style.', 'aria-label': 'Custom instructions' });
  instr.value = st.instructions;
  const notifyState = () => !('Notification' in window) ? 'Not supported in this browser' : Notification.permission === 'granted' ? 'Notifications are on' : Notification.permission === 'denied' ? 'Blocked in browser settings' : 'Notify me when a task finishes';
  const notify = h('button.btn.sm', { testid: 'set-notify', text: notifyState(), onclick: async () => { if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) {} } notify.textContent = notifyState(); } });
  const saveAll = () => {
    for (const p of draft) { if (p._typed) p.apiKey = p._typed; delete p._typed; delete p._new; p.name = p.name.trim() || 'Provider'; p.baseUrl = (p.baseUrl || '').replace(/\/+$/, ''); delete modelCache[p.id]; }
    st.providers = draft;
    st.defaultModel = { provider: provider(defProv.value) ? defProv.value : draft[0].id, id: defModel.value.trim() || st.defaultModel.id };
    st.defaultMode = defMode.value; st.theme = theme.value; st.instructions = instr.value;
    saveNow(); closeDialog(); renderAll();
  };
  dialog('settings-dialog', 'Settings', [
    h('div', null, h('div.lbl', { text: 'Providers', style: 'margin-bottom:7px' }), provBox,
      h('div.row', { style: 'margin-top:8px' }, h('button.btn.sm', { testid: 'add-provider', text: 'Add an OpenAI-compatible provider', onclick: () => { draft.push({ id: 'p' + uid(), name: 'Custom', baseUrl: '', apiKey: '', _new: true }); paintProvs(); } }),
        h('span.small.muted', { text: 'Keys are stored only in this browser and sent only to their own provider.' }))),
    h('div', null, h('div.lbl', { text: 'Colour mode', style: 'margin-bottom:7px' }), h('div.two', null, theme)),
    h('div', null, h('div.lbl', { text: 'Defaults for new sessions', style: 'margin-bottom:7px' }), h('div.two', null, defProv, defModel, defMode)),
    h('div', null, h('div.lbl', { text: 'Custom instructions', style: 'margin-bottom:7px' }), instr),
    h('div.row', null, notify, h('span.grow'), h('button.btn.sm.danger', { testid: 'delete-all', text: 'Delete all data', onclick: () => {
      if (!window.confirm('Delete every session, file, setting and saved key in Claudia Code on this browser? This cannot be undone.')) return;
      state.sessions.forEach(stopTurn); localStorage.removeItem(LS_KEY); Object.keys(rt).forEach(k => delete rt[k]); state = freshState(); newSession(); closeDialog(); renderAll();
    } }))
  ], [h('button.btn', { testid: 'settings-close', text: 'Cancel', onclick: closeDialog }), h('button.btn.primary', { testid: 'settings-save', text: 'Save', onclick: saveAll })]);
}

/* ---------- events and start-up ---------- */
function init() {
  load(); renderAll();
  const ta = tid('composer');
  tid('new-session').onclick = () => { newSession(); renderAll(); ta.focus(); };
  tid('session-search').oninput = renderSessions;
  tid('toggle-sidebar').onclick = () => { state.ui.sidebar = !state.ui.sidebar; save(); applyLayout(); };
  tid('toggle-pane').onclick = () => { setPane(!paneOpen()); save(); renderPane(); };
  $('#pane-close').onclick = () => { setPane(false); save(); renderPane(); };
  matchMedia('(max-width:720px)').addEventListener('change', () => { narrowPane = false; renderPane(); });
  sysDark.addEventListener('change', applyTheme);
  tid('open-settings').onclick = openSettings; $('#nokey-open').onclick = openSettings;
  tid('connect-folder').onclick = connectFolder;
  tid('model-button').onclick = openModelDialog;
  tid('mode-select').onchange = e => { cur().mode = e.target.value; touch(cur()); };
  tid('effort-select').onchange = e => { cur().effort = e.target.value; state.settings.defaultEffort = e.target.value; touch(cur()); };
  tid('send').onclick = () => { const s = cur(); if (R(s.id).running && !ta.value.trim() && !atts.length) stopTurn(s); else submit(); };
  tid('attach').onclick = () => $('#file-input').click();
  $('#file-input').onchange = e => { addImages(e.target.files); e.target.value = ''; };
  document.querySelectorAll('.tab').forEach(t => { t.onclick = () => { state.ui.tab = t.dataset.tab; setPane(true); save(); renderPane(); }; });
  $('#jump').onclick = () => { follow = true; scrollDown(); $('#jump').hidden = true; };
  T().addEventListener('scroll', () => { const t = T(); follow = t.scrollHeight - t.scrollTop - t.clientHeight < 60; $('#jump').hidden = follow; });
  T().addEventListener('click', e => {
    const copy = e.target.closest('[data-testid="code-copy"]');
    if (copy) { const code = copy.closest('.code').querySelector('pre').textContent; Promise.resolve(navigator.clipboard && navigator.clipboard.writeText(code)).then(() => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); }, () => { copy.textContent = 'Copy failed'; }); return; }
    const link = e.target.closest('[data-path]'); if (link) { e.preventDefault(); openFile(link.dataset.path); }
  });
  ta.addEventListener('input', () => { autosize(); slashAt = 0; renderSlash(); });
  ta.addEventListener('paste', e => { const f = e.clipboardData && e.clipboardData.files; if (f && f.length && [...f].some(x => /^image\//.test(x.type))) { e.preventDefault(); addImages(f); } });
  ta.addEventListener('keydown', e => {
    const open = !$('#slash').hidden;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); const n = slashMatches().length; slashAt = (slashAt + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; renderSlash(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
  });
  document.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey, k = (e.key || '').toLowerCase();
    if (k === 'escape') {
      if ($('#dialogs').firstChild) closeDialog(); else if (!$('#row-menu').hidden) closeRowMenu(); else if (!$('#slash').hidden) hideSlash(); else stopTurn(cur());
    } else if (mod && !e.shiftKey && k === 'b') { e.preventDefault(); tid('toggle-sidebar').click(); }
    else if (mod && e.shiftKey && k === 'o') { e.preventDefault(); tid('new-session').click(); }
    else if (mod && !e.shiftKey && k === ',') { e.preventDefault(); if (!$('#dialogs').firstChild) openSettings(); }
  });
  document.addEventListener('mousedown', e => { if (!e.target.closest('#row-menu') && !e.target.closest('.smenu')) closeRowMenu(); });
  addEventListener('beforeunload', saveNow);
  addEventListener('pagehide', saveNow);
  window.__rkv = { version: 1, get state() { return state; }, requestFor };
  ta.focus();
}
init();
}
