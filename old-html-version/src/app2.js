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
