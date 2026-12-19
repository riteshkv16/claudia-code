# RKV Code: pass 2

`rkv-code.html` was tested in a browser: 36 of 40 checks pass. Make the changes below with targeted edits. Use Grep to find each place; do NOT re-read or rewrite the whole file. Keep every existing `data-testid`. Do not add external resources.

## Bugs

1. **Slash popup never appears while typing.** `slashMatches(text)` tests `t.indexOf(c.cmd) === 0`, which is backwards. It must return the commands whose name starts with the first word typed so far: typing `/` lists all 8 commands, `/he` lists only `/help`, `/mode plan` still matches `/mode`. Enter and click on an item must still run it.
2. **Diff counts one line too many.** In `diffLines` (and the approval preview that splits on `\n`), a text ending in a newline must not count an extra empty last line: `"line1\nline2\nline3\n"` is 3 lines, so a new file with that content shows `+3 -0`.
3. **Tasks tab items lack the test id.** In `paneTaskEl`, add `data-testid="task-item"` (keep `data-status`).
4. **Jump to latest** must land at the very bottom of the transcript immediately (no smooth scrolling) and then hide itself.

## Theme

Re-skin the app with this palette. **Light is the default theme**; the dark theme stays available through Settings and `/theme`. Only change CSS variables and colours; do not change layout or behaviour.

Light theme (default):
- Page background `#F3F3F5`; panels, cards, composer and dialogs `#FFFFFF`; sidebar and right pane background `#ECECEF`.
- Text `#0A0A0C`; secondary text `rgba(10, 10, 12, 0.62)`; muted text `rgba(10, 10, 12, 0.42)`.
- Hairlines `rgba(10, 10, 12, 0.09)`; stronger borders `rgba(10, 10, 12, 0.16)`.
- Accent red `#E3261C`; pressed/hover deep red `#A5130D`; soft accent wash `rgba(196, 22, 16, 0.08)`; focus ring `rgba(196, 22, 16, 0.35)`.
- Primary buttons (New session, Send, Save, Approve): `linear-gradient(180deg, #E3261C, #A5130D)` with white text. The Stop state of the send button is solid `#0A0A0C` with white text.
- User message bubble: `#0A0A0C` background with `#F3F3F5` text. Assistant messages sit directly on the page background.
- Code blocks: `#0A0A0C` background with `#F3F3F5` text, in both themes. Inline code: soft accent wash background with deep red text.
- Links and clickable file paths: `#E3261C`, underlined on hover.
- Status dots: working `#E3261C` (pulsing), waiting `#D98A00`, idle `#C9CCD3`.
- Diff colours stay green for added and red for removed, tuned to be readable on white.
- Active session row: white background with a 2px red left edge.

Dark theme:
- Page `#000000`; panels `#0A0A0C`; text `#F3F3F5`; secondary `rgba(243, 243, 245, 0.62)`; muted `rgba(243, 243, 245, 0.42)`; hairlines `rgba(255, 255, 255, 0.09)`; stronger borders `rgba(255, 255, 255, 0.16)`; same reds.

Fonts (no downloads; they are used only if installed, otherwise the fallbacks apply):
- UI and body: `'Satoshi', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif`
- Code: `'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace`

Make sure the default `theme` setting for a fresh install is `light`, and that text contrast is readable everywhere in both themes (no light text on light panels, no leftover colours from the old palette such as the old green accent on buttons).

When done, reply with a short list of what changed.
