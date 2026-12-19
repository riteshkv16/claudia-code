'use client';

import { useEffect, useRef, useState } from 'react';
import * as core from '../lib/core';
import { FolderIcon, PlusIcon, SendIcon, StopIcon } from './icons';

const SLASH = [
  ['/help', 'List these commands'], ['/clear', 'Empty this conversation and plan (files stay)'], ['/compact', 'Summarise older messages to free up context'],
  ['/model', 'Choose a model'], ['/mode', 'Set the permission mode: ask, accept-edits, plan, bypass'], ['/export', 'Download the transcript as Markdown'],
  ['/settings', 'Open settings'], ['/theme', 'Switch between light and dark']
];
const slashMatches = v => {
  if (v[0] !== '/' || v.includes('\n')) return [];
  const word = v.split(/\s/)[0].toLowerCase();
  return SLASH.filter(c => c[0].startsWith(word));
};
const TASK_ICON = { completed: '✓', in_progress: '▸', pending: '○' };
const EFFORT_LABEL = { default: 'Default effort', low: 'Low effort', medium: 'Medium effort', high: 'High effort' };

export const planCount = s => s.plan.filter(t => t.status === 'completed').length + '/' + s.plan.length;
export const TaskRow = ({ t }) => (
  <div className="titem" data-testid="task-item" data-status={t.status}><span className="ic">{TASK_ICON[t.status]}</span><span className="tx">{t.content}</span></div>
);

function runSlash(cmd, arg) {
  const { state, view } = core;
  const s = core.cur();
  if (cmd === '/help') {
    core.addItem(s, { kind: 'note', text: '**Commands**\n\n' + SLASH.map(c => '- `' + c[0] + '` ' + c[1]).join('\n') +
      '\n\n**Keys:** Enter sends, Shift+Enter adds a line, Esc stops, Ctrl/Cmd+B hides the sidebar, Ctrl/Cmd+Shift+O starts a session, Ctrl/Cmd+, opens settings.' });
  } else if (cmd === '/clear') core.clearSession(s);
  else if (cmd === '/compact') core.compact(s);
  else if (cmd === '/model') { view.dialog = 'model'; core.emit(); }
  else if (cmd === '/settings') { view.dialog = 'settings'; core.emit(); }
  else if (cmd === '/export') core.exportTranscript(s);
  else if (cmd === '/theme') { state.settings.theme = core.themeNow() === 'dark' ? 'light' : 'dark'; core.commit(); }
  else if (cmd === '/mode') {
    if (core.MODES[arg]) { s.mode = arg; core.touch(s); }
    else core.addItem(s, { kind: 'note', text: 'Unknown mode `' + arg + '`. Use one of: ' + Object.keys(core.MODES).map(m => '`' + m + '`').join(', ') + '.' });
  }
}

