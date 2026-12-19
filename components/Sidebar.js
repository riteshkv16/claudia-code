'use client';

import { useState } from 'react';
import * as core from '../lib/core';
import { PlusIcon, SidebarIcon } from './icons';

export function SidebarToggle() {
  return (
    <button className="icon" data-testid="toggle-sidebar" title="Show or hide sessions (Ctrl/Cmd+B)" aria-label="Toggle sidebar"
      onClick={() => { core.state.ui.sidebar = !core.state.ui.sidebar; core.commit(); }}>
      <SidebarIcon />
    </button>
  );
}

function SessionRow({ s }) {
  const title = core.sessionTitle(s);
  const openMenu = e => {
    e.stopPropagation();
    if (core.view.menu && core.view.menu.sid === s.id) { core.view.menu = null; core.emit(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    core.view.menu = { sid: s.id, left: Math.min(r.left, innerWidth - 170), top: Math.min(r.bottom + 4, innerHeight - 160) };
    core.emit();
  };
  return (
    <div className={'srow' + (s.id === core.state.currentId ? ' active' : '')} data-testid="session-row" data-session-id={s.id}
      data-status={core.statusOf(s)} title={title} onClick={e => { if (!e.target.closest('.smenu')) core.openSession(s.id); }}>
      <span className="dot" />
      <span className="ttl">{title}</span>
      <button className="smenu" data-testid="session-menu" aria-label="Session options" onClick={openMenu}>⋯</button>
    </div>
  );
}

export default function Sidebar({ hidden, fresh }) {
  const [query, setQuery] = useState('');
  const { state } = core;
  const q = query.trim().toLowerCase();
  const all = state.sessions.filter(s => !q || core.sessionTitle(s).toLowerCase().includes(q));
  const pinned = all.filter(s => s.pinned && !s.archived);
  const normal = all.filter(s => !s.pinned && !s.archived);
  const archived = all.filter(s => s.archived);
  const open = state.ui.archivedOpen;
  return (
    <aside id="sidebar" data-testid="sidebar" hidden={hidden}>
      <div className="brand">{!hidden && <SidebarToggle />}<span>Claudia Code</span></div>
      <div className="side-pad">
        <button className={'nav' + (fresh ? ' on' : '')} data-testid="new-session" title="New session (Ctrl/Cmd+Shift+O)" onClick={core.startSession}>
          <PlusIcon /><span>New session</span>
        </button>
        <input className="field search" data-testid="session-search" placeholder="Search sessions" aria-label="Search sessions"
          onInput={e => setQuery(e.target.value)} />
      </div>
      <div id="sessions">
        {pinned.length > 0 && <div className="sec lbl">Pinned</div>}
        {pinned.map(s => <SessionRow key={s.id} s={s} />)}
        <div className="sec lbl">Sessions</div>
        {normal.length
          ? normal.map(s => <SessionRow key={s.id} s={s} />)
          : <div className="small muted" style={{ padding: '4px 10px' }}>{q ? 'No matches.' : 'No open sessions.'}</div>}
        <button className="arch sec lbl" data-testid="archived-toggle" aria-expanded={String(open)}
          onClick={() => { state.ui.archivedOpen = !open; core.commit(); }}>
          <span>{'Archived (' + archived.length + ')'}</span><span>{open ? '▾' : '▸'}</span>
        </button>
        {open && archived.map(s => <SessionRow key={s.id} s={s} />)}
      </div>
      <button className="side-settings" data-testid="open-settings" title="Settings (Ctrl/Cmd+,)"
        onClick={() => { core.view.dialog = 'settings'; core.emit(); }}>
        <span className="gear" aria-hidden="true">⚙</span><span>Settings</span>
      </button>
    </aside>
  );
}

/** The small menu that opens from a session row's "⋯" button. */
export function RowMenu() {
  const { state, view } = core;
  const menu = view.menu;
  const s = menu && state.sessions.find(x => x.id === menu.sid);
  if (!s) return <div id="row-menu" hidden />;
  const run = f => () => { view.menu = null; f(); core.emit(); };
  const rename = () => {
    const n = window.prompt('Name this session', core.sessionTitle(s));
    if (n && n.trim()) { s.title = core.clip(n.trim(), 80); core.touch(s); }
  };
  const archive = () => {
    s.archived = !s.archived;
    if (s.archived && s.id === state.currentId) state.currentId = (state.sessions.find(x => !x.archived) || core.newSession(false)).id;
    core.touch(s);
  };
  const remove = () => {
    if (!window.confirm('Delete "' + core.sessionTitle(s) + '" and its files? This cannot be undone.')) return;
    core.deleteSession(s);
  };
  return (
    <div id="row-menu" style={{ left: menu.left, top: menu.top }}>
      <button data-testid="menu-rename" onClick={run(rename)}>Rename</button>
      <button data-testid="menu-pin" onClick={run(() => { s.pinned = !s.pinned; core.touch(s); })}>{s.pinned ? 'Unpin' : 'Pin'}</button>
      <button data-testid="menu-archive" onClick={run(archive)}>{s.archived ? 'Unarchive' : 'Archive'}</button>
      <button className="danger" data-testid="menu-delete" onClick={run(remove)}>Delete</button>
    </div>
  );
}
