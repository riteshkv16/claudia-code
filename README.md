# Claudia Code

A local coding-agent app that runs in your browser. You pick the model (OpenRouter, abliteration.ai, or any OpenAI-compatible endpoint) and the app gives it the tools: a project folder, a shell, web access, a task list and approvals.

It is an independent project. It is not made by, affiliated with or endorsed by Anthropic or any model provider.

## Run it

Needs Node 20 or later.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:8766, open Settings, and paste your own API key for a provider. Keys are stored only in your browser's local storage. None are in this repository.

## What it does

- Chat with any model that supports tool calling, with streaming, effort levels and cost tracking.
- Work in a private in-browser workspace, or open a real folder on your computer.
- Read, write, edit and search files, run shell commands, keep dev servers running, fetch web pages, search the web and preview a running app.
- Four permission modes: ask before changes, accept edits, plan only, bypass. Commands always ask unless you allow them.
- Sessions, a task list, automatic compaction of long conversations, light and dark themes.

## Safety

The app includes a local server that can read and write files and run commands in the folder you open. It listens on `127.0.0.1` only and refuses requests that do not come from its own page. Do not expose it to a network, and remember that file contents, command output and fetched pages are sent to the model provider you chose.

## Tests

`testing/mock_server.py` imitates a model API and `testing/runner.js` drives the real interface in a browser. Build first, serve the build with `npm run start:test`, start the mock with `python3 testing/mock_server.py 8765`, then load the runner into the page and call `__t.runAll()`.

## Layout

- `app/`, `components/`, `lib/`: the Next.js app. `lib/core.js` holds the agent loop and state; `lib/server/local.js` is the local file and command server.
- `testing/`: mock model and browser tests.
- `RECREATE-PROMPT.md`: a prompt that describes the whole project.
- `report.md`, `abliterated-draft/`, `old-html-version/`: earlier notes and the first single-file versions, kept for reference.
