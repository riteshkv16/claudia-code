'use client';

import { memo, useEffect, useLayoutEffect, useRef } from 'react';
import * as core from '../lib/core';

const VERB = { write_file: 'write', edit_file: 'edit', delete_file: 'delete', run_javascript: 'run JavaScript', run_command: 'run this command', fetch_url: 'open this web address', web_search: 'search the web for this' };
const APPROVAL_NOTE = { allowed: 'You allowed this once.', always: 'You allowed this tool for the rest of the session.', denied: 'You denied this.' };
const html = s => ({ __html: s });   // only ever given core.md() output, which escapes everything first

/** What an edit, write, run or delete is about to do, shown inside the approval card. */
function ChangePreview({ it }) {
  const a = it.args;
  const lines = (t, cls, sign) => core.toLines(t).slice(0, 80).map((l, i) => <span className={cls} key={cls + i}>{sign + ' ' + l}</span>);
  if (it.name === 'edit_file') return <div className="prev">{lines(a.old_text, 'del', '-')}{lines(a.new_text, 'add', '+')}</div>;
  if (it.name === 'write_file') {
    return (
      <div className="prev">
        {it.before != null && <span>{'Replaces the existing file (' + core.toLines(it.before).length + ' lines) with:'}</span>}
        {lines(a.content, 'add', '+')}
      </div>
    );
  }
  if (it.name === 'run_javascript') return <div className="prev">{String(a.code || '')}</div>;
  if (it.name === 'run_command') return <div className="prev">{'$ ' + String(a.command || '') + (a.background ? '\n(keeps running in the background)' : '')}</div>;
  if (it.name === 'fetch_url') return <div className="prev">{String(a.url || '')}</div>;
  if (it.name === 'web_search') return <div className="prev">{String(a.query || '')}</div>;
  return <div className="prev">This removes the file from the workspace.</div>;
}

function ToolItem({ s, it }) {
  return (
    <>
      <div className="card" data-testid="tool-card" data-tool={it.name} data-status={it.status}>
        <div className="tool-head" role="button" tabIndex={0} aria-expanded={String(!!it.open)} onClick={() => { it.open = !it.open; core.upd(s, it); }}>
          <span className="tname">{it.name}</span>
          <span className="tsum">{it.summary || ''}</span>
          <span className={'st ' + it.status}>{it.approval === 'pending' ? 'needs approval' : it.status}</span>
        </div>
        {it.open && (
          <div className="tool-body">
            <div><div className="lbl">Arguments</div><pre>{it.argsRaw || JSON.stringify(it.args, null, 2)}</pre></div>
            {it.result ? <div><div className="lbl">Result</div><pre>{core.clip(it.result, 20000)}</pre></div> : null}
          </div>
        )}
      </div>
      {it.approval && (
        <div className="card appr" data-testid="approval-card">
          <div className="q">{'Allow Claudia Code to ' + (VERB[it.name] || it.name) + (it.args.path ? ' ' + it.args.path : '') + '?'}</div>
          <ChangePreview it={it} />
          {it.approval === 'pending' ? (
            <div className="acts">
              <button className="btn sm primary" data-testid="approve-once" onClick={() => it._decide && it._decide('once')}>Allow once</button>
              <button className="btn sm" data-testid="approve-always" onClick={() => it._decide && it._decide('always')}>{'Always allow ' + it.name}</button>
              <button className="btn sm danger" data-testid="approve-deny" onClick={() => it._decide && it._decide('deny')}>Deny</button>
            </div>
          ) : <div className="small muted" style={{ marginTop: 7 }}>{APPROVAL_NOTE[it.approval]}</div>}
        </div>
      )}
    </>
  );
}

function QuestionItem({ s, it }) {
  const submit = () => {
    const picks = it.multi ? it.sel : it.sel.slice(0, 1);
    const other = (it.other || '').trim();
    const answer = [...picks, ...(other ? [other] : [])].join(', ');
    if (answer && it._answer) it._answer(answer);
  };
  const toggle = o => {
    it.sel = it.multi ? (it.sel.includes(o) ? it.sel.filter(x => x !== o) : [...it.sel, o]) : (it.sel[0] === o ? [] : [o]);
    core.upd(s, it);
  };
  return (
    <div className="card qcard" data-testid="question-card">
      <div className="q">{it.question}</div>
      <div className="acts" style={{ margin: '0 0 9px' }}>
        {it.options.map(o => (
          <button key={o} className={'opt' + (it.sel.includes(o) ? ' sel' : '')} data-testid="question-option" disabled={!it.pending}
            aria-pressed={String(it.sel.includes(o))} onClick={() => toggle(o)}>{o}</button>
        ))}
      </div>
      {it.pending ? (
        <div className="row">
          <input className="field" data-testid="question-other" placeholder="Or type another answer" defaultValue={it.other || ''}
            onInput={e => { it.other = e.target.value; }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }} />
          <button className="btn primary" data-testid="question-submit" onClick={submit}>Answer</button>
        </div>
      ) : (
        <div className="row">
          <span className="small muted">{'Answered: ' + (it.answer || '')}</span>
          <button className="btn sm" data-testid="question-submit" disabled hidden>Answer</button>
        </div>
      )}
    </div>
  );
}

