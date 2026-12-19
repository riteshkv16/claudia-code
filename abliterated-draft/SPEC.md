# RKV Code: build spec

Build **RKV Code**, a coding-agent chat app, as ONE file: `rkv-code.html` in this folder.

## Hard rules

- One self-contained HTML file. Vanilla JS and CSS only. No external scripts, styles, fonts, images or CDNs. It must work opened from `file://` and from `http://localhost`.
- Original work. Do not imitate any existing product's name, logo, wording or visual identity. The only product name is "RKV Code". Pick your own palette and write your own UI text.
- Never hard-code an API key. Never print a saved key back in clear text.
- All untrusted text (model output, file contents, tool results) must be HTML-escaped before it reaches the DOM. No `innerHTML` with unescaped content.
- Every element listed under "Test ids" must exist with exactly that `data-testid`.
- Write the file in several steps so no single tool call is huge: first Write the HTML + CSS + a `<script>` containing only the marker line `/*__NEXT__*/`, then use Edit repeatedly to replace that marker with the next chunk of JS followed by the marker again. Keep each chunk under about 350 lines. Remove the marker at the end.
- When finished, Read the whole file once and fix syntax errors, undefined functions and missing test ids. Then reply with a short list of what you built and anything you skipped.

## Provider (any model)

- Settings hold: `baseUrl` (default `https://openrouter.ai/api/v1`), `apiKey`, `defaultModel` (default `openrouter/auto`), `theme` (`dark` | `light`), `customInstructions`, `defaultMode`.
- Works with any OpenAI-compatible endpoint: `GET {baseUrl}/models` and `POST {baseUrl}/chat/completions`.
- Request body: `{model, messages, tools, stream: true, usage: {include: true}}` plus `reasoning: {effort}` when effort is not `off`. Headers: `Authorization: Bearer <key>`, `Content-Type: application/json`, `X-Title: RKV Code`.
- Streaming: parse SSE lines starting with `data: `. Ignore lines starting with `:`. `data: [DONE]` ends the stream. Buffer partial lines across network chunks. From each chunk's `choices[0].delta` accumulate `content` (text), `reasoning` (thinking text) and `tool_calls` (array items keyed by `index`; `id` and `function.name` arrive once, `function.arguments` arrives as string fragments to concatenate). A chunk may carry `usage: {prompt_tokens, completion_tokens, cost}`; add these to the session totals.
- Errors: a non-2xx response or network failure shows an error card in the transcript with the status and message and a Retry button that re-sends the same request. A stream chunk containing `error` is treated the same way.
- Stop: an AbortController cancels the request; text received so far stays in the transcript marked as stopped.

## Agent loop

1. User message is appended. Build `messages`: a system message (below), then the session history in OpenAI format (`user`, `assistant` with optional `tool_calls`, `tool` with `tool_call_id`).
2. Call the model. Render text as it streams.
3. If the assistant message has tool calls, run them one after another (subject to the permission mode), append one `tool` message per call, and go to 2. Limit: 25 model calls per user turn.
4. If there are no tool calls, the turn ends. If the page is hidden and notifications are granted, show a "task finished" notification.

System message: say the assistant is RKV Code, a coding agent working in the session's workspace through tools; it should keep a plan with `update_plan` for multi-step work, use `ask_user` when a decision is the user's, call `wrap_up` at the end of a multi-step turn, and in Plan mode only investigate and propose a plan. Append the user's custom instructions and the current permission mode.

## Tools (OpenAI function-calling schema)