/** Everything docked under the conversation: task list, queued messages, the message box and the row of pills below it. */
export default function Composer({ s }) {
  const { state, view } = core;
  const r = core.R(s.id);
  const ta = useRef(null);
  const fileInput = useRef(null);
  const [draft, setDraft] = useState('');       // mirrors the textarea so the command list can follow what is typed
  const [atts, setAtts] = useState([]);         // attached images as data URLs
  const [slashAt, setSlashAt] = useState(0);
  const attsRef = useRef(atts); attsRef.current = atts;

  const autosize = () => { const el = ta.current; el.style.height = 'auto'; el.style.height = Math.min(220, el.scrollHeight) + 'px'; };
  const setText = v => { ta.current.value = v; setDraft(v); autosize(); };
  useEffect(() => { ta.current.focus(); }, [view.focusTick]);

  const matches = slashMatches(draft);
  const slashOpen = matches.length > 0 && !view.slashHidden;
  const at = Math.min(slashAt, Math.max(0, matches.length - 1));

  const pickSlash = cmd => {
    const arg = ta.current.value.split(/\s+/).slice(1).join(' ').trim();
    if (cmd === '/mode' && !arg) { setText('/mode '); view.slashHidden = false; ta.current.focus(); core.emit(); return; }
    setText(''); view.slashHidden = true;
    runSlash(cmd, arg);
    core.emit();
  };
  const submit = () => {
    const text = ta.current.value;
    const list = slashMatches(text);
    if (list.length) {
      const word = text.split(/\s/)[0].toLowerCase();
      return pickSlash((list.find(c => c[0] === word) || list[at] || list[0])[0]);
    }
    if (core.sendUser(s, text, atts)) { setText(''); setAtts([]); view.follow = true; view.scrollTick++; core.emit(); }
  };
  const addImages = files => {
    [...files].filter(f => /^image\//.test(f.type)).slice(0, 6 - attsRef.current.length).forEach(f => {
      if (f.size > 5e6) { core.addItem(core.cur(), { kind: 'note', text: 'That image is larger than 5 MB and was not attached.' }); return; }
      const reader = new FileReader();
      reader.onload = () => setAtts(a => a.length < 6 ? [...a, String(reader.result)] : a);
      reader.readAsDataURL(f);
    });
  };

  const onInput = () => { setDraft(ta.current.value); autosize(); setSlashAt(0); if (view.slashHidden) { view.slashHidden = false; core.emit(); } };
  const onPaste = e => {
    const f = e.clipboardData && e.clipboardData.files;
    if (f && f.length && [...f].some(x => /^image\//.test(x.type))) { e.preventDefault(); addImages(f); }
  };
  const onKeyDown = e => {
    if (slashOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault(); setSlashAt((at + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length); return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); }
  };
  const onSend = () => { if (r.running && !ta.current.value.trim() && !atts.length) core.stopTurn(s); else submit(); };

  const now = s.plan.find(t => t.status === 'in_progress');
  const tasksOpen = state.ui.tasksOpen;
  const mp = core.provider(s.model.provider);
  const noKey = view.noKey && view.noKey.sid === s.id ? view.noKey.text : '';

  return (
    <div id="dock">
      <button className="btn sm" id="jump" data-testid="jump-latest" hidden={!view.jump}
        onClick={() => { view.follow = true; view.jump = false; view.scrollTick++; core.emit(); }}>Jump to latest ↓</button>
      <div className="col">
        <div id="tasks" data-testid="task-list" hidden={!s.plan.length}>
          {s.plan.length > 0 && (
            <>
              <div className="tasks-head" role="button" aria-expanded={String(tasksOpen)} onClick={() => { state.ui.tasksOpen = !tasksOpen; core.commit(); }}>
                <span className="lbl">Tasks</span>
                <span className="mono small" data-testid="task-count">{planCount(s)}</span>
                <span className="grow small muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{!tasksOpen && now ? now.content : ''}</span>
                <span className="muted">{tasksOpen ? '▾' : '▸'}</span>
              </div>
              {tasksOpen && s.plan.map((t, i) => <TaskRow key={i} t={t} />)}
            </>
          )}
        </div>
        <div id="queue">
          {r.queue.map((q, i) => (
            <span className="chip" data-testid="queue-chip" title="Will be sent when the current turn ends" key={i}>
              <span>{'Queued: ' + (q.text || 'image')}</span>
              <button aria-label="Remove queued message" onClick={() => { r.queue.splice(i, 1); core.emit(); }}>×</button>
            </span>
          ))}
        </div>
        <div id="nokey" data-testid="no-key-notice" hidden={!noKey}>
          <span className="grow" id="nokey-text">{noKey}</span>
          <button className="btn sm primary" id="nokey-open" onClick={() => { view.dialog = 'settings'; core.emit(); }}>Open settings</button>
        </div>
        <div id="box">
          <span className="perch" aria-hidden="true" />
          <div id="slash" data-testid="slash-popup" hidden={!slashOpen}>
            {slashOpen && matches.map((c, i) => (
              <button className={'sl' + (i === at ? ' on' : '')} data-testid="slash-item" type="button" key={c[0]} onClick={() => pickSlash(c[0])}>
                <b>{c[0]}</b><span className="muted">{c[1]}</span>
              </button>
            ))}
          </div>
          <div id="atts">{atts.map((u, i) => (
            <div className="att" data-testid="attachment" key={i}>
              <img src={u} alt={'attachment ' + (i + 1)} />
              <button aria-label="Remove image" onClick={() => setAtts(a => a.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}</div>
          <textarea id="composer" data-testid="composer" rows={1} ref={ta} placeholder="Describe what to build or change. Type / for commands."
            onInput={onInput} onPaste={onPaste} onKeyDown={onKeyDown} />
          <div className="bar">
            <button className="icon" data-testid="attach" title="Attach images" aria-label="Attach images" onClick={() => fileInput.current.click()}><PlusIcon /></button>
            <input type="file" id="file-input" accept="image/*" multiple hidden ref={fileInput} onChange={e => { addImages(e.target.files); e.target.value = ''; }} />
            <span className="grow" />
            <button className="send" data-testid="send" data-state={r.running ? 'stop' : 'send'} aria-label={r.running ? 'Stop' : 'Send'}
              title={r.running ? 'Stop (Esc)' : 'Send (Enter)'} onClick={onSend}>{r.running ? <StopIcon /> : <SendIcon />}</button>
          </div>
        </div>
        <div className="under">
          <button className="pill folder" data-testid="connect-folder" onClick={() => { view.dialog = 'project'; core.emit(); }}
            title={s.project ? 'Working in ' + s.project + '. Click to open a different folder.' : 'Files live in this session\'s private workspace. Click to open a project folder on this computer.'}>
            <FolderIcon /><span id="folder-note">{s.project ? core.projectName(s) : 'Private workspace'}</span>
          </button>
          <select className="pill" data-testid="mode-select" title="Permission mode" aria-label="Permission mode" value={s.mode}
            onChange={e => { s.mode = e.target.value; core.touch(s); }}>
            {Object.entries(core.MODES).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <span className="grow" />
          <button className="pill model" data-testid="model-button" title="Choose a model" onClick={() => { view.dialog = 'model'; core.emit(); }}>
            {s.model.id}{mp ? <span className="prov-name">{mp.name}</span> : null}
          </button>
          <select className="pill dim" data-testid="effort-select" title="Reasoning effort" aria-label="Reasoning effort" value={s.effort}
            onChange={e => { s.effort = e.target.value; state.settings.defaultEffort = e.target.value; core.touch(s); }}>
            {core.EFFORTS.map(v => <option key={v} value={v}>{EFFORT_LABEL[v]}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}
