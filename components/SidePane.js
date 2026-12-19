'use client';

import { useEffect, useRef, useState } from 'react';
import * as core from '../lib/core';
import { planCount, TaskRow } from './Composer';

const TABS = [['files', 'Files'], ['changes', 'Changes'], ['preview', 'Preview'], ['tasks', 'Tasks']];
const EMPTY_PREVIEW = '<p style="font:14px system-ui;color:#666;padding:16px">No HTML file to preview yet.</p>';
let loadCount = 0;

/** Reads what the open tab needs from the workspace. Files can live in a real folder, so this is asynchronous. */
async function loadTab(s, r, tab) {
  const data = { sid: s.id, tab, n: ++loadCount };
  if (tab === 'files') {
    data.list = await core.ws.list(s);
    if (r.sel && !data.list.includes(r.sel)) r.sel = null;
    data.sel = r.sel;
    data.content = r.sel ? await core.ws.read(s, r.sel) : null;
  } else if (tab === 'changes') {
    data.rows = [];
    for (const path of Object.keys(s.orig).sort()) {
      const now = await core.ws.read(s, path), was = s.orig[path];
      if (now !== was) data.rows.push({ path, note: was == null ? ' (new)' : now == null ? ' (deleted)' : '', diff: core.diffLines(was, now) });
    }
  } else if (tab === 'preview') {
    data.pages = (await core.ws.list(s)).filter(p => /\.html?$/i.test(p));
    if (!data.pages.includes(r.page)) r.page = data.pages[0] || '';
    data.page = r.page;
    data.html = r.page ? await core.inlineAssets(s, r.page) : EMPTY_PREVIEW;
  }
  return data;
}

function Files({ s, r, data }) {
  const { list, content, sel } = data;
  return (
    <>
      <div className="row">
        <span className="lbl grow">{list.length + (list.length === 1 ? ' file' : ' files') + (s.project ? ' in ' + core.projectName(s) : ' in this workspace')}</span>
        <button className="btn sm" data-testid="file-download" disabled={content == null} onClick={() => core.download(sel.split('/').pop(), content)}>Download</button>
      </div>
      <div>
        {list.length
          ? list.map(p => <div key={p} className={'frow' + (p === sel ? ' on' : '')} data-testid="file-row" onClick={() => { r.sel = p; core.emit(); }}>{p}</div>)
          : <div className="small muted">No files yet. Ask Claudia Code to create one, or connect a folder.</div>}
      </div>
      <div className="fview" data-testid="file-view">
        {content == null
          ? <div className="small muted" style={{ padding: '6px 12px' }}>Select a file to read it.</div>
          : content.split('\n').slice(0, 5000).map((line, i) => <div className="ln" key={i}><span className="n">{i + 1}</span><span className="c">{line}</span></div>)}
      </div>
    </>
  );
}

function Changes({ r, data }) {
  const { rows } = data;
  return (
    <>
      <div className="lbl">{rows.length + (rows.length === 1 ? ' file changed' : ' files changed') + ' in this session'}</div>
      {rows.length ? rows.map(({ path, note, diff }) => {
        const open = !!r.openDiffs[path];
        return (
          <div className="crow" data-testid="change-row" key={path} onClick={e => { if (!e.target.closest('.diff')) { r.openDiffs[path] = !open; core.emit(); } }}>
            <div className="chead" role="button" aria-expanded={String(open)}>
              <span className="grow">{path + note}</span><span className="cnt-a">{'+' + diff.add}</span><span className="cnt-d">{'-' + diff.del}</span>
            </div>
            {open && (
              <div className="diff">
                {diff.ops.slice(0, 3000).map(([k, t], i) => (
                  <div key={i} className={k === '+' ? 'da' : k === '-' ? 'dd' : 'dc'} data-testid={k === '+' ? 'diff-add' : k === '-' ? 'diff-del' : undefined}>{k + ' ' + t}</div>
                ))}
              </div>
            )}
          </div>
        );
      }) : <div className="small muted">Nothing has been changed yet.</div>}
    </>
  );
}

