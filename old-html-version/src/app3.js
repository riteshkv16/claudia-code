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
