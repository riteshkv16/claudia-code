// Browser test runner for Claudia Code. Drives the real page through its data-testid hooks
// against the local mock API. Open the app, set window.__TEST_API = "http://localhost:8765", load this file from there, then call __t.runAll().
(() => {
  const API = window.__TEST_API || location.origin;   // the mock API may run on another port than the app
  const BASE = API + '/v1';
  const KEY = 'test-key-123';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const sel = t => `[data-testid="${t}"]`;
  const vis = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const qa = (t, root = document) => [...root.querySelectorAll(sel(t))];
  const q = (t, root = document) => qa(t, root).find(vis) || null;      // first visible
  const qv = (t, root = document) => qa(t, root).filter(vis);
  const last = a => a[a.length - 1];
  const txt = el => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
  const assert = (c, m) => { if (!c) throw new Error(m); };
  async function waitFor(fn, what, ms = 7000) {
    const t0 = Date.now();
    for (;;) {
      let v; try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what);
      await sleep(40);
    }
  }
  function setVal(el, v) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const key = (el, k, o = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: o.code || k, bubbles: true, cancelable: true, ...o }));
  const click = el => { assert(el, 'element to click is missing'); el.click(); };
  const sendBtn = () => q('send');
  const running = () => sendBtn() && sendBtn().dataset.state === 'stop';
  const idle = () => sendBtn() && sendBtn().dataset.state === 'send';
  const waitIdle = (ms = 9000) => waitFor(idle, 'turn to finish', ms);
  async function send(text, { wait = true } = {}) {
    const c = q('composer'); assert(c, 'composer missing');
    setVal(c, text); await sleep(30); click(sendBtn()); await sleep(80);
    if (wait) { await waitIdle(); await sleep(60); }
  }
  const assistants = () => qv('msg-assistant');
  const lastA = () => txt(last(assistants()));
  const users = () => qv('msg-user');
  const transcriptText = () => txt(q('transcript'));
  const setMode = async m => { setVal(q('mode-select'), m); await sleep(50); };
  const log = async () => (await fetch(BASE + '/_log')).json();
  const lastLog = async () => last(await log());
  const pendingBtn = t => last(qv(t).filter(b => !b.disabled));
  const waitApproval = () => waitFor(() => pendingBtn('approve-once'), 'approval card');
  const cards = tool => qv('tool-card').filter(c => !tool || c.dataset.tool === tool);
  const activeRow = () => qv('session-row').find(r => /active|selected|current/.test(r.className) || r.getAttribute('aria-current') || r.getAttribute('aria-selected') === 'true');
  async function openTab(t) { if (!vis(q('pane')) || !q(t)) { click(q('toggle-pane')); await sleep(100); } click(q(t)); await sleep(120); }
  async function openFile(path) {
    await openTab('tab-files');
    const row = await waitFor(() => qv('file-row').find(r => txt(r).includes(path)), 'file row ' + path, 3000);
    click(row); await sleep(120);
    return txt(q('file-view'));
  }
  const fileNames = async () => { await openTab('tab-files'); return qv('file-row').map(txt); };
  async function openSettings() { click(q('open-settings')); await waitFor(() => q('settings-dialog'), 'settings dialog'); }
  async function saveSettings() { click(q('settings-save')); await sleep(150); if (q('settings-dialog') && q('settings-close')) { click(q('settings-close')); await sleep(100); } }

  const T = {};
  T.A01_no_key_notice = async () => {
    await fetch(BASE + '/_reset');
    await send('hello', { wait: false }); await sleep(300);
    assert(q('no-key-notice') && /OpenRouter/.test(txt(q('no-key-notice'))), 'no-key notice not shown or does not name the provider: ' + txt(q('no-key-notice')));
    assert(q('composer').value === 'hello', 'draft lost when the key was missing'); setVal(q('composer'), '');
    assert((await log()).length === 0, 'a request was sent without a key');
    assert(idle(), 'app not idle after no-key notice');
  };
  T.A02_settings_save_key = async () => {
    await openSettings();
    assert(q('set-api-key').type === 'password', 'api key field is not a password input');
    setVal(q('set-base-url'), BASE); setVal(q('set-api-key'), KEY);
    setVal(q('set-instructions'), 'PINEAPPLE rule: always be brief.');
    await saveSettings();
    await openSettings();
    assert(/-123|k-123|123/.test(txt(q('key-status'))), 'key status does not show last 4: ' + txt(q('key-status')));
    assert(q('set-api-key').value !== KEY, 'saved key is put back in the field in clear');
    assert(!document.body.innerText.includes(KEY), 'full key visible on the page');
    assert(q('set-base-url').value === BASE, 'base url not kept');
    await saveSettings();
    assert(!q('settings-dialog'), 'settings dialog did not close');
  };
  T.A03_model_dialog = async () => {
    click(q('model-button')); await waitFor(() => q('model-dialog'), 'model dialog');
    await waitFor(() => qv('model-option').length === 3, '3 models listed (got ' + qv('model-option').length + ')');
    assert(/128/.test(txt(qv('model-option')[0])), 'context length not shown: ' + txt(qv('model-option')[0]));
    setVal(q('model-search'), 'gamma'); await sleep(150);
    assert(qv('model-option').length === 1, 'search did not filter to 1: ' + qv('model-option').length);
    setVal(q('model-search'), ''); await sleep(150);
    setVal(q('model-custom'), 'my/custom-model'); click(q('model-custom-use')); await sleep(150);
    assert(txt(q('model-button')).includes('my/custom-model'), 'custom model not shown on button: ' + txt(q('model-button')));
    assert(!q('model-dialog'), 'model dialog stayed open after choosing');
    await send('ping custom');
    assert((await lastLog()).model === 'my/custom-model', 'custom model id not sent');
    click(q('model-button')); await waitFor(() => qv('model-option').length === 3, 'models again');
    click(qv('model-option').find(o => o.dataset.modelId === 'mock/alpha')); await sleep(150);
    assert(txt(q('model-button')).includes('mock/alpha') || txt(q('model-button')).includes('Mock Alpha'), 'picked model not shown');
  };
  T.A04_request_shape = async () => {
    setVal(q('effort-select'), 'default'); await sleep(50);
    await send('ping one');
    const l = await lastLog();
    assert(l.auth_ok, 'Authorization header wrong'); assert(l.stream === true, 'stream not true');
    assert(l.stream_options && l.stream_options.include_usage === true, 'stream_options.include_usage not sent');
    assert(l.title == null, 'X-Title must only go to OpenRouter (other providers reject it in CORS): ' + l.title);
    assert(l.model === 'mock/alpha', 'model: ' + l.model); assert(l.reasoning == null && l.reasoning_effort == null, 'effort sent while on model default');
    const want = ['ask_user', 'delete_file', 'edit_file', 'fetch_url', 'find_files', 'list_files', 'mark_chapter', 'read_file', 'run_javascript', 'search_files', 'update_plan', 'web_search', 'wrap_up', 'write_file'];   // no shell tools without a project folder
    assert(JSON.stringify(l.tool_names) === JSON.stringify(want), 'tools: ' + l.tool_names);
    assert(l.roles[0] === 'system', 'no system message');
    assert(l.system.includes('PINEAPPLE'), 'custom instructions not in system message');
    assert(lastA().includes('ECHO: ping one'), 'echo reply missing: ' + lastA());
  };
  T.A05_effort = async () => {
    setVal(q('effort-select'), 'high'); await send('ping two');
    assert((await lastLog()).reasoning_effort === 'high', 'effort not sent: ' + JSON.stringify(await lastLog()));
    setVal(q('effort-select'), 'default');
  };
  T.A06_title_and_usage = async () => {
    const t = txt(q('session-title'));
    assert(t.startsWith('ping custom'), 'title not from first message: ' + t);
    const u = txt(q('usage'));
    assert(/300/.test(u) && /60/.test(u), 'usage tokens not summed (want 300/60): ' + u);
    assert(/0\.0036|0\.004/.test(u), 'cost not summed (want 0.0036): ' + u);
  };
  T.B01_markdown_and_xss = async () => {
    await send('hello');
    const m = last(assistants());
    const need = { h1: 'h1,h2', bold: 'strong,b', italic: 'em,i', ul: 'ul li', ol: 'ol li', quote: 'blockquote', table: 'table td', hr: 'hr', pre: 'pre' };
    for (const [n, s] of Object.entries(need)) assert(m.querySelector(s), 'markdown element missing: ' + n);
    const a = m.querySelector('a[href="https://example.com"]');
    assert(a && a.target === '_blank' && /noopener/.test(a.rel), 'link attrs wrong');
    assert(m.querySelector('pre').textContent.includes('const answer = 42;'), 'code block text wrong');
    assert(/js/i.test(txt(m)), 'language label missing');
    assert(m.querySelector(sel('code-copy')), 'copy button missing');
    assert(window.__xss === undefined, 'XSS executed: ' + window.__xss);
    assert(!m.querySelector('script') && !m.querySelector('img[onerror]'), 'raw HTML from the model reached the DOM');
    assert(txt(m).includes('<script>'), 'escaped HTML text not shown literally');
    assert(txt(last(users())) === 'hello' || txt(last(users())).includes('hello'), 'user message missing');
  };
  T.B02_code_copy = async () => {
    let copied = null; const orig = navigator.clipboard && navigator.clipboard.writeText;
    try { navigator.clipboard.writeText = async s => { copied = s; }; } catch (e) {}
    click(last(qv('code-copy'))); await sleep(200);
    if (orig) try { navigator.clipboard.writeText = orig; } catch (e) {}
    assert(copied && copied.includes('const answer = 42;'), 'copy did not pass the code to the clipboard: ' + copied);
  };
  T.B03_thinking = async () => {
    await send('think');
    const th = last(qa('thinking'));
    assert(th && th.textContent.includes('Hidden reasoning'), 'thinking block missing');
    assert(lastA().includes('Answer after thinking.'), 'answer missing');
    assert(!txt(last(assistants())).startsWith('Step one') || vis(th), 'reasoning mixed into answer');
  };
  T.C01_ask_mode_deny = async () => {
    await setMode('ask'); await send('write file', { wait: false });
    await waitApproval();
    assert(txt(last(qv('approval-card'))).includes('notes.txt'), 'approval preview lacks path');
    const row = activeRow() || qv('session-row')[0];
    assert(row.dataset.status === 'waiting', 'session status while awaiting approval: ' + row.dataset.status);
    click(pendingBtn('approve-deny')); await waitIdle();
    assert(last(cards('write_file')).dataset.status === 'denied', 'tool card status: ' + last(cards('write_file')).dataset.status);
    assert((await lastLog()).last_tool.includes('The user denied this action.'), 'deny text not returned to model: ' + (await lastLog()).last_tool);
    assert(!(await fileNames()).some(n => n.includes('notes.txt')), 'file written despite deny');
  };
  T.C02_approve_once = async () => {
    await setMode('ask'); await send('write file', { wait: false });
    await waitApproval(); click(pendingBtn('approve-once')); await waitIdle();
    assert(last(cards('write_file')).dataset.status === 'done', 'tool card not done');
    assert(lastA().includes('Created'), 'final reply missing');
    const v = await openFile('notes.txt');
    assert(v.includes('line1') && v.includes('line3'), 'file content wrong: ' + v);
  };
  T.C03_tool_card_expand = async () => {
    const c = last(cards('write_file')); const before = c.textContent.length;
    assert(txt(c).includes('notes.txt'), 'card summary lacks path');
    click(c.querySelector('summary,button,[role=button],.tool-head,header') || c); await sleep(150);
    const c2 = last(cards('write_file'));
    assert(c2.textContent.length > before && txt(c2).includes('line1'), 'card did not expand to show details');
    click(c2.querySelector('summary,button,[role=button],.tool-head,header') || c2); await sleep(150);
    assert(last(cards('write_file')).textContent.length <= before, 'card did not collapse again');
  };
  T.C04_always_allow = async () => {
    await send('write file', { wait: false }); await waitApproval(); click(pendingBtn('approve-always')); await waitIdle();
    const n = qv('approval-card').length;
    await send('write file');
    assert(qv('approval-card').length === n, 'asked again after Always allow');
    await send('edit file', { wait: false }); await waitApproval();
    const card = txt(last(qv('approval-card')));
    assert(card.includes('line2') && card.includes('line two'), 'edit preview lacks old/new text: ' + card);
    click(pendingBtn('approve-once')); await waitIdle();
    assert((await openFile('notes.txt')).includes('line two'), 'edit not applied');
  };
  T.C05_accept_edits = async () => {
    await setMode('accept-edits'); const n = qv('approval-card').length;
    await send('bad edit');
    assert(qv('approval-card').length === n, 'accept-edits still asked for a file edit');
    const r = (await lastLog()).last_tool;
    assert(r && !/^ok|success/i.test(r) && /once|not found|match|error|exactly/i.test(r), 'bad edit result: ' + r);
    assert(last(cards('edit_file')).dataset.status === 'error', 'card status for failed edit: ' + last(cards('edit_file')).dataset.status);
    assert((await openFile('notes.txt')).includes('line two'), 'file changed by failed edit');
  };
  T.C06_read_list_search = async () => {
    await send('read file'); assert(lastA().includes('line1') && lastA().includes('line two'), 'read_file: ' + lastA());
    await send('read missing'); assert(/not found|missing|no such|does not exist|error/i.test(lastA()), 'read missing: ' + lastA());
    await send('list files'); assert(lastA().includes('notes.txt'), 'list_files: ' + lastA());
    await send('search'); assert(/notes\.txt:1/.test(lastA()) && /notes\.txt:3/.test(lastA()), 'search_files (case-insensitive path:line): ' + lastA());
  };
  T.C07_changes_diff = async () => {
    await openTab('tab-changes');
    const row = qv('change-row').find(r => txt(r).includes('notes.txt')); assert(row, 'no change row for notes.txt');
    assert(/\+\s*3/.test(txt(row)), 'change counts missing (+3): ' + txt(row));
    click(row); await sleep(100);
    assert(qv('diff-add').some(d => d.textContent.includes('line two')), 'added line not shown');
  };
  T.C08_run_js = async () => {
    await setMode('accept-edits'); await send('run js', { wait: false });
    await waitApproval(); click(pendingBtn('approve-once')); await waitIdle(12000);
    let r = (await lastLog()).last_tool;
    assert(r.includes('hi from sandbox') && r.includes('42'), 'run_javascript result: ' + r);
    await setMode('bypass'); const n = qv('approval-card').length;
    await send('run bad js'); r = (await lastLog()).last_tool;
    assert(qv('approval-card').length === n, 'bypass still asked');
    assert(r.includes('boom'), 'thrown error not returned: ' + r);
  };
  T.C09_multi_and_badjson = async () => {
    await setMode('bypass'); const n = cards('write_file').length;
    await send('multi');
    assert(cards('write_file').length === n + 2, 'two tool cards expected');
    const names = await fileNames();
    assert(names.some(x => x.includes('a.txt')) && names.some(x => x.includes('src/b.txt') || x.includes('b.txt')), 'files missing: ' + names);
    const l = await lastLog(); assert(l.roles.filter(r => r === 'tool').length >= 2, 'tool messages missing');
    await send('badjson');
    assert(/json|argument|parse|invalid/i.test((await lastLog()).last_tool), 'malformed args result: ' + (await lastLog()).last_tool);
    assert(!(await fileNames()).some(x => x.includes('x.txt')), 'file written from malformed args');
  };
  T.C10_delete_and_edit_diff = async () => {
    await send('edit file'); // line2 is gone now -> must error, not crash
    await send('delete file');
    assert(!(await fileNames()).some(x => x.includes('notes.txt')), 'file not deleted');
    await send('write file');
    await openTab('tab-changes');
  };
  T.D01_plan = async () => {
    await send('plan');
    const tl = q('task-list'); assert(tl, 'task list not shown');
    const items = qv('task-item', tl); assert(items.length === 3, 'task items: ' + items.length);
    assert(items.map(i => i.dataset.status).join() === 'completed,in_progress,pending', 'statuses: ' + items.map(i => i.dataset.status));
    assert(/1\s*\/\s*3/.test(txt(q('task-count'))), 'count: ' + txt(q('task-count')));
    await send('plan advance');
    assert(/2\s*\/\s*3/.test(txt(q('task-count'))), 'count after advance: ' + txt(q('task-count')));
    await openTab('tab-tasks');
    assert(qv('task-item', q('pane')).length === 3, 'tasks tab lacks the plan');
  };
  T.D02_ask_user = async () => {
    await send('ask', { wait: false });
    const card = await waitFor(() => last(qv('question-card')), 'question card');
    assert(txt(card).includes('Which colour?'), 'question text missing');
    assert(qv('question-option', card).length === 3, 'options: ' + qv('question-option', card).length);
    assert((activeRow() || qv('session-row')[0]).dataset.status === 'waiting', 'status not waiting during question');
    const live = () => last(qv('question-card').filter(c => q('question-submit', c) && !q('question-submit', c).disabled));
    click(qv('question-option', live())[1]); await sleep(80); click(q('question-submit', live())); await waitIdle();
    assert(lastA().includes('Green'), 'answer not returned: ' + lastA());
    await send('ask', { wait: false });
    let c2 = await waitFor(() => last(qv('question-card').filter(c => q('question-submit', c) && !q('question-submit', c).disabled)), 'second question');
    setVal(q('question-other', live()), 'Purple'); await sleep(80); click(q('question-submit', live())); await waitIdle();
    assert(lastA().includes('Purple'), 'free-text answer not returned: ' + lastA());
    await send('ask multi', { wait: false });
    c2 = await waitFor(() => last(qv('question-card').filter(c => q('question-submit', c) && !q('question-submit', c).disabled)), 'multi question');
    click(qv('question-option', live())[0]); await sleep(80); click(qv('question-option', live())[2]); await sleep(80); click(q('question-submit', live())); await waitIdle();
    assert(lastA().includes('Red') && lastA().includes('Blue'), 'multi-select answer: ' + lastA());
  };
  T.D03_wrap_up = async () => {
    await send('wrap');
    const box = last(qv('summary-box')); assert(box, 'summary box missing');
    assert(txt(box).includes('Two files were changed') && txt(box).includes('Deploy it now?'), 'recap/ask missing: ' + txt(box));
    const acts = qv('summary-action', box); assert(acts.length === 2, 'actions: ' + acts.length);
    click(acts[0]); await sleep(150); await waitIdle();
    assert(txt(last(users())).includes('Yes, deploy'), 'button label not sent as user message');
    assert(lastA().includes('ECHO: Yes, deploy'), 'reply to action missing');
    assert(qv('summary-action').length === 0, 'buttons still shown after answering');
    await send('recap only');
    const b2 = last(qv('summary-box'));
    assert(txt(b2).includes('Only a recap') && qv('summary-action', b2).length === 0, 'recap-only box wrong');
  };
  T.D04_chapter = async () => {
    await send('chapter');
    assert(qv('chapter').some(c => txt(c).includes('Implementation phase')), 'chapter divider missing');
  };
  T.D05_preview = async () => {
    await send('html'); await openTab('tab-preview');
    const s = q('preview-select'); assert([...s.options].some(o => o.value.includes('page.html') || o.text.includes('page.html')), 'page.html not offered');
    setVal(s, [...s.options].find(o => (o.value + o.text).includes('page.html')).value); await sleep(150);
    click(q('preview-refresh')); await sleep(150);
    const f = q('preview-frame');
    assert(f.getAttribute('sandbox') === 'allow-scripts', 'preview sandbox attr: ' + f.getAttribute('sandbox'));
    assert((f.srcdoc || '').includes('Preview OK'), 'preview content not loaded');
  };
  T.D06_file_link_and_download = async () => {
    await openTab('tab-tasks');
    const link = last([...q('transcript').querySelectorAll('code,a,button,span')].filter(e => vis(e) && e.textContent.trim() === 'page.html' && (e.closest('a,button,[role=button],[data-path],[data-file]') || getComputedStyle(e).cursor === 'pointer')));
    assert(link, 'file path in reply is not clickable');
    click(link); await sleep(200);
    assert(vis(q('file-view')) && txt(q('file-view')).includes('Preview OK'), 'clicking a path did not open the file');
    assert(q('file-download'), 'download button missing');
    let got = null; const o = URL.createObjectURL; URL.createObjectURL = b => { got = b; return o.call(URL, b); };
    click(q('file-download')); await sleep(200); URL.createObjectURL = o;
    assert(got && (await got.text()).includes('Preview OK'), 'download did not produce the file');
  };
  T.E01_error_retry = async () => {
    await send('error please');
    const e = last(qv('error-card')); assert(e && /500|exploded/.test(txt(e)), 'error card missing: ' + txt(e));
    assert(idle(), 'not idle after error');
    click(q('retry', e) || last(qv('retry'))); await sleep(150); await waitIdle();
    assert(lastA().includes('ECHO: error please'), 'retry did not succeed: ' + lastA());
  };
  T.E02_stop = async () => {
    await send('slow', { wait: false });
    await waitFor(() => running() && /word3/.test(lastA()), 'stream to start');
    assert((activeRow() || qv('session-row')[0]).dataset.status === 'working', 'status not working while streaming');
    click(sendBtn()); await waitFor(idle, 'idle after stop', 2500);
    const t = lastA(); await sleep(500);
    assert(/word3/.test(t) && !/word149/.test(lastA()), 'stream not cut');
    assert(lastA().length <= t.length + 40, 'text kept arriving after stop');
    await send('slow', { wait: false }); await waitFor(() => running() && /word2/.test(lastA()), 'second stream');
    key(q('composer'), 'Escape'); key(document, 'Escape');
    await waitFor(idle, 'idle after Escape', 2500);
  };
  T.E03_queue = async () => {
    await send('slow', { wait: false }); await waitFor(running, 'running');
    const c = q('composer'); setVal(c, 'ping queued'); key(c, 'Enter'); await sleep(200);
    if (!q('queue-chip')) { click(sendBtn()); await sleep(150); }
    assert(qv('queue-chip').length === 1 && txt(q('queue-chip')).includes('ping queued'), 'queued chip missing');
    assert(running(), 'turn was interrupted by queueing');
    await waitFor(() => lastA().includes('ECHO: ping queued'), 'queued message to be sent after the turn', 30000);
    await waitIdle();
    assert(qv('queue-chip').length === 0, 'chip not cleared');
  };
  T.E04_enter_keys = async () => {
    const c = q('composer'); const n = users().length;
    setVal(c, 'ping shift'); key(c, 'Enter', { shiftKey: true }); await sleep(200);
    assert(users().length === n, 'Shift+Enter sent the message');
    key(c, 'Enter'); await sleep(200); await waitIdle();
    assert(users().length === n + 1 && lastA().includes('ECHO: ping shift'), 'Enter did not send');
    assert(c.value === '', 'composer not cleared');
    setVal(c, '   '); key(c, 'Enter'); await sleep(200);
    assert(users().length === n + 1, 'empty message sent');
    setVal(c, '');
  };
  T.E05_plan_mode = async () => {
    await setMode('plan'); await send('write file');
    assert((await lastLog()).last_tool.includes('Plan mode is on'), 'plan refusal text: ' + (await lastLog()).last_tool);
    assert((await lastLog()).system.toLowerCase().includes('plan'), 'mode not in system message');
    const b = last(qv('approve-plan')); assert(b, 'Approve plan button missing');
    click(b); await sleep(200); await waitIdle();
    assert(q('mode-select').value === 'accept-edits', 'mode after approve: ' + q('mode-select').value);
    assert(users().some(u => txt(u).includes('Plan approved. Go ahead.')), 'approval message not sent');
    assert((await fileNames()).some(x => x.includes('approved.txt')), 'approved work not carried out');
  };
  T.E06_loop_limit = async () => {
    await fetch(BASE + '/_reset'); await setMode('bypass');
    const lim = window.__rkv.limits, was = lim.steps;
    assert(was >= 100, 'default step budget is small: ' + was);
    lim.steps = 25;
    try { await send('loop', { wait: false }); await waitIdle(30000); } finally { lim.steps = was; }
    const n = (await log()).length;
    assert(n === 25, 'model calls in one turn: ' + n + ' (want 25)');
    assert(/Paused after 25 model calls/.test(transcriptText()), 'no pause note');
  };
  T.E07_image = async () => {
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([png], 'dot.png', { type: 'image/png' }));
    const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
    q('composer').dispatchEvent(ev);
    await waitFor(() => q('attachment'), 'attachment thumbnail', 3000);
    assert(q('attach'), 'attach button missing');
    await send('image test');
    assert(lastA().includes('IMAGES: 1'), 'image part not sent: ' + lastA());
    assert(qv('attachment').filter(a => a.closest(sel('composer')) || !a.closest(sel('transcript'))).length === 0, 'attachment not cleared after send');
  };
  T.F01_slash = async () => {
    const c = q('composer');
    setVal(c, '/'); await sleep(150);
    assert(q('slash-popup') && qv('slash-item').length >= 8, 'slash popup items: ' + qv('slash-item').length);
    setVal(c, '/he'); await sleep(150);
    assert(qv('slash-item').length === 1, 'filter /he: ' + qv('slash-item').length);
    key(c, 'Enter'); await sleep(300);
    assert(/\/compact/.test(transcriptText()) && /\/export/.test(transcriptText()), 'help not listed');
    assert(!q('slash-popup'), 'popup stayed open');
    const th = () => document.documentElement.dataset.theme || document.body.dataset.theme || document.documentElement.className + document.body.className;
    const t0 = th(); setVal(c, '/theme'); key(c, 'Enter'); await sleep(200);
    assert(th() !== t0, 'theme did not toggle'); setVal(c, '/theme'); key(c, 'Enter'); await sleep(200);
    setVal(c, '/mode plan'); key(c, 'Enter'); await sleep(200);
    assert(q('mode-select').value === 'plan', '/mode did not set mode'); await setMode('bypass');
    setVal(c, '/model'); key(c, 'Enter'); await sleep(250);
    assert(q('model-dialog'), '/model did not open dialog'); key(document, 'Escape'); await sleep(100);
    if (q('model-dialog')) { const x = q('model-dialog').querySelector('button'); x && x.click(); await sleep(100); }
    setVal(c, '/settings'); key(c, 'Enter'); await sleep(250);
    assert(q('settings-dialog'), '/settings did not open'); click(q('settings-close')); await sleep(100);
    setVal(c, '/mo'); await sleep(150); click(qv('slash-item')[0]); await sleep(250);
    assert(q('model-dialog') || /^\/mo/.test(c.value), 'clicking a slash item did nothing');
    if (q('model-dialog')) { key(document, 'Escape'); await sleep(100); if (q('model-dialog')) { const x = q('model-dialog').querySelector('button'); x && x.click(); } }
    setVal(c, '');
  };
  T.F02_export = async () => {
    let got = null, name = null; const o = URL.createObjectURL; URL.createObjectURL = b => { got = b; return o.call(URL, b); };
    const oc = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { name = this.download || name; };
    const c = q('composer'); setVal(c, '/export'); key(c, 'Enter'); await sleep(400);
    URL.createObjectURL = o; HTMLAnchorElement.prototype.click = oc;
    assert(got, 'no file produced');
    const s = await got.text();
    assert(s.includes('ping custom') && s.includes('ECHO: ping custom'), 'export lacks transcript');
    assert(/\.md$/.test(name || ''), 'export filename: ' + name);
    assert(!s.includes(KEY), 'export contains the API key');
  };
  T.F03_compact = async () => {
    const c = q('composer'); setVal(c, '/compact'); key(c, 'Enter'); await sleep(300); await waitIdle(12000);
    assert(q('compact-divider'), 'compacted divider missing');
    const sumReq = await lastLog(); assert(sumReq.n_tools === 0, 'summary request sent tools');
    assert(transcriptText().includes('ECHO: ping custom'), 'old messages no longer visible');
    await send('ping after compact');
    const l = await lastLog();
    assert(l.roles.length <= 7, 'history not shortened: ' + l.roles.length + ' messages ' + l.roles);
    assert(l.roles[1] === 'user', 'summary should be a user message');
    assert(lastA().includes('ECHO: ping after compact'), 'reply after compact missing');
  };
  T.F04_clear = async () => {
    const c = q('composer'); setVal(c, '/clear'); key(c, 'Enter'); await sleep(300);
    assert(assistants().length === 0 && users().length === 0, 'transcript not emptied');
    assert(!q('task-list'), 'plan not cleared');
    assert((await fileNames()).some(x => x.includes('page.html')), '/clear removed files');
  };
  /* ---------- real project folder, shell, web (needs window.__TEST_PROJECT: an empty folder on this computer) ---------- */
  const PROJECT = window.__TEST_PROJECT || '';
  const local = (op, body) => fetch('/api/local', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Claudia': '1' }, body: JSON.stringify({ op, root: PROJECT, ...body }) }).then(r => r.json());
  T.P01_open_project = async () => {
    assert(PROJECT, 'window.__TEST_PROJECT is not set');
    click(q('new-session')); await sleep(200);
    click(q('connect-folder')); await waitFor(() => q('project-dialog'), 'project dialog');
    await waitFor(() => q('project-path').value, 'folder listing');
    setVal(q('project-path'), '/'); click(q('project-open')); await waitFor(() => q('project-error'), 'refusal of the whole disk');
    assert(/whole disk|home folder/.test(txt(q('project-error'))), 'disk root not refused: ' + txt(q('project-error')));
    setVal(q('project-path'), PROJECT + '/does-not-exist'); click(q('project-go')); await sleep(250);
    assert(/does not exist/.test(txt(q('project-error'))), 'missing folder not reported: ' + txt(q('project-error')));
    setVal(q('project-path'), PROJECT); click(q('project-go')); await sleep(250);
    setVal(q('project-new-name'), 'sub'); click(q('project-new')); await sleep(300);
    assert(q('project-path').value.endsWith('/sub'), 'new folder not entered: ' + q('project-path').value);
    click(q('project-up')); await sleep(250);
    assert(qv('project-dir').some(d => txt(d) === 'sub'), 'created folder not listed');
    click(q('project-open')); await waitFor(() => !q('project-dialog'), 'dialog to close');
    assert(txt(q('connect-folder')).includes(PROJECT.split('/').pop()), 'folder name not on the button: ' + txt(q('connect-folder')));
    await setMode('bypass'); await send('ping project');
    const l = await lastLog();
    for (const t of ['run_command', 'process_output', 'stop_process', 'show_preview']) assert(l.tool_names.includes(t), 'tool missing with a project open: ' + t);
    assert(l.system.includes(PROJECT), 'system prompt does not name the project folder');
  };
  T.P02_project_files = async () => {
    await send('write file');
    assert((await local('read', { path: 'notes.txt' })).content === 'line1\nline2\nline3\n', 'file not written to disk');
    await send('edit file');
    assert((await local('read', { path: 'notes.txt' })).content.includes('line two'), 'edit not on disk');
    assert((await fileNames()).some(x => x.includes('notes.txt')), 'Files tab does not list the disk file');
    await openTab('tab-changes'); assert(qv('change-row').some(r => txt(r).includes('notes.txt')), 'change not tracked');
    await send('read part'); assert(lastA().includes('line two') && !lastA().includes('line1'), 'offset/limit read: ' + lastA());
    await send('replace all'); assert(/3 replacements/.test(lastA()), 'replace_all: ' + lastA());
    assert((await local('read', { path: 'notes.txt' })).content === 'row1\nrow two\nrow3\n', 'replace_all result on disk');
    await send('find files'); assert(lastA().includes('notes.txt'), 'find_files: ' + lastA());
    await send('search'); assert(/No matches/.test(lastA()), 'grep after replace: ' + lastA());
    const esc = await local('read', { path: '../../etc/hosts' }); assert(esc.error && /outside/.test(esc.error), 'path escape not refused: ' + JSON.stringify(esc).slice(0, 120));
    const sys = await lastLog(); assert(!/Project instructions from/.test(sys.system), 'instructions present before the file exists');
    await local('write', { path: 'CLAUDE.md', content: 'Always mention KIWI-RULE.' });
    await send('ping notes'); assert((await lastLog()).system.includes('KIWI-RULE'), 'CLAUDE.md not passed to the model');
  };
  T.P03_shell = async () => {
    await setMode('bypass'); await send('shell hello');
    assert(lastA().includes('shell-says-42') && lastA().includes('exit code 0'), 'command output: ' + lastA());
    assert(last(cards('run_command')).dataset.status === 'done', 'command card status');
    await send('shell make'); assert((await local('read', { path: 'made.txt' })).content === 'made by shell', 'command did not run in the project folder');
    await send('shell fail');
    assert(lastA().includes('before-fail') && lastA().includes('exit code 3'), 'failing command: ' + lastA());
    assert(last(cards('run_command')).dataset.status === 'error', 'failed command not marked as error');
    await setMode('accept-edits'); await send('shell hello', { wait: false });
    await waitApproval(); assert(txt(last(qv('approval-card'))).includes('echo shell-says'), 'approval does not show the command');
    click(pendingBtn('approve-deny')); await waitIdle();
    assert(/denied/i.test(lastA()), 'denied command still ran: ' + lastA());
    await send('shell hello', { wait: false }); await waitApproval(); click(pendingBtn('approve-once')); await waitIdle();
    assert(lastA().includes('shell-says-42'), 'approved command did not run');
    await setMode('plan'); await send('shell hello'); assert(/Plan mode/.test(lastA()), 'plan mode ran a command: ' + lastA());
    await setMode('bypass');
  };
  T.P04_background = async () => {
    await send('bg start');
    assert(lastA().includes('bg-ready') && /background process p\w+/.test(lastA()), 'background start: ' + lastA());
    await openTab('tab-tasks'); await waitFor(() => qv('proc-row').some(r => r.dataset.running === 'true'), 'process row');
    await send('bg read'); assert(lastA().includes('bg-ready') && /still running/.test(lastA()), 'process_output: ' + lastA());
    click(q('proc-stop')); await waitFor(() => !qv('proc-row').some(r => r.dataset.running === 'true'), 'process to stop', 6000);
    await send('bg start'); await send('bg stop'); assert(/Stopped p\w+/.test(lastA()), 'stop_process: ' + lastA());
    const { procs } = await local('procs', {}); assert(procs.length >= 2 && procs.every(p => !p.running), 'a process is still running');
  };
  T.P05_web_and_preview = async () => {
    await send('fetch page');
    const page = (await lastLog()).last_tool;   // what the model was given
    assert(page.includes('# Mock Page Heading') && page.includes('Title: Mock Page Title'), 'page text: ' + page);
    assert(/\[Docs link\]\(http:\/\/localhost:\d+\/docs\)/.test(page) && /!\[Logo\]\(http:\/\/localhost:\d+\/logo\.png\)/.test(page), 'links or images not kept: ' + page);
    assert(!page.includes('SCRIPT-SECRET') && !page.includes('color:red') && page.includes('Hello & welcome'), 'scripts or styles not removed, or entities not decoded: ' + page);
    await setMode('ask'); await send('fetch page', { wait: false }); await waitApproval();
    assert(txt(last(qv('approval-card'))).includes('/_page'), 'fetch approval lacks the address');
    click(pendingBtn('approve-deny')); await waitIdle(); await setMode('bypass');
    await send('preview url'); await waitFor(() => q('preview-live'), 'live preview frame');
    assert(q('preview-live').getAttribute('src').endsWith('/_page'), 'preview address: ' + q('preview-live').getAttribute('src'));
    click(q('preview-files')); await sleep(200); assert(q('preview-url'), 'address field missing');
    setVal(q('preview-url'), 'https://example.com'); click(q('preview-url-go')); await sleep(150);
    assert(!q('preview-live'), 'a non-local address was opened in the pane');
    setVal(q('preview-url'), location.origin); click(q('preview-url-go')); await sleep(150);
    assert(!q('preview-live'), 'the app itself was opened in the pane');
  };
  T.P06_guard_and_compact = async () => {
    const noHeader = await fetch('/api/local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'list', root: PROJECT }) });
    assert(noHeader.status === 403, 'request without the app header was served: ' + noHeader.status);
    const form = await fetch('/api/local', { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Claudia': '1' }, body: '{}' });
    assert(form.status === 403, 'non-JSON request was served: ' + form.status);
    const lim = window.__rkv.limits; lim.compactAt = 1;
    try { await send('ping auto'); } finally { lim.compactAt = 0; }
    assert(q('compact-divider'), 'no automatic compaction');
    assert(lastA().includes('ECHO: ping auto'), 'no reply after automatic compaction: ' + lastA());
    const l = await lastLog(); assert(l.roles.join() === 'system,user,assistant,user', 'history after compaction: ' + l.roles);
  };
  T.P07_close_project = async () => {
    click(q('connect-folder')); await waitFor(() => q('project-clear'), 'project dialog');
    click(q('project-clear')); await sleep(250);
    assert(/Private workspace/.test(txt(q('connect-folder'))), 'still on the project folder');
    await send('ping private'); assert(!(await lastLog()).tool_names.includes('run_command'), 'shell offered without a project');
    await send('list files'); assert(/no files/.test(lastA()), 'private workspace shows disk files: ' + lastA());
    await send('html'); assert((await fileNames()).some(x => x.includes('page.html')), 'private workspace does not take files after closing a project');
    assert((await local('read', { path: 'page.html' })).content == null, 'a private file was written to the closed project folder');
  };
  T.G01_sessions = async () => {
    window.prompt = () => 'Renamed session'; window.confirm = () => true;
    await send('ping first session');
    const firstTitle = txt(q('session-title')); assert(firstTitle && firstTitle !== 'New session', 'first session has no title');
    const n = qv('session-row').length;
    click(q('new-session')); await sleep(200);
    assert(qv('session-row').length === n + 1, 'row not added');
    assert(txt(q('session-title')).includes('New session'), 'new session title: ' + txt(q('session-title')));
    assert(assistants().length === 0, 'new session shows old transcript');
    assert(!(await fileNames()).some(x => x.includes('page.html')), 'workspace leaked into new session');
    await send('second session hello there');
    const rows = () => qv('session-row');
    const find = s => rows().find(r => txt(r).includes(s));
    assert(find('second session hello'), 'row title not updated');
    click(find(firstTitle)); await sleep(250);
    assert(transcriptText().includes('ECHO: ping first session'), 'switching back did not restore transcript');
    assert((await fileNames()).some(x => x.includes('page.html')), 'first session files lost');
    setVal(q('session-search'), 'second'); await sleep(200);
    assert(rows().length === 1 && find('second session'), 'search filter: ' + rows().length);
    setVal(q('session-search'), ''); await sleep(200);
    const menu = async (rowText, item) => {
      const r = find(rowText); r.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); r.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
      const m = r.querySelector(sel('session-menu')) || q('session-menu'); m.click(); await sleep(150);
      click(q(item)); await sleep(250);
    };
    await menu('second session', 'menu-rename');
    const ae = document.activeElement;
    if (ae && ae.tagName === 'INPUT' && ae !== q('session-search')) { setVal(ae, 'Renamed session'); key(ae, 'Enter'); ae.blur(); await sleep(200); }
    assert(find('Renamed session'), 'rename failed');
    await menu('Renamed session', 'menu-pin');
    const order = rows().map(txt);
    assert(order[0].includes('Renamed session'), 'pinned row not first: ' + order);
    assert(/pinned/i.test(txt(q('sidebar'))), 'no Pinned section label');
    await menu('Renamed session', 'menu-pin');
    await menu('Renamed session', 'menu-archive');
    assert(!find('Renamed session'), 'archived row still visible');
    assert(/1/.test(txt(q('archived-toggle'))), 'archived count missing: ' + txt(q('archived-toggle')));
    click(q('archived-toggle')); await sleep(200);
    assert(find('Renamed session'), 'archived row not shown after expanding');
    await menu('Renamed session', 'menu-delete');
    if (find('Renamed session')) { const b = last([...document.querySelectorAll('button')].filter(x => vis(x) && /^(delete|confirm|yes)/i.test(txt(x)))); b && b.click(); await sleep(250); }
    assert(!find('Renamed session'), 'delete failed');
  };
  T.G02_toggles_shortcuts = async () => {
    const sb = q('sidebar'); click(q('toggle-sidebar')); await sleep(250);
    assert(!vis(qa('sidebar')[0]) || qa('sidebar')[0].getBoundingClientRect().width < 20, 'sidebar not hidden');
    key(document, 'b', { ctrlKey: true, code: 'KeyB' }); await sleep(250);
    assert(vis(q('sidebar')) && q('sidebar').getBoundingClientRect().width > 100, 'Ctrl+B did not show sidebar');
    const pv = vis(q('pane')); click(q('toggle-pane')); await sleep(250);
    assert(vis(qa('pane')[0]) !== pv || qa('pane')[0].getBoundingClientRect().width < 20, 'pane toggle did nothing');
    click(q('toggle-pane')); await sleep(200);
    const n = qv('session-row').length + (vis(q('archived-toggle')) ? 0 : 0);
    key(document, 'O', { ctrlKey: true, shiftKey: true, code: 'KeyO' }); await sleep(250);
    assert(qv('session-row').length === n + 1, 'Ctrl+Shift+O did not start a session');
  };
  T.G03_jump_latest = async () => {
    await send('hello'); await send('hello'); await send('hello');
    const t = q('transcript'); const sc = [t, t.parentElement, ...t.querySelectorAll('*')].find(e => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)) || t;
    sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll', { bubbles: true })); await sleep(300);
    assert(q('jump-latest'), 'Jump to latest not shown after scrolling up');
    click(q('jump-latest')); await sleep(500);
    assert(sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 80, 'did not jump to bottom');
  };
  T.G04_settings_misc = async () => {
    await openSettings();
    for (const id of ['set-default-model', 'set-default-mode', 'set-theme', 'set-notify', 'delete-all', 'key-remove', 'connect-folder']) assert(qa(id).length, 'missing ' + id);
    setVal(q('set-default-mode'), 'plan'); setVal(q('set-theme'), 'dark'); await saveSettings();
    const th = document.documentElement.dataset.theme;
    assert(th === 'dark', 'theme setting not applied: ' + th);
    assert(getComputedStyle(document.body).backgroundColor === 'rgb(24, 24, 24)', 'dark page colour: ' + getComputedStyle(document.body).backgroundColor);
    click(q('new-session')); await sleep(200);
    assert(q('mode-select').value === 'plan', 'default mode not used for new session: ' + q('mode-select').value);
    await openSettings(); setVal(q('set-default-mode'), 'ask'); setVal(q('set-theme'), 'light'); await saveSettings();
    assert(getComputedStyle(document.body).backgroundColor === 'rgb(250, 249, 245)', 'light page colour: ' + getComputedStyle(document.body).backgroundColor);
    setVal(q('composer'), 'x'); await sleep(50);
    assert(getComputedStyle(q('send')).backgroundColor === 'rgb(217, 119, 87)', 'send button is not the accent colour once there is text: ' + getComputedStyle(q('send')).backgroundColor);
    setVal(q('composer'), ''); await sleep(50);
    assert(getComputedStyle(q('send')).backgroundColor !== 'rgb(217, 119, 87)', 'send button should be plain while the box is empty');
    await openSettings(); assert([...q('set-theme').options].some(o => o.value === 'system'), 'colour mode has no match-system option'); key(document, 'Escape'); await sleep(100);
  };

  T.H01_request_shapes = async () => {
    const f = window.__rkv.requestFor; const msgs = [{ role: 'user', content: 'x' }];
    const or = f({ baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'k1' }, 'deepseek/x', 'high', msgs, [{ type: 'function' }]);
    assert(or.url === 'https://openrouter.ai/api/v1/chat/completions', 'openrouter url: ' + or.url);
    assert(or.headers.Authorization === 'Bearer k1' && or.headers['X-Title'] === 'Claudia Code', 'openrouter headers');
    assert(or.body.usage && or.body.usage.include === true && or.body.reasoning.effort === 'high' && !('reasoning_effort' in or.body), 'openrouter body');
    const ab = f({ baseUrl: 'https://api.abliteration.ai/v1/', apiKey: 'k2' }, 'abliterated-model-large-flash', 'low', msgs, null);
    assert(ab.url === 'https://api.abliteration.ai/v1/chat/completions', 'abliteration url: ' + ab.url);
    assert(Object.keys(ab.headers).sort().join() === 'Authorization,Content-Type', 'abliteration must get only CORS-allowed headers: ' + Object.keys(ab.headers));
    assert(ab.body.reasoning_effort === 'low' && !ab.body.reasoning && !ab.body.usage && !ab.body.tools && ab.body.stream_options.include_usage, 'abliteration body');
    const d = f({ baseUrl: 'http://localhost:11434/v1', apiKey: '' }, 'm', 'default', msgs, null);
    assert(!d.headers.Authorization && !('reasoning_effort' in d.body), 'local provider without key');
    const provs = window.__rkv.state.settings.providers;
    assert(provs.find(p => p.id === 'abliteration').baseUrl === 'https://api.abliteration.ai/v1', 'abliteration preset missing');
  };
  T.H02_second_provider = async () => {
    click(q('new-session')); await sleep(200);
    await openSettings();
    const rows = qv('provider-row'); assert(rows.length >= 2, 'provider rows: ' + rows.length);
    const ab = rows.find(r => r.dataset.providerId === 'abliteration'); assert(ab, 'abliteration row missing');
    setVal(q('set-base-url', ab), API + '/v2'); setVal(q('set-api-key', ab), 'test-key-456');
    await saveSettings();
    click(q('model-button')); await waitFor(() => q('model-dialog'), 'model dialog');
    await waitFor(() => qv('model-option').length === 5, '5 models from two providers (got ' + qv('model-option').length + ')');
    setVal(q('model-search'), 'second'); await sleep(150);
    assert(qv('model-option').length === 2, 'search across providers: ' + qv('model-option').length);
    const opt = qv('model-option').find(o => o.dataset.modelId === 'second/model-x');
    assert(opt.dataset.providerId === 'abliteration' && /Abliteration/i.test(txt(opt)), 'provider not shown on option');
    click(opt); await sleep(150);
    assert(/second\/model-x/.test(txt(q('model-button'))) && /Abliteration/i.test(txt(q('model-button'))), 'button: ' + txt(q('model-button')));
    setVal(q('effort-select'), 'low'); await setMode('bypass');
    await send('think');
    let l = await lastLog();
    assert(l.prefix === '/v2' && l.auth_ok && l.model === 'second/model-x', 'not routed to provider 2: ' + JSON.stringify([l.prefix, l.auth_ok, l.model]));
    assert(l.reasoning_effort === 'low', 'effort for provider 2');
    assert(last(qa('thinking')).textContent.includes('Hidden reasoning'), 'reasoning_content stream field not shown');
    const u = txt(q('usage'));
    // 50 fresh in @ $1/M + 50 cached @ $0.10/M + 20 out @ $2/M = $0.000095 -> shown as $0.0001
    assert(/100 in/.test(u) && /20 out/.test(u) && /\$0\.0001/.test(u) && !/≥/.test(u), 'cost not priced from the model list: ' + u);
    await send('write file');
    assert((await lastLog()).prefix === '/v2', 'tool loop left provider 2');
    assert((await fileNames()).some(n => n.includes('notes.txt')), 'tool did not run on provider 2');
    // another session still talks to provider 1
    const other = qv('session-row').find(r => !/active/.test(r.className)); click(other); await sleep(250);
    await send('ping provider one');
    l = await lastLog(); assert(l.prefix === '/v1' && l.auth_ok, 'other session did not stay on provider 1');
    setVal(q('effort-select'), 'default');
  };
  T.H03_custom_provider_and_key_remove = async () => {
    await openSettings();
    const n = qv('provider-row').length; click(q('add-provider')); await sleep(100);
    assert(qv('provider-row').length === n + 1, 'provider not added');
    const row = last(qv('provider-row'));
    setVal(q('provider-name', row), 'Local box'); setVal(q('set-base-url', row), 'http://localhost:8765/v1');
    await saveSettings(); await openSettings();
    assert(qv('provider-row').some(r => q('provider-name', r).value === 'Local box'), 'custom provider not kept');
    const mine = qv('provider-row').find(r => q('provider-name', r).value === 'Local box');
    click(q('provider-delete', mine)); await sleep(100); await saveSettings(); await openSettings();
    assert(!qv('provider-row').some(r => q('provider-name', r).value === 'Local box'), 'custom provider not removed');
    const ab = qv('provider-row').find(r => r.dataset.providerId === 'abliteration');
    assert(/-456|456/.test(txt(q('key-status', ab))), 'second key status: ' + txt(q('key-status', ab)));
    click(q('key-remove', ab)); await sleep(100);
    assert(/no key/i.test(txt(q('key-status', qv('provider-row').find(r => r.dataset.providerId === 'abliteration')))), 'key not removed');
    await saveSettings();
    assert(!JSON.stringify(window.__rkv.state.settings.providers).includes('test-key-456'), 'removed key still stored');
  };

  const pickAlpha = async () => {
    click(q('model-button')); await waitFor(() => qv('model-option').length >= 3, 'model list');
    click(qv('model-option').find(o => o.dataset.modelId === 'mock/alpha')); await sleep(150);
  };
  T.H04_stop_during_approval = async () => {
    click(q('new-session')); await sleep(200);
    // this session defaults to the second provider, whose key was removed: a local URL may run keyless, so the mock answers 401
    await send('hello');
    assert(/401|invalid api key/i.test(txt(last(qv('error-card')))), 'provider rejection not shown: ' + txt(last(qv('error-card'))));
    await pickAlpha(); await setMode('ask');
    await send('write file', { wait: false }); await waitApproval();
    key(document, 'Escape'); await waitFor(idle, 'idle after stopping at an approval', 2500);
    assert(last(cards('write_file')).dataset.status === 'denied', 'card after stop: ' + last(cards('write_file')).dataset.status);
    assert(!pendingBtn('approve-once'), 'approval buttons still live after stop');
    assert((activeRow() || qv('session-row')[0]).dataset.status === 'idle', 'status after stop');
    await setMode('bypass'); await send('ping after stop');   // history must still be valid for the API
    assert(lastA().includes('ECHO: ping after stop'), 'could not continue after stopping: ' + lastA());
    const l = await lastLog(); const i = l.roles.lastIndexOf('assistant', l.roles.length - 2);
    assert(l.roles.filter(r => r === 'tool').length >= 1, 'stopped tool call has no result message: ' + l.roles);
  };
  T.H04b_reply_limit = async () => {
    click(q('new-session')); await sleep(200); await setMode('bypass');
    const sentFor = async prompt => JSON.stringify((await log()).filter(l => l.last_user === prompt).map(l => l.max_tokens));
    const pick = async id => { click(q('model-button')); await waitFor(() => qv('model-option').some(o => o.dataset.modelId === id), 'model ' + id); click(qv('model-option').find(o => o.dataset.modelId === id)); await sleep(150); };
    await pick('mock/alpha'); await send('ping limit a');
    assert((await lastLog()).max_tokens == null, 'a reply limit was sent for a model whose own limit is unknown: ' + (await lastLog()).max_tokens);
    await pick('other/gamma'); await send('ping limit b');
    assert((await lastLog()).max_tokens === 8000, 'limit not capped at the model\'s own: ' + (await lastLog()).max_tokens);
    await pick('mock/beta-vision'); await send('ping limit c');
    assert((await lastLog()).max_tokens === 32000, 'automatic limit: ' + (await lastLog()).max_tokens);
    await send('pricey question');     // refused on cost at 32,000, accepted at 16,000
    assert(lastA().includes('ECHO: pricey question'), 'no answer after a cost refusal: ' + lastA() + ' / ' + txt(last(qv('error-card'))));
    assert(await sentFor('pricey question') === '[32000,16000]', 'limits tried: ' + await sentFor('pricey question'));
    assert(/limited to 16,000 tokens/.test(transcriptText()), 'no note about the lowered limit');
    await send('pricey again');
    assert(await sentFor('pricey again') === '[16000]', 'lowered limit not remembered: ' + await sentFor('pricey again'));
    await pick('mock/alpha'); await send('pricey with no limit');   // nothing sent first, then halved from 64,000
    assert(lastA().includes('ECHO: pricey with no limit'), 'no answer when the model limit is unknown: ' + lastA());
    assert(await sentFor('pricey with no limit') === '[null,32000,16000]', 'limits tried from none: ' + await sentFor('pricey with no limit'));
    await openSettings(); setVal(q('set-max-reply'), '5000'); await saveSettings();
    await pick('mock/beta-vision'); await send('ping limit d');
    assert((await lastLog()).max_tokens === 5000, 'limit from Settings not used: ' + (await lastLog()).max_tokens);
    await send('broke request');     // refused whatever the limit: must stop, not loop
    assert(await sentFor('broke request') === '[5000,2500,1250]', 'limits tried before giving up: ' + await sentFor('broke request'));
    const e = txt(last(qv('error-card'))); assert(/402/.test(e) && /cheaper model/.test(e), 'final refusal not explained: ' + e);
    assert(!/limited to 1,250 tokens/.test(transcriptText()), 'a note about a limit that did not help was left behind');
    assert(window.__rkv.replyLimit(window.__rkv.state.sessions.find(x => x.id === window.__rkv.state.currentId)) === 5000, 'limit left cut down after a refusal that lowering could not fix');
    await openSettings(); assert(q('set-max-reply').value === '5000', 'setting not kept'); setVal(q('set-max-reply'), ''); await saveSettings();
    assert(!window.__rkv.state.settings.maxReply, 'setting not cleared');
  };
  T.H05_prepare_reload = async () => {
    click(q('new-session')); await sleep(200); await pickAlpha(); await setMode('bypass');
    await send('write file'); await send('plan');
    window.__rkv.state.sessions[0].title = 'Reload marker'; await send('slow', { wait: false });
    await waitFor(() => running() && /word2/.test(lastA()), 'stream before reload');
    sessionStorage.setItem('rkv-test-count', String(window.__rkv.state.sessions.length));
  };

  const results = [];
  async function run(names) {
    for (const n of names) {
      const t0 = Date.now(); let r = { name: n, ok: true };
      try { await Promise.race([T[n](), sleep(60000).then(() => { throw new Error('test timed out'); })]); }
      catch (e) { r = { name: n, ok: false, err: String(e.message || e).slice(0, 400) }; }
      r.ms = Date.now() - t0; results.push(r);
      // recover to a sane state for the next test
      try { if (running()) { click(sendBtn()); await sleep(300); } const d = pendingBtn('approve-deny'); if (d) { d.click(); await sleep(300); } } catch (e) {}
      try { for (const dlg of ['settings-close']) if (q(dlg)) q(dlg).click(); if (q('model-dialog')) key(document, 'Escape'); } catch (e) {}
      await sleep(120);
    }
    window.__t.done = true;
    return results;
  }
  window.__t = { T, run, results, done: false, names: Object.keys(T), runAll() { this.done = false; results.length = 0; run(Object.keys(T)); return 'started ' + Object.keys(T).length; },
    summary() { return { done: this.done, passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok).map(r => r.name + ': ' + r.err), total: results.length, of: Object.keys(T).length }; } };
})();