function ItemBody({ s, it }) {
  const files = core.knownFiles(s);
  switch (it.kind) {
    case 'tool': return <ToolItem s={s} it={it} />;
    case 'question': return <QuestionItem s={s} it={it} />;
    case 'chapter': return <div className="chapter" data-testid="chapter">{it.title}</div>;
    case 'compact': return (
      <>
        <div className="chapter" data-testid="compact-divider">Conversation compacted</div>
        <details className="think"><summary>Summary the model now works from</summary><div>{it.summary || ''}</div></details>
      </>
    );
    case 'error': return (
      <div className="card err" data-testid="error-card">
        <div className="m"><b>Request failed. </b>{it.message}{it.hint ? <div className="small" style={{ marginTop: 4 }}>{it.hint}</div> : null}</div>
        {it.noRetry || it.dismissed ? null : <button className="btn sm" data-testid="retry" onClick={() => core.retry(s, it)}>Retry</button>}
      </div>
    );
    case 'summary': return (
      <div className="card sum" data-testid="summary-box">
        <div className="lbl" style={{ marginBottom: 6 }}>Summary</div>
        <div className="md" dangerouslySetInnerHTML={html(core.md(it.recap, files))} />
        {it.ask ? <div className="ask">{it.ask}</div> : null}
        {it.ask && it.actions.length && !it.answered ? (
          <div className="acts">
            {it.actions.map((a, i) => (
              <button key={i} className={'btn sm' + (i === 0 ? ' primary' : '')} data-testid="summary-action" onClick={() => { core.sendUser(s, a, []); }}>{a}</button>
            ))}
          </div>
        ) : null}
      </div>
    );
    case 'planok': return (
      <div className="card planok">
        <span className="grow">Plan mode: nothing has been changed. Approve the plan to let Claudia Code build it.</span>
        <button className="btn sm primary" data-testid="approve-plan" onClick={() => core.approvePlan(s)}>Approve plan</button>
      </div>
    );
    case 'note': return <div className="card note md" dangerouslySetInnerHTML={html(core.md(it.text))} />;
    default: return null;
  }
}

/** One entry in the conversation. `rev` and `filesRev` only exist so an unchanged item is not drawn again. */
const Item = memo(function Item({ s, it }) {
  if (it.kind === 'user') {
    return (
      <div className="item u" data-item-id={it.id}>
        <div className="bub" data-testid="msg-user">
          {it.text}
          {(it.images || []).map((u, i) => <img key={i} src={u} alt="attached image" />)}
        </div>
      </div>
    );
  }
  if (it.kind === 'assistant') {
    const body = it.text ? core.md(it.text, core.knownFiles(s)) : (it.streaming ? '<span class="working">Working…</span>' : '');
    return (
      <div className="item a" data-item-id={it.id} data-testid="msg-assistant">
        {it.reasoning ? <details className="think" data-testid="thinking"><summary>Thinking</summary><div>{it.reasoning}</div></details> : null}
        <div className="md" dangerouslySetInnerHTML={html(body)} />
        {it.stopped ? <div className="stopped">Stopped</div> : null}
      </div>
    );
  }
  return <div className="item" data-item-id={it.id}><ItemBody s={s} it={it} /></div>;
});

export default function Transcript({ s }) {
  const { view } = core;
  const box = useRef(null);
  const scrollDown = () => { const t = box.current; if (t) t.scrollTop = t.scrollHeight; };
  const signature = s.items.length + ':' + s.items.reduce((n, it) => n + core.revOf(it), 0);

  // opening another session always starts at its latest message
  useLayoutEffect(() => { view.follow = true; scrollDown(); if (view.jump) { view.jump = false; core.emit(); } }, [s.id]);
  // new content keeps the view pinned to the bottom, unless the reader scrolled up
  useLayoutEffect(() => {
    if (view.follow) scrollDown();
    else if (!view.jump) { view.jump = true; core.emit(); }
  }, [signature, view.scrollTick]);

  useEffect(() => {
    const t = box.current;
    const onScroll = () => {
      const follow = t.scrollHeight - t.scrollTop - t.clientHeight < 60;
      if (follow === view.follow && view.jump === !follow) return;
      view.follow = follow; view.jump = !follow; core.emit();
    };
    t.addEventListener('scroll', onScroll);
    return () => t.removeEventListener('scroll', onScroll);
  }, []);

  const onClick = e => {
    const copy = e.target.closest('[data-testid="code-copy"]');
    if (copy) {
      const code = copy.closest('.code').querySelector('pre').textContent;
      Promise.resolve(navigator.clipboard && navigator.clipboard.writeText(code)).then(
        () => { copy.textContent = 'Copied'; setTimeout(() => { copy.textContent = 'Copy'; }, 1500); },
        () => { copy.textContent = 'Copy failed'; });
      return;
    }
    const link = e.target.closest('[data-path]');
    if (link) { e.preventDefault(); core.openFile(link.dataset.path); }
  };

  return (
    <div id="transcript" data-testid="transcript" ref={box} onClick={onClick}>
      <div className="col" id="items">
        {s.items.length
          ? s.items.map(it => <Item key={it.id} s={s} it={it} rev={core.revOf(it)} filesRev={view.filesRev} />)
          : <div className="empty"><b>What are we building?</b></div>}
      </div>
    </div>
  );
}
