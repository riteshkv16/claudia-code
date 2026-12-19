'use client';

import { useEffect, useRef, useState } from 'react';
import * as core from '../lib/core';

const close = () => { core.view.dialog = null; core.emit(); };
const openSettings = () => { core.view.dialog = 'settings'; core.emit(); };

function Dialog({ testid, title, children, foot }) {
  return (
    <div className="veil" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="dlg" data-testid={testid} role="dialog" aria-modal="true" aria-label={title}>
        <div className="dlg-head">
          <span>{title}</span>
          <button className="icon" aria-label="Close" data-testid={testid === 'settings-dialog' ? undefined : 'dialog-close'} onClick={close}>×</button>
        </div>
        <div className="dlg-body">{children}</div>
        {foot ? <div className="dlg-foot">{foot}</div> : null}
      </div>
    </div>
  );
}

/* ---------- model picker ---------- */
const price = v => isFinite(v) ? '$' + (v * 1e6 >= 100 ? (v * 1e6).toFixed(0) : (v * 1e6).toFixed(2).replace(/\.?0+$/, '')) : '?';
const modelMeta = m => [
  m.ctx ? (m.ctx >= 1e6 ? (m.ctx / 1e6).toFixed(m.ctx % 1e6 ? 1 : 0) + 'M' : Math.round(m.ctx / 1000) + 'k') + ' ctx' : '',
  isFinite(m.pin) ? price(m.pin) + ' in / ' + price(m.pout) + ' out per 1M' : ''
].filter(Boolean).join(' · ');

