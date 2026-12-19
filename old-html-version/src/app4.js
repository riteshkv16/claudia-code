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
