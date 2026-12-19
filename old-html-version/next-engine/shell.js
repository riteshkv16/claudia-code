/* The static page shell. The engine in lib/engine.js fills it in and wires it up. */
export const SHELL = `
<div id="app">
  <aside id="sidebar" data-testid="sidebar">
    <div class="brand"><span>Claudia Code</span></div>
    <div class="side-pad">
      <button class="nav" data-testid="new-session" title="New session (Ctrl/Cmd+Shift+O)"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg><span>New session</span></button>
      <input class="field search" data-testid="session-search" placeholder="Search sessions" aria-label="Search sessions">
    </div>
    <div id="sessions"></div>
    <button class="side-settings" data-testid="open-settings" title="Settings (Ctrl/Cmd+,)"><span class="gear" aria-hidden="true">&#9881;</span><span>Settings</span></button>
  </aside>
  <main id="main">
    <header id="head">
      <button class="icon" data-testid="toggle-sidebar" title="Show or hide sessions (Ctrl/Cmd+B)" aria-label="Toggle sidebar"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M6 3.4v9.2" stroke="currentColor" stroke-width="1.3"/></svg></button>
      <h1 class="grow" data-testid="session-title">New session</h1>
      <span class="usage" data-testid="usage" title="Tokens sent, tokens received and cost for this session"></span>
      <button class="icon" data-testid="toggle-pane" title="Show or hide the side pane" aria-label="Toggle side pane"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="2" y="3" width="12" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M10 3.4v9.2" stroke="currentColor" stroke-width="1.3"/></svg></button>
    </header>
    <div id="transcript" data-testid="transcript"></div>
    <div id="dock"><button class="btn sm" id="jump" data-testid="jump-latest" hidden>Jump to latest &darr;</button><div class="col">
      <div id="tasks" data-testid="task-list" hidden></div>
      <div id="queue"></div>
      <div id="nokey" data-testid="no-key-notice" hidden><span class="grow" id="nokey-text"></span><button class="btn sm primary" id="nokey-open">Open settings</button></div>
      <div id="box">
        <div id="slash" data-testid="slash-popup" hidden></div>
        <div id="atts"></div>
        <textarea id="composer" data-testid="composer" rows="1" placeholder="Describe what to build or change. Type / for commands."></textarea>
        <div class="bar">
          <button class="icon" data-testid="attach" title="Attach images" aria-label="Attach images"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M8 3.2v9.6M3.2 8h9.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg></button>
          <input type="file" id="file-input" accept="image/*" multiple hidden>
          <span class="grow"></span>
          <button class="send" data-testid="send" data-state="send" aria-label="Send"></button>
        </div>
      </div>
      <div class="under">
        <button class="pill folder" data-testid="connect-folder" title="Connect a folder"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2 4.6c0-.6.5-1.1 1.1-1.1h2.7l1.4 1.5h5.7c.6 0 1.1.5 1.1 1.1v5.3c0 .6-.5 1.1-1.1 1.1H3.1c-.6 0-1.1-.5-1.1-1.1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg><span id="folder-note">Private workspace</span></button>
        <select class="pill" data-testid="mode-select" title="Permission mode" aria-label="Permission mode">
          <option value="ask">Ask before changes</option><option value="accept-edits">Accept edits</option>
          <option value="plan">Plan only</option><option value="bypass">Bypass</option>
        </select>
        <span class="grow"></span>
        <button class="pill model" data-testid="model-button" title="Choose a model"></button>
        <select class="pill dim" data-testid="effort-select" title="Reasoning effort" aria-label="Reasoning effort">
          <option value="default">Default effort</option><option value="low">Low effort</option>
          <option value="medium">Medium effort</option><option value="high">High effort</option>
        </select>
      </div>
    </div></div>
  </main>
  <aside id="pane" data-testid="pane">
    <div class="tabs">
      <button class="tab" data-testid="tab-files" data-tab="files">Files</button>
      <button class="tab" data-testid="tab-changes" data-tab="changes">Changes</button>
      <button class="tab" data-testid="tab-preview" data-tab="preview">Preview</button>
      <button class="tab" data-testid="tab-tasks" data-tab="tasks">Tasks</button>
      <button class="icon" id="pane-close" data-testid="pane-close" title="Close the side pane" aria-label="Close the side pane">&times;</button>
    </div>
    <div id="pane-body"></div>
  </aside>
</div>
<div id="row-menu" hidden></div>
<div id="dialogs"></div>
`;