| Tool | Arguments | Behaviour |
|---|---|---|
| `list_files` | `{path?}` | Lists workspace file paths (optionally under a folder prefix). |
| `read_file` | `{path}` | Returns the content, or an error text if missing. |
| `write_file` | `{path, content}` | Creates or overwrites. |
| `edit_file` | `{path, old_text, new_text}` | Replaces `old_text`, which must occur exactly once; otherwise returns an error text and changes nothing. |
| `delete_file` | `{path}` | Deletes. |
| `search_files` | `{query}` | Case-insensitive substring search; returns `path:line: text` lines (max 100). |
| `run_javascript` | `{code}` | Runs the code in a hidden sandboxed iframe (`sandbox="allow-scripts"`, via `srcdoc` and `postMessage`). Returns captured `console.log` output and the value of the last expression or thrown error. 5 second timeout. |
| `update_plan` | `{items: [{content, status}]}` | `status` is `pending` \| `in_progress` \| `completed`. Replaces the session's task list. |
| `ask_user` | `{question, options: [string], multi_select?}` | 2 to 4 options. Shows a question card and pauses the loop until the user answers. The answer (chosen labels or the free-text "Other" value) is the tool result. |
| `wrap_up` | `{recap, ask?, actions?: [string]}` | Shows the summary box. At most 2 actions. |
| `mark_chapter` | `{title}` | Inserts a chapter divider in the transcript. |

Tool errors are returned to the model as text; they never crash the loop. Malformed JSON arguments return an error text.

## Workspace

- Each session has its own private workspace: a map of path to content, saved with the session.
- "Connect folder" (only if `window.showDirectoryPicker` exists) lets the user pick a real folder with read/write access; file tools then act on that folder for this session. If the API is missing, the button explains that the browser does not support it.
- The first time a file is touched in a session, remember its original content (or "did not exist") so the Changes pane can show a diff.

## Permission modes

Tools that change things: `write_file`, `edit_file`, `delete_file`, `run_javascript`. All others always run without asking.

- `ask`: changing tools show an approval card with the tool name and a readable preview (for edits, old and new text). Buttons: Allow once, Always allow (this tool, this session), Deny. Deny returns `The user denied this action.` to the model.
- `accept-edits`: file changes run automatically; `run_javascript` still asks.
- `plan`: changing tools are refused automatically with `Plan mode is on: propose a plan instead of making changes.` When a turn ends in plan mode, show an "Approve plan" button under the reply; clicking it switches the session to `accept-edits` and sends the message `Plan approved. Go ahead.`
- `bypass`: everything runs automatically.

## Layout

Three columns: sidebar (sessions), main (header, transcript, task list, composer), right pane (tabs). Sidebar and right pane can each be hidden. Usable down to 900px wide.

### Sidebar
- New session button. Search box filtering by title.
- Sections: Pinned, Sessions, Archived (Archived collapsed by default, shows a count).
- Each row: title and a status dot (`working`, `waiting` when an approval or question is pending, `idle`). Clicking opens the session. A row menu offers Rename, Pin/Unpin, Archive/Unarchive, Delete (with confirmation).
- A new session's title is "New session" until the first user message, then the first 40 characters of that message.
- Sessions and settings persist in `localStorage` (keys prefixed `rkv.`) and survive reload. A session that was mid-turn when the page closed loads as idle.

### Header
Session title, usage summary (`prompt tokens / completion tokens / cost`), buttons to toggle sidebar and right pane, Settings button.

### Transcript
- User messages, assistant messages (markdown), collapsed "Thinking" blocks for reasoning text, tool cards, approval cards, question cards, chapter dividers, error cards, summary box, "compacted" divider.
- Tool card: collapsed shows tool name, a one-line summary (for example the path) and a status (`running`, `done`, `error`, `denied`); clicking expands to show arguments and result.
- Auto-scrolls while streaming unless the user has scrolled up; then a "Jump to latest" button appears.
- Markdown renderer (write your own): headings, bold, italic, inline code, fenced code blocks with a language label and a Copy button, ordered and unordered lists, blockquotes, links (open in a new tab with `rel="noopener noreferrer"`, only `http`, `https`, `mailto`), tables, horizontal rules. Inline code or link text that exactly matches a workspace file path is clickable and opens that file in the Files pane.

### Task list
Shown above the composer when the session has a plan: each item with a status icon, the in-progress one highlighted, and a counter like `2/5`. Collapsible.

### Summary box
After `wrap_up`: shows the recap; if `ask` and `actions` are given, shows the question and one button per action. Clicking a button sends its label as the next user message. Sending any message hides the buttons.