function Preview({ r, data, refresh }) {
  const { pages, page, html, n } = data;
  const address = useRef(null);
  const [error, setError] = useState('');
  const openAddress = () => {
    try { r.previewUrl = core.localUrl(address.current.value.trim()); setError(''); core.emit(); }
    catch (e) { setError(e.message); }
  };
  if (r.previewUrl) {
    return (
      <>
        <div className="row">
          <span className="mono small grow" data-testid="preview-address" style={{ overflowWrap: 'anywhere' }}>{r.previewUrl}</span>
          <button className="btn sm" data-testid="preview-reload" onClick={refresh}>Reload</button>
          <button className="btn sm" data-testid="preview-files" onClick={() => { r.previewUrl = ''; core.emit(); }}>Show files</button>
        </div>
        {/* a page from a dev server on this computer; it is a different origin, so it cannot read Claudia Code's saved data */}
        <iframe key={'live' + n} id="preview-frame" data-testid="preview-live" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" title="Local server preview" src={r.previewUrl} />
      </>
    );
  }
  return (
    <>
      <div className="row">
        <input className="field mono grow" data-testid="preview-url" ref={address} placeholder="A local address, e.g. http://localhost:5173" aria-label="Local address to preview"
          onKeyDown={e => { if (e.key === 'Enter') openAddress(); }} />
        <button className="btn sm" data-testid="preview-url-go" onClick={openAddress}>Open</button>
      </div>
      {error ? <div className="small" style={{ color: 'var(--del)' }}>{error}</div> : null}
      <div className="row">
        <select className="field grow" data-testid="preview-select" aria-label="Page to preview" value={page} onChange={e => { r.page = e.target.value; refresh(); }}>
          {pages.length ? pages.map(p => <option key={p} value={p}>{p}</option>) : <option value="">No HTML files</option>}
        </select>
        <button className="btn sm" data-testid="preview-refresh" onClick={refresh}>Refresh</button>
      </div>
      {/* keyed by load number so Refresh really reloads the page; the key differs from the live frame's so the two are never reused for each other */}
      <iframe key={'file' + n} id="preview-frame" data-testid="preview-frame" sandbox="allow-scripts" title="Page preview" srcDoc={html} />
    </>
  );
}

/** Commands the agent left running in this project (dev servers, watchers), with a way to stop them. */
function Processes({ s }) {
  const [list, setList] = useState([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    core.api('procs', { root: s.project }).then(j => { if (live) setList(j.procs); }, () => {});
    const again = setInterval(() => setTick(t => t + 1), 4000);
    return () => { live = false; clearInterval(again); };
  }, [s.project, core.view.filesRev, tick]);
  const stop = id => core.api('stop', { root: s.project, id }).then(() => setTick(t => t + 1), () => {});
  return (
    <>
      <div className="row" style={{ marginTop: 6 }}><span className="lbl grow">Background commands</span></div>
      {list.length ? list.map(p => (
        <div className="prow" data-testid="proc-row" data-running={String(p.running)} key={p.id}>
          <div className="row">
            <span className="mono small grow" style={{ overflowWrap: 'anywhere' }}>{p.command}</span>
            {p.running
              ? <button className="btn sm danger" data-testid="proc-stop" onClick={() => stop(p.id)}>Stop</button>
              : <span className="small muted">{'ended (' + p.code + ')'}</span>}
          </div>
          {p.output.trim() ? <pre className="pout">{p.output.trim()}</pre> : null}
        </div>
      )) : <div className="small muted">Nothing is running in the background.</div>}
    </>
  );
}

export default function SidePane({ s, open }) {
  const { state, view } = core;
  const r = core.R(s.id);
  const tab = state.ui.tab;
  const [data, setData] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!open || tab === 'tasks') return undefined;
    let live = true;
    loadTab(s, r, tab).then(d => { if (live) setData(d); }, () => {});
    return () => { live = false; };
  }, [open, s, r, tab, r.sel, s.project, view.filesRev, tick]);

  const ready = data && data.sid === s.id && data.tab === tab;
  const show = t => { state.ui.tab = t; core.setPane(true); core.commit(); };
  return (
    <aside id="pane" data-testid="pane" hidden={!open}>
      <div className="tabs">
        {TABS.map(([t, label]) => <button key={t} className={'tab' + (t === tab ? ' on' : '')} data-testid={'tab-' + t} data-tab={t} onClick={() => show(t)}>{label}</button>)}
        <button className="icon" id="pane-close" data-testid="pane-close" title="Close the side pane" aria-label="Close the side pane"
          onClick={() => { core.setPane(false); core.commit(); }}>×</button>
      </div>
      <div id="pane-body">
        {!open ? null : tab === 'tasks' ? (
          <>
            <div className="row"><span className="lbl grow">Plan</span><span className="mono small">{s.plan.length ? planCount(s) : ''}</span></div>
            {s.plan.length
              ? <div>{s.plan.map((t, i) => <TaskRow key={i} t={t} />)}</div>
              : <div className="small muted">No task list yet. Claudia Code publishes one when the work has several steps.</div>}
            {s.project ? <Processes s={s} /> : null}
          </>
        ) : !ready ? null
          : tab === 'files' ? <Files s={s} r={r} data={data} />
          : tab === 'changes' ? <Changes r={r} data={data} />
          : <Preview r={r} data={data} refresh={() => setTick(t => t + 1)} />}
      </div>
    </aside>
  );
}
