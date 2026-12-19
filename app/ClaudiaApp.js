'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import * as core from '../lib/core';
import Sidebar, { RowMenu, SidebarToggle } from '../components/Sidebar';
import Transcript from '../components/Transcript';
import Composer from '../components/Composer';
import SidePane from '../components/SidePane';
import { ModelDialog, ProjectDialog, SettingsDialog } from '../components/Dialogs';
import { PaneIcon } from '../components/icons';

const usageText = u => u.inp || u.out ? u.inp + ' in · ' + u.out + ' out · ' + (u.costKnown ? '' : '≥ ') + '$' + u.cost.toFixed(4) : '';

export default function ClaudiaApp() {
  useSyncExternalStore(core.subscribe, core.getVersion, () => 0);   // redraw whenever the core reports a change
  const [ready, setReady] = useState(false);

  // Saved sessions live in this browser, so the app can only be drawn once the page is running here.
  useEffect(() => {
    core.load();
    window.__rkv = { version: 3, get state() { return core.state; }, requestFor: core.requestFor, limits: core.limits, replyLimit: core.replyLimit };
    setReady(true);

    const { view } = core;
    const onKey = e => {
      const mod = e.ctrlKey || e.metaKey, k = (e.key || '').toLowerCase();
      if (k === 'escape') {
        const slash = document.getElementById('slash');
        if (view.dialog) { view.dialog = null; core.emit(); }
        else if (view.menu) { view.menu = null; core.emit(); }
        else if (slash && !slash.hidden) { view.slashHidden = true; core.emit(); }
        else core.stopTurn(core.cur());
      } else if (mod && !e.shiftKey && k === 'b') { e.preventDefault(); core.state.ui.sidebar = !core.state.ui.sidebar; core.commit(); }
      else if (mod && e.shiftKey && k === 'o') { e.preventDefault(); core.startSession(); }
      else if (mod && !e.shiftKey && k === ',') { e.preventDefault(); if (!view.dialog) { view.dialog = 'settings'; core.emit(); } }
    };
    const onDown = e => { if (view.menu && !e.target.closest('#row-menu') && !e.target.closest('.smenu')) { view.menu = null; core.emit(); } };
    const narrow = matchMedia('(max-width:720px)'), dark = matchMedia('(prefers-color-scheme: dark)');
    const onNarrow = () => { view.narrowPane = false; core.emit(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    narrow.addEventListener('change', onNarrow);
    dark.addEventListener('change', core.emit);
    addEventListener('beforeunload', core.saveNow);
    addEventListener('pagehide', core.saveNow);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      narrow.removeEventListener('change', onNarrow);
      dark.removeEventListener('change', core.emit);
      removeEventListener('beforeunload', core.saveNow);
      removeEventListener('pagehide', core.saveNow);
    };
  }, []);

  const s = ready ? core.cur() : null;
  const title = s ? core.sessionTitle(s) : '';
  const theme = ready ? core.themeNow() : '';
  useEffect(() => { if (ready) document.documentElement.dataset.theme = theme; }, [ready, theme]);
  useEffect(() => { if (ready) document.title = title + ' · Claudia Code'; }, [ready, title]);

  if (!ready) return null;
  const { state, view } = core;
  const fresh = !s.items.length;   // an empty session shows the greeting and the message box together in the middle of the window
  return (
    <>
      <div id="app">
        <Sidebar hidden={!state.ui.sidebar} fresh={fresh} />
        <main id="main" className={fresh ? 'fresh' : undefined}>
          <header id="head">
            {!state.ui.sidebar && <SidebarToggle />}
            <h1 className="grow" data-testid="session-title">{title}</h1>
            <span className="usage" data-testid="usage" title="Tokens sent, tokens received and cost for this session">{usageText(s.usage)}</span>
            <button className="icon" data-testid="toggle-pane" title="Show or hide the side pane" aria-label="Toggle side pane"
              onClick={() => { core.setPane(!core.paneOpen()); core.commit(); }}><PaneIcon /></button>
          </header>
          <Transcript s={s} />
          <Composer s={s} />
        </main>
        <SidePane s={s} open={core.paneOpen()} />
      </div>
      <RowMenu />
      <div id="dialogs">
        {view.dialog === 'settings' ? <SettingsDialog /> : view.dialog === 'model' ? <ModelDialog /> : view.dialog === 'project' ? <ProjectDialog /> : null}
      </div>
    </>
  );
}