### Composer
- Auto-growing textarea. Enter sends; Shift+Enter makes a new line. Empty messages are not sent.
- While a turn is running the Send button becomes Stop. Messages sent while running are queued (shown as chips above the composer, removable) and sent in order when the turn ends. Escape stops the turn.
- Model button: shows the session's model; opens a dialog with a search box and the list from `GET {baseUrl}/models` (`data[]` with `id`, `name`, `context_length`, `pricing.prompt`, `pricing.completion`), plus a text field to type any model ID and a Use button. The choice is per session and becomes the default for new sessions.
- Mode selector with the four modes. Effort selector: `off`, `low`, `medium`, `high`.
- Slash commands: when the text starts with `/`, show a filtered popup; Enter or click runs it. Commands: `/help` (lists commands in the transcript), `/clear` (empties this session's conversation and plan, keeps files), `/compact`, `/model` (opens the model dialog), `/mode <name>`, `/export`, `/settings`, `/theme` (toggles dark and light).
- Image attach: a button and paste support; attached images show as removable thumbnails and are sent as `{type: "image_url", image_url: {url: <data URL>}}` content parts with the text.
- If no API key is saved, sending shows an inline notice with a button that opens Settings instead of calling the API.

### Right pane tabs
- **Files**: list of workspace files; clicking one shows its content read-only with line numbers. A Download button saves the selected file.
- **Changes**: files changed this session, each with a line-based diff against the remembered original (added lines green, removed lines red), and counts like `+12 -3`.
- **Preview**: a dropdown of `.html` files in the workspace and a sandboxed iframe (`sandbox="allow-scripts"`) rendering the chosen one via `srcdoc`. Refresh button.
- **Tasks**: the same plan as the task list, full height.

### Settings dialog
Base URL, API key (password input; when a key is saved show `Saved, ends in XXXX` with the last 4 characters and a Remove button), default model, default mode, theme, custom instructions, a button to request notification permission, and "Delete all data" with confirmation.

### Other
- `/compact`: asks the model (no tools) to summarise the conversation so far; afterwards the history sent to the API is one user message containing the summary plus the last 4 messages; the transcript keeps everything visible and shows a "Conversation compacted" divider.
- `/export`: downloads the transcript as a Markdown file named after the session.
- Shortcuts: Ctrl/Cmd+B toggles the sidebar, Ctrl/Cmd+Shift+O starts a new session.
- Expose `window.__rkv = { state, version: 1 }` for debugging (state is the live object holding settings and sessions; never include the API key in anything rendered).

## Test ids (required, exact)

`sidebar`, `new-session`, `session-search`, `session-row` (each row; also `data-session-id` and `data-status`), `session-menu` (per row), `menu-rename`, `menu-pin`, `menu-archive`, `menu-delete`, `archived-toggle`, `toggle-sidebar`, `toggle-pane`, `open-settings`, `session-title`, `usage`, `transcript`, `msg-user`, `msg-assistant`, `thinking`, `tool-card` (also `data-tool` and `data-status`), `approval-card`, `approve-once`, `approve-always`, `approve-deny`, `question-card`, `question-option`, `question-other`, `question-submit`, `chapter`, `error-card`, `retry`, `summary-box`, `summary-action`, `approve-plan`, `jump-latest`, `task-list`, `task-item` (also `data-status`), `task-count`, `queue-chip`, `composer`, `send` (same button shows Stop while running; set `data-state="send"` or `"stop"`), `model-button`, `model-dialog`, `model-search`, `model-option` (also `data-model-id`), `model-custom`, `model-custom-use`, `mode-select`, `effort-select`, `slash-popup`, `slash-item`, `attach`, `attachment`, `no-key-notice`, `pane`, `tab-files`, `tab-changes`, `tab-preview`, `tab-tasks`, `file-row`, `file-view`, `file-download`, `change-row`, `diff-add`, `diff-del`, `preview-select`, `preview-frame`, `preview-refresh`, `connect-folder`, `settings-dialog`, `set-base-url`, `set-api-key`, `key-status`, `key-remove`, `set-default-model`, `set-default-mode`, `set-theme`, `set-instructions`, `set-notify`, `delete-all`, `settings-save`, `settings-close`, `code-copy`, `compact-divider`.