export function ModelDialog() {
  const s = core.cur();
  const [provs] = useState(() => core.state.settings.providers.filter(core.usable));
  const [query, setQuery] = useState('');
  const [all, setAll] = useState([]);
  const [errors, setErrors] = useState([]);
  const [done, setDone] = useState(false);
  const search = useRef(null), custProv = useRef(null), custId = useRef(null);

  useEffect(() => {
    if (!provs.length) return undefined;
    let live = true;
    const current = s.model.provider;
    search.current.focus();
    Promise.all(provs.map(async p => {
      const models = await core.fetchModels(p);
      if (!live) return;
      const err = core.modelCache[p.id].error;
      if (err) setErrors(e => [...e, p.name + ': could not load the model list (' + err + '). You can still type a model ID.']);
      setAll(a => a.concat(models.map(m => ({ ...m, pid: p.id, pname: p.name })))
        .sort((x, y) => (x.pid === current ? 0 : 1) - (y.pid === current ? 0 : 1) || x.pid.localeCompare(y.pid) || x.id.localeCompare(y.id)));
    })).then(() => { if (live) setDone(true); });
    return () => { live = false; };
  }, []);

  if (!provs.length) {
    return (
      <Dialog testid="model-dialog" title="Choose a model" foot={<button className="btn primary" onClick={openSettings}>Open settings</button>}>
        <div>No provider has an API key yet. Add your OpenRouter or Abliteration key in Settings, then come back here.</div>
      </Dialog>
    );
  }
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const hits = all.filter(m => words.every(w => (m.id + ' ' + m.name + ' ' + m.pname).toLowerCase().includes(w)));
  const useCustom = () => core.chooseModel(custProv.current.value, custId.current.value);
  return (
    <Dialog testid="model-dialog" title="Choose a model">
      <input className="field" data-testid="model-search" ref={search} placeholder="Search models, for example deepseek, claude, flash" aria-label="Search models"
        onInput={e => setQuery(e.target.value)} />
      <div className="mlist">
        {hits.slice(0, 300).map(m => (
          <button key={m.pid + ' ' + m.id} type="button" data-testid="model-option" data-model-id={m.id} data-provider-id={m.pid}
            className={'mopt' + (m.pid === s.model.provider && m.id === s.model.id ? ' on' : '')} onClick={() => core.chooseModel(m.pid, m.id)}>
            <span className="tag">{m.pname}</span><span className="id">{m.id}</span><span className="meta">{modelMeta(m)}</span>
          </button>
        ))}
        {!hits.length && (
          <div className="small muted" style={{ padding: 12 }}>
            {all.length ? 'No model matches that search.' : done ? 'No models were returned. Type a model ID below.' : 'Loading models…'}
          </div>
        )}
        {hits.length > 300 && <div className="small muted" style={{ padding: '8px 12px' }}>{'Showing 300 of ' + hits.length + '. Type to narrow the list.'}</div>}
      </div>
      <div className="small muted">{errors.join(' ')}</div>
      <div className="row">
        <select className="field" data-testid="model-custom-provider" aria-label="Provider for the model ID" style={{ maxWidth: 170 }} ref={custProv}
          defaultValue={provs.some(p => p.id === s.model.provider) ? s.model.provider : provs[0].id}>
          {provs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input className="field mono" data-testid="model-custom" ref={custId} placeholder="Or type any model ID" aria-label="Model ID"
          onKeyDown={e => { if (e.key === 'Enter') useCustom(); }} />
        <button className="btn" data-testid="model-custom-use" onClick={useCustom}>Use</button>
      </div>
    </Dialog>
  );
}

/* ---------- settings ---------- */
const notifyLabel = () => !('Notification' in window) ? 'Not supported in this browser'
  : Notification.permission === 'granted' ? 'Notifications are on'
  : Notification.permission === 'denied' ? 'Blocked in browser settings' : 'Notify me when a task finishes';

function ProviderRow({ p, onRemove, redraw }) {
  const saved = !!p.apiKey && !p._new;
  return (
    <div className="prov" data-testid="provider-row" data-provider-id={p.id}>
      <div className="row">
        <input className="field" data-testid="provider-name" defaultValue={p.name} aria-label="Provider name" readOnly={!!p.builtin}
          style={{ maxWidth: 180, fontWeight: 700 }} onInput={e => { p.name = e.target.value; }} />
        <input className="field mono grow" data-testid="set-base-url" defaultValue={p.baseUrl} placeholder="https://example.com/v1" aria-label={p.name + ' base URL'}
          onInput={e => { p.baseUrl = e.target.value.trim(); }} />
        {p.builtin ? null : <button className="btn sm danger" data-testid="provider-delete" onClick={onRemove}>Remove</button>}
      </div>
      <div className="row">
        {/* never pre-filled: a saved key is only ever shown as its last four characters */}
        <input className="field mono grow" data-testid="set-api-key" type="password" autoComplete="off" aria-label={p.name + ' API key'}
          placeholder={saved ? 'Paste a new key to replace the saved one' : 'Paste API key'} onInput={e => { p._typed = e.target.value.trim(); }} />
        <span className="small muted" data-testid="key-status">{p.apiKey ? 'Saved, ends in ' + p.apiKey.slice(-4) : 'No key saved'}</span>
        {p.apiKey ? <button className="btn sm" data-testid="key-remove" onClick={() => { p.apiKey = ''; p._typed = ''; p._row = (p._row || 0) + 1; redraw(); }}>Remove key</button> : null}
      </div>
    </div>
  );
}

export function SettingsDialog() {
  const st = core.state.settings;
  const [draft, setDraft] = useState(() => st.providers.map(p => ({ ...p })));   // edited in place; nothing is saved until Save
  const [, setTick] = useState(0);
  const [notify, setNotify] = useState(notifyLabel);
  const redraw = () => setTick(t => t + 1);
  const defProv = useRef(null), defModel = useRef(null), defMode = useRef(null), theme = useRef(null), instructions = useRef(null), maxReply = useRef(null);

  const saveAll = () => {
    for (const p of draft) {
      if (p._typed) p.apiKey = p._typed;
      delete p._typed; delete p._new; delete p._row;
      p.name = p.name.trim() || 'Provider'; p.baseUrl = (p.baseUrl || '').replace(/\/+$/, '');
      delete core.modelCache[p.id];
    }
    st.providers = draft;
    st.defaultModel = { provider: core.provider(defProv.current.value) ? defProv.current.value : draft[0].id, id: defModel.current.value.trim() || st.defaultModel.id };
    st.defaultMode = defMode.current.value; st.theme = theme.current.value; st.instructions = instructions.current.value;
    st.maxReply = Math.max(0, Math.floor(Number(maxReply.current.value) || 0));
    core.saveNow(); core.view.noKey = null; close();
  };
  const askNotify = async () => {
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch (e) {} }
    setNotify(notifyLabel());
  };
  const deleteAll = () => {
    if (!window.confirm('Delete every session, file, setting and saved key in Claudia Code on this browser? This cannot be undone.')) return;
    core.resetAll();
  };
  const label = { marginBottom: 7 };
  return (
    <Dialog testid="settings-dialog" title="Settings" foot={<>
      <button className="btn" data-testid="settings-close" onClick={close}>Cancel</button>
      <button className="btn primary" data-testid="settings-save" onClick={saveAll}>Save</button>
    </>}>
      <div>
        <div className="lbl" style={label}>Providers</div>
        <div style={{ display: 'grid', gap: 8 }}>
          {draft.map(p => <ProviderRow key={p.id + ':' + (p._row || 0)} p={p} redraw={redraw} onRemove={() => setDraft(d => d.filter(x => x !== p))} />)}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn sm" data-testid="add-provider"
            onClick={() => setDraft(d => [...d, { id: 'p' + core.uid(), name: 'Custom', baseUrl: '', apiKey: '', _new: true }])}>Add an OpenAI-compatible provider</button>
          <span className="small muted">Keys are stored only in this browser and sent only to their own provider.</span>
        </div>
      </div>
      <div>
        <div className="lbl" style={label}>Colour mode</div>
        <div className="two">
          <select className="field" data-testid="set-theme" aria-label="Colour mode" ref={theme} defaultValue={st.theme}>
            <option value="light">Light</option><option value="dark">Dark</option><option value="system">Match this computer</option>
          </select>
        </div>
      </div>
      <div>
        <div className="lbl" style={label}>Defaults for new sessions</div>
        <div className="two">
          <select className="field" data-testid="set-default-provider" aria-label="Default provider" ref={defProv} defaultValue={st.defaultModel.provider}>
            {draft.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input className="field mono" data-testid="set-default-model" aria-label="Default model ID" ref={defModel} defaultValue={st.defaultModel.id} />
          <select className="field" data-testid="set-default-mode" aria-label="Default permission mode" ref={defMode} defaultValue={st.defaultMode}>
            {Object.entries(core.MODES).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </div>
      </div>
      <div>
        <div className="lbl" style={label}>Custom instructions</div>
        <textarea className="field" data-testid="set-instructions" rows={4} aria-label="Custom instructions" ref={instructions} defaultValue={st.instructions}
          placeholder="Standing instructions sent with every request, for example your stack or code style." />
      </div>
      <div>
        <div className="lbl" style={label}>Longest reply, in tokens</div>
        <input className="field mono" data-testid="set-max-reply" aria-label="Longest reply in tokens" type="number" min="0" step="1000" ref={maxReply}
          defaultValue={st.maxReply || ''} placeholder="Automatic: up to 32,000, lowered if the provider refuses on cost" />
        <div className="hint" style={{ fontSize: 12, opacity: .7, marginTop: 4 }}>Providers reserve the cost of the longest possible reply before running a request. A lower number lets expensive models run on a small balance.</div>
      </div>
      <div className="row">
        <button className="btn sm" data-testid="set-notify" onClick={askNotify}>{notify}</button>
        <span className="grow" />
        <button className="btn sm danger" data-testid="delete-all" onClick={deleteAll}>Delete all data</button>
      </div>
    </Dialog>
  );
}

/* ---------- project folder ---------- */
export function ProjectDialog() {
  const s = core.cur();
  const [at, setAt] = useState(null);          // { dir, parent, dirs } as the local server sees it
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pathBox = useRef(null), newName = useRef(null);

  const go = dir => core.api('browse', { dir }).then(
    j => { setAt(j); setError(''); if (pathBox.current) pathBox.current.value = j.dir; },
    e => setError(e.message));
  useEffect(() => { go(s.project || ''); }, []);

  const open = async () => {
    setBusy(true);
    try { await core.setProject(s, pathBox.current.value.trim()); } catch (e) { setError(e.message); setBusy(false); }
  };
  const create = async () => {
    try { const j = await core.api('mkdir', { dir: at.dir, name: newName.current.value }); newName.current.value = ''; await go(j.dir); }
    catch (e) { setError(e.message); }
  };
  return (
    <Dialog testid="project-dialog" title="Open a project folder" foot={<>
      {s.project ? <button className="btn" data-testid="project-clear" onClick={() => core.clearProject(s)}>Use the private workspace</button> : null}
      <span className="grow" />
      <button className="btn" onClick={close}>Cancel</button>
      <button className="btn primary" data-testid="project-open" disabled={busy || !at} onClick={open}>Open this folder</button>
    </>}>
      <div className="small muted">
        Claudia Code will read and change files in this folder and run commands inside it. Commands always ask first, unless you pick Bypass.
      </div>
      <div className="row">
        <input className="field mono grow" data-testid="project-path" ref={pathBox} placeholder="/Users/you/projects/my-app" aria-label="Folder path"
          onKeyDown={e => { if (e.key === 'Enter') go(e.target.value); }} />
        <button className="btn" data-testid="project-go" onClick={() => go(pathBox.current.value)}>Go</button>
      </div>
      {error ? <div className="small" data-testid="project-error" style={{ color: 'var(--del)' }}>{error}</div> : null}
      <div className="mlist" style={{ maxHeight: 260 }}>
        {at && at.parent ? <button type="button" className="mopt" data-testid="project-up" onClick={() => go(at.parent)}><span className="id">.. (up one level)</span></button> : null}
        {at && at.dirs.map(d => (
          <button type="button" className="mopt" data-testid="project-dir" key={d} onClick={() => go(at.dir + at.sep + d)}><span className="id">{d}</span></button>
        ))}
        {at && !at.dirs.length ? <div className="small muted" style={{ padding: 12 }}>No folders inside this one.</div> : null}
        {!at && !error ? <div className="small muted" style={{ padding: 12 }}>Loading…</div> : null}
      </div>
      <div className="row">
        <input className="field grow" data-testid="project-new-name" ref={newName} placeholder="Name for a new folder here" aria-label="New folder name"
          onKeyDown={e => { if (e.key === 'Enter') create(); }} />
        <button className="btn" data-testid="project-new" disabled={!at} onClick={create}>Create folder</button>
      </div>
    </Dialog>
  );
}
