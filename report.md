# Behaviour report: the desktop coding-agent app (Code tab)

Subject: the desktop app this session runs in, observed on 2026-12-13.
Purpose: describe what it does so an independent app (Claudia Code) can do the same things. No code, name, logo or wording is taken from it.

## How it was observed

- **SAW** means I observed the behaviour directly in this session: I triggered it and read the app's answer, or read live state the app reported.
- **INFERRED** means I did not see it happen. I am relying on the app's own description of the feature, so the detail may be wrong.
- I could not look at the app's window. The app refuses to let its own assistant screenshot or control it (SAW: the access request was refused). So **nothing about visual layout, colours, spacing or animation was seen**; Claudia Code's look is an original design.
- I did not open or decompile the app's files. Everything here is behaviour.

## Features

| # | Feature | How it works | Evidence | Status | In Claudia Code |
|---|---|---|---|---|---|
| 1 | Agent loop | The user sends a request; the assistant replies with text and tool calls; each tool result is fed back and the assistant continues until it stops. | Every step of this session ran this way. | SAW | Yes |
| 2 | Any-length streaming replies with stop | Replies arrive incrementally; the user can interrupt mid-turn. | Mid-turn notices arrived asking for progress updates; interruption itself not triggered. | INFERRED | Yes |
| 3 | Sessions in one window | A main window with a coding tab holds sessions; one is focused at a time. | Live window state reported `tab: code`, one session pane, focused. | SAW | Yes |
| 4 | Collapsible sidebar | The session list can be collapsed. | Window state reported `sidebar_collapsed: false`. | SAW | Yes |
| 5 | Sidebar organisation | Sessions can be pinned, grouped, put in sections, marked unread or completed, archived and deleted. | Described by the app's session tools; not exercised. | INFERRED | Pin, archive, rename, delete, search |
| 6 | Session folder | Each session works in a folder. With no folder chosen, the app makes an empty private one for the session. | The session started in an empty app-made folder; files written there persisted. | SAW | Yes (private workspace per session, optional real folder) |
| 7 | File tools | The assistant can read, create, overwrite and precisely edit files (exact text replacement that must match once). | Files were created and read this way in this session. | SAW | Yes |
| 8 | Command execution | The assistant runs shell commands and reads their output. | Dozens of commands ran in this session. | SAW | Partly: sandboxed JavaScript only (a web page cannot run a shell) |
| 9 | Terminal panel | A side panel with tabs; the assistant can start a command in a new tab, read its screen and close it; the user can type into it. | Opened a tab, read its prompt text, closed it. | SAW | No (needs a real shell) |
| 10 | Permission modes | Tool calls pass through a mode the user picks: ask each time, accept file edits, plan only, automatic, or bypass. A refused call returns to the assistant as a refusal. | Settings reported the available modes; this session ran in an automatic mode so no prompt was seen. | SAW (modes exist), INFERRED (prompt behaviour) | Yes: Ask, Accept edits, Plan, Bypass |
| 11 | Pinned task list | The assistant publishes a step list; one step is in progress; steps tick off as work advances. It sits under the latest message. | Published and advanced a list several times; the app confirmed each update. | SAW (behaviour), INFERRED (placement) | Yes |
| 12 | End-of-turn summary box | At the end of a turn the assistant supplies a short recap and optionally one question with one or two buttons. A button sends its label back as the user's answer. With no buttons supplied the box shows the recap only. | Sent it three times; the app reported when buttons were not drawn and why. | SAW | Yes |
| 13 | Question card | The assistant can ask 1 to 4 multiple-choice questions, each with 2 to 4 options, optional multi-select, and a free-text "other" answer. | Described by the question tool; not used. | INFERRED | Yes (one question at a time) |
| 14 | Side panes | Panes open beside the conversation: file viewer, diff of changes, tasks, plan, terminal, browser preview. | Live layout reported pane state (none open); pane types come from the app's description. | SAW (panes exist), INFERRED (types) | Files, Changes, Preview, Tasks |
| 15 | Split view and pop-out | Sessions can sit side by side in a grid or in their own windows. | Window state reported pane grid coordinates and a pop-out list. | SAW (state), INFERRED (interaction) | No |
| 16 | Chapters | The assistant marks phases of work; the transcript shows dividers and a jump list. | Described by the chapter tool; not used. | INFERRED | Yes |
| 17 | Rich replies | Replies render as formatted text with code blocks; file references are clickable and open the file; single-line shell blocks get a run button. | Described by the app; rendering not seen. | INFERRED | Yes, except the run button |
| 18 | Model, effort and speed pickers | The user picks the model per session, a reasoning effort, and a faster mode. | Settings reported a default model and per-session picker; effort and speed come from descriptions. | SAW (default model), INFERRED (pickers) | Yes: any model from OpenRouter, Abliteration or another OpenAI-compatible provider you add, from a searchable list or a typed ID, plus effort |
| 19 | Slash commands | Typing `/name` in the message box runs a command or a packaged skill. | Invoking a skill loaded its instructions into the turn. | SAW (skills), INFERRED (typing UI) | Yes: built-in commands |
| 20 | Long-conversation summarising | When the conversation grows long, older turns are summarised and work continues. | Stated by the app; did not occur. | INFERRED | Yes (`/compact`) |
| 21 | Notifications | Separate settings for approval requests, questions and task completion (off, badge, banner), plus sound and dock attention. | Read from live settings. | SAW | Task-complete notification only |
| 22 | Suggested next prompt | After a reply the message box can show a suggested prompt. | Setting present and on. | SAW (setting), INFERRED (behaviour) | No |
| 23 | Usage and cost | Token use per session can be inspected. | Described by a usage tool and skill; not run. | INFERRED | Yes (tokens and cost reported by the provider) |
| 24 | Transcript export | A session's transcript can be exported. | Described by a session tool; not run. | INFERRED | Yes |
| 25 | Custom instructions and memory | Standing instructions and saved notes are loaded into every session. | A memory folder and instruction loading were active in this session. | SAW | Yes (custom instructions) |
| 26 | Git worktrees, branches, pull requests, CI watching | Sessions can work on their own branch copy, open pull requests and react to CI. | Settings reported worktree location and branch prefix; not exercised. | SAW (settings), INFERRED (behaviour) | No |
| 27 | Cloud and scheduled sessions, remote control | Work can run on remote machines, on a schedule, or be continued from another device. | Settings and tool descriptions only. | INFERRED | No |
| 28 | Connectors and plugins | External services and add-on tools attach to sessions. | Several were connected in this session. | SAW | No |
| 29 | Auto-archive and keep-awake | Idle sessions can be archived automatically; the computer is kept awake while work runs. | Read from live settings. | SAW | No |

## What a browser app cannot do

Claudia Code is a Next.js app whose agent runs entirely in the browser. A web page has no shell, no git, no access to other apps and no background processes. So items 9, 15, 26, 27, 28 and 29 are left out, and item 8 is limited to JavaScript run in a sandbox. Real folders work only in browsers that offer folder access (Chrome, Edge, Brave); elsewhere Claudia Code uses its built-in private workspace.
