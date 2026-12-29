# Roughdraft for macOS

A native macOS shell around the local Roughdraft server. It is a small AppKit
app that hosts the Roughdraft web UI in a `WKWebView`, so Markdown files open in
their own window with a Dock icon, menus, and Finder integration, instead of in
a browser tab.

## Why not a PWA

The web app has no manifest, so Chrome cannot install it as a PWA. Even with
one, a PWA cannot register itself as a Finder handler for `.md` files without
Chrome's file-handling support. A native wrapper covers both needs with no
change to the web app or server.

## What was added

The app itself lives in this folder. The one change outside it is the author
label (`packages/app/src/author.ts`, used by `critic-markup/index.ts`,
`api-backend.ts` and the server's review-complete route).

| File | Purpose |
| --- | --- |
| `Roughdraft.swift` | The app: window and tab per file, menus, JS dialogs, file inputs, external links opened in the default browser, calls into the repo CLI. |
| `view-options.js` | Page-side half of the View menu: one injected stylesheet driven by attributes on `<html>`. |
| `make-icon.swift` | Renders the app icon as an `.iconset` (no binary assets are committed). |
| `install-mac-app.sh` | Builds and installs `~/Applications/Roughdraft.app`. |
| `README.md` | This file. |

## How it works

- **Opening a file.** macOS delivers the file to the app (Finder Open With,
  default app, `open file.md`). The app runs
  `roughdraft open <path> --no-open --no-watch --print-url` through the repo's
  own CLI and loads the printed `http://localhost:<port>/?path=...` URL in a
  window. Opening a file that is already open focuses its window.
- **No file.** Launching the app runs `roughdraft start` and shows the home
  page.
- **Server.** The CLI starts a background server or reuses the running one.
  The app does not stop it on quit.
- **Paths.** The installer writes the repo root and the `node` path into the
  app's `Info.plist` (`RoughdraftRepoRoot`, `RoughdraftNodePath`). Move the repo
  or change Node and re-run the installer.
- **CLI output goes to a temp file, not a pipe.** `roughdraft start` leaves a
  server running that would keep a pipe open and hang the read.

## View options

All options live in the View menu, apply to every open window at once, and are
saved in the app's preferences (`defaults read com.local.roughdraft`).

| Option | Choices | Shortcut |
| --- | --- | --- |
| Page Width | Default, Wide (60rem), Wider (80%), Full Width (95%) | Cmd-1 to Cmd-4 |
| Theme | Match System, Day, Night, Paper, Sepia, Dusk | |
| Font | Sans Serif, Serif, Monospace (rich view only) | |
| Line Spacing | Compact, Normal, Relaxed | |
| Text size | Larger, Smaller, Default (11 to 28 px; code view scales with it) | Cmd-Opt-plus, Cmd-Opt-minus, Cmd-Opt-0 |
| Page zoom | Zoom Page In, Out, Actual Size (scales the whole UI) | Cmd-plus, Cmd-minus, Cmd-0 |
| Focus Mode | Dims the document toolbar until hovered, flattens the card | Cmd-Shift-F |
| Keep Window on Top | Per window, not saved | Cmd-Opt-T |
| Reset View Options | Back to the web app's defaults | |

Also added: Find, Find Next and Find Previous (Edit menu), Print, Reveal in
Finder and Copy File Path (File menu), and the window size and position are
remembered.

## Navigation between documents

A link from one Markdown file to another opens the target in a new tab, right
after the tab it came from. The source document stays open and untouched.

| Action | How | Shortcut |
| --- | --- | --- |
| Follow a link | Click the link, then the open button in the link popover | |
| Follow a link directly | Cmd-click the link (skips the popover) | |
| Open a link in a background tab | Hold Shift as well | |
| Return to the document a tab was opened from | Go, Go to Source Document; closing the tab does the same | Cmd-Opt-Up |
| Move between tabs | Go, Show Previous Tab and Show Next Tab | Cmd-Shift-[ and Cmd-Shift-] |
| See every open document | Go, Show All Tabs | Cmd-Shift-\ |
| Reopen a tab closed by mistake | File, Reopen Closed Tab (last 20) | Cmd-Shift-T |
| Back and Forward within one tab | Go menu, or a two-finger swipe | Cmd-[ and Cmd-] |
| Split a tab into its own window, or merge windows | Window menu | |

- **One tab per file.** A link to a document that is already open selects its
  tab. A tab's file is read from the page's current URL (`filePath`), not fixed
  when the tab is created.
- **Where it is decided.** `decidePolicyFor` and `createWebViewWith` in
  `Roughdraft.swift` catch any clicked or `window.open` navigation whose URL
  names a different Markdown file and hand it to `openDocument(path:from:)`.
  Other local navigation stays in the tab; external links go to the browser.
- **Anchors.** A `#heading` on the link is passed to the new tab's URL.
- **Missing target.** A link to a file that does not exist shows an alert and
  opens nothing.
- **Title bar.** The file icon in the title bar is the real file: Cmd-click it
  for the folder path, or drag it. A tab's tooltip is the full path.
- **Web app change.** Cmd-click (Ctrl-click off macOS) on a link in
  `packages/app/src/EditorContextMenu.tsx` opens it at once in a new tab. In a
  browser that is a new browser tab.

## Highlight and underline for later

In Suggesting or Editing mode, select text and use the highlighter or
underline button in the selection menu, the right-click menu, or the
shortcuts Cmd-Shift-H (highlight) and Cmd-Shift-U (underline). The same action
removes the mark again. Both show in violet, apart from comments (yellow) and
suggestions (green and red).

They are saved as CriticMarkup highlights with no comment, so other tools and
agents can read them:

| Mark | In the file |
| --- | --- |
| Highlight | `{==text==}` |
| Underline | `{==text==}{mark="underline"}` |

- **Not a request.** The workspace agent rules treat them as your emphasis:
  agents keep them in place and do not act on them.
- **Commented text can't also be marked.** Its comment already highlights it,
  and the format has no nested highlights, so the buttons are disabled there.
  Adding a comment to marked text keeps the comment and drops the mark.
- **Built in** `packages/app/src/editor-extensions.ts` (the `emphasisMark`
  mark and `toggleEmphasis` command), `critic-markup/index.ts` (reading and
  writing), `EditorContextMenu.tsx` (buttons, menu, shortcuts). Format note in
  `docs/spec/roughdraft-flavored-markdown.md`. Tests in
  `critic-emphasis.test.ts`.

## Outline and collapsible sections

- **Outline.** A small pill at the top of the comment column names the
  section you are reading. Click it for the list of headings; click a heading
  to jump there. It floats over the column, so it takes no width and does not
  move the comment cards, and it shows only where the comment column shows
  (windows at least 1,100 px wide). The list also has Collapse all and Expand
  all.
- **Pin it.** The pin button in the list keeps it open: clicks elsewhere,
  Escape and jumping no longer close it, and the choice is remembered. Pinned,
  the list is shorter (40% of the window) and still covers the comment cards
  that scroll beneath it; a selected card is drawn on top of it.
- **Collapse a section.** Hover a heading and click the chevron in the left
  margin. Option-click folds or opens every section. A folded heading ends in
  an ellipsis. Folding changes only the view, never the file, and lasts until
  the page reloads.
- **Comments in a folded section** sit next to its heading. Clicking one opens
  the section and scrolls to the commented text. Moving the cursor into a
  folded section, or jumping there from the outline, also opens it.
- **Built in** `packages/app/src/heading-folds.ts` (fold state, decorations,
  hidden-anchor measuring), `DocumentOutline.tsx`, the `header` slot of
  `DocumentReviewRail.tsx`, and the fold styles in `style.css`. Tests in
  `heading-folds.test.ts`.

## Table rows and columns

In Suggesting or Editing mode, point at a table to get two grips: one at the
left edge of the row and one above the column.

- **Drag a grip** to move the row or column; a blue line shows where it will
  land.
- **Click a grip**, or right-click a cell, to move, insert or delete. Option-Up
  and Option-Down move the row the cursor is in. Columns have no shortcut,
  because Option-Left and Option-Right move by word.
- **A row or column with comments or suggested edits** asks for a second click
  before it is deleted. Moving it takes its comments along.
- **Not tracked as suggestions.** CriticMarkup cannot express a row or column
  move, so these change the table directly, in Suggesting mode too. Cmd-Z
  undoes them.
- **The header row** stays in place, and the last column cannot be deleted: a
  Markdown table needs both.
- **Built in** `packages/app/src/table-rows.ts` (row operations and keys),
  `table-columns.ts`, `TableHandles.tsx`, `TableRowMenu.tsx`, and
  `EditorContextMenu.tsx`. Tests in `table-rows.test.ts`.
- **Right-click menu placement** was also fixed: it opened about 70 px below
  the pointer, because an animated parent offset it. It now renders at the
  page root and stays inside the window.

## Where you left off

- **Tabs.** The app saves the open documents, their order and the selected tab,
  and reopens them at the next launch. Files that no longer exist are skipped.
  Tabs from several windows come back in one window. Closing the whole window
  keeps the set; closing tabs one at a time removes each, though the last one
  stays and reopens.
- **Reading position.** Each document returns to the place you were reading,
  after a reload or a relaunch. A link to a heading goes to the heading instead,
  and scrolling while the page loads takes over. It is stored as the top block
  rather than a pixel offset, so it survives a change of width or font size.
- **Not kept:** folded sections and the Back history.
- **Built in** `macos/Roughdraft.swift` (`saveTabs`, `restoreTabs`) and
  `packages/app/src/scroll-memory.ts`, tested in `scroll-memory.test.ts`. Tab
  restore was checked with a copy of the app under another identifier (three
  tabs, quit, relaunch); reading position in a browser across a reload.

## Comment card placement

Two fixes in `packages/app/src/DocumentReviewRail.tsx` for cards that sat far
below their text and jumped when clicked:

- **Cards are short until selected.** An unselected thread shows the first
  comment, clipped to a few lines, and a reply count. Full threads (some were
  700 to 850 px tall) pushed every later card down the column, up to 1,800 px
  from its text. Selecting a card opens the whole thread.
- **The rail starts where the text starts.** Anchor positions are measured
  from the top of the editor, but the rail began at the top of the page card,
  above its padding, so every card sat about 60 px high. The rail now adds
  that measured gap.

## Many open tabs

Browsers and WebKit allow about six connections to one server, and each open
page held two live event streams (file changes, and open requests). With
three or more pages open, new pages waited for a free connection and showed a
blank window. Pages now close their streams while hidden (a background tab, a
minimised window) and reopen them when shown; the server sends the file's
current version when a stream opens, so a page catches up on changes made
while it was hidden (`packages/app/src/visible-event-source.ts`, and the
`/api/markdown-file/events` route in `packages/server/src/index.ts`). Tabs
opened before this change keep the old behaviour until reloaded (View,
Reload, Cmd-R).

## History: checkpoints, branches and diffs

For a file inside a git repository, the **History** button in the document
header (or File, Show History…, Cmd-Y) opens a panel with the file's git
history. It only reads from git: it never commits, checks out or changes files.

- **Checkpoints.** Every commit that changed the file, newest first, with
  message, author and date. Renames are followed, so commits from before a
  rename still appear. "Current file" at the top is the file on disk now, and
  is flagged when it has uncommitted changes.
- **Branches.** The branch menu lists local branches. Picking one shows the
  checkpoints for the file on that branch, without checking it out.
- **View.** Shows the file as it was at a checkpoint, rendered or as source.
  Comments and suggestions in it show as marks. From there, "Compare with
  previous" and "Compare with current" open a diff.
- **Compare.** Pick From and To (any checkpoint on the branch shown, or the
  current file). Click a checkpoint in the list to set From, Shift-click to set
  To; the arrows button swaps them. The diff is one column: removed text struck
  through in red, added text in green, and a changed paragraph shows only the
  words that changed. Unchanged runs fold to three lines of context.

How it is built:

| Part | File |
| --- | --- |
| Git reads (`git log --follow`, `git show`), run without a shell; branch names must be existing local branches and revisions must be hashes | `packages/server/src/git-history.ts` |
| Routes `GET /api/git/history` and `GET /api/git/version` | `packages/server/src/index.ts` |
| Line diff (Myers) with a word-level pass on changed paragraphs | `packages/app/src/text-diff.ts` |
| The panel | `packages/app/src/HistoryPanel.tsx` |
| History button, and `window.__roughdraftShowHistory` for the native menu | `packages/app/src/DocumentWorkspace.tsx` |

Tests: `git-history.test.ts` (7, against a temporary repository) and
`text-diff.test.ts` (9, including 300 random sequence pairs).

Limits: the latest 200 checkpoints per branch; old versions are rendered
read-only with plain marks for CriticMarkup, not in the editor; images in old
versions resolve against the current file's folder. The server must be
restarted (`roughdraft stop`, then reopen a file) after updating, because a
running server keeps its old routes.

### Author name

Roughdraft menu, Author Name…, sets the label written as `by` on your new
comments and suggested changes (default `user`). Existing feedback keeps its
label. The app passes it to the page as `window.__roughdraftAuthor`, which
`packages/app/src/author.ts` reads; in a plain browser the same module reads
the `roughdraft.author` localStorage key. Labels are reduced to letters,
digits, spaces and `. _ @ -`, at most 40 characters, and `AI` is reserved.

How it works: the app injects `view-options.js` at document start and calls
`window.__roughdraftApplyViewOptions(options)` on load and on every change. The
script only sets attributes and CSS variables on `<html>`; its stylesheet
overrides the web app's layout and colours through selectors such as
`.review-layout-grid`, `.review-layout-main` and `.document-page-main .tiptap`.
Day and Night switch the window's appearance, which the web app already follows
through `prefers-color-scheme`. Paper, Sepia and Dusk add a tint on top.

Because the selectors target the web app's current class names, a change to
those names upstream can silently disable an option. "Full Width (95%)" is 95%
of the window minus the web app's own side padding, and less when a comment
rail is showing.

## Install

Requirements: macOS 12+, Xcode command line tools (`swiftc`, `iconutil`), Node,
and a built checkout.

```bash
pnpm install --frozen-lockfile   # use --ignore-scripts if newer pnpm blocks esbuild/msw builds
pnpm build
macos/install-mac-app.sh         # optional argument: destination .app path
```

The installer compiles the app, builds the icon, writes `Info.plist` and an
ad-hoc code signature, and registers the app with Launch Services.

## What the install changes on a Mac

- Creates `~/Applications/Roughdraft.app` (re-running replaces it).
- Registers the app as a Markdown handler (`.md`, `.markdown`, `.mdown`,
  `.mkd`; type `net.daringfireball.markdown`, bundle id `com.local.roughdraft`).
  It does not change your default app by itself. To make it the default, use
  Finder's Get Info, Open With, Change All, or
  `NSWorkspace.setDefaultApplication`.
- To undo the default: pick another app the same way in Finder. To uninstall:
  quit the app and delete `~/Applications/Roughdraft.app`.

## Known limits

- Rendering and the open-file flow were checked by launching the app and
  listing its windows, not by screenshot.
- The view-options stylesheet was checked against the live page in a browser
  (width, theme, font, size, spacing). The menu items themselves were not
  clicked in an automated test.
- Unsigned (ad-hoc signed) and built for the host architecture only.
- Link navigation was checked with a scratch build that triggers the link
  popover and a Cmd-click by script: the target opened as a second tab, and a
  link back selected the existing tab. The Go and Window menu items, Shift for
  a background tab, the return to the source tab on close, and anchor scrolling
  were not exercised.
- Highlight and underline were checked in a browser: existing marks render,
  the selection-menu button and Cmd-Shift-U add marks, and the saved file has
  the right markup. Removing a mark and the disabled state on commented text
  were not exercised in the browser.
- Existing upstream behaviour, not from these changes: saving drops the blank
  line after a heading and adds a stray indented line inside some lists.
- History was checked in a browser on a scratch repository (rename, second
  branch, uncommitted edit): viewing, both compare buttons, From and To,
  branch switching and the word-level diff. The native File, Show History item
  was not clicked; the page hook it calls was.
- Files always open as tabs of the front window; use Window, Move Tab to New
  Window for a separate window.
- Table rows, columns and outline pinning were checked in a browser: drag, click menu,
  delete with a comment, undo, Option-Up, right-click and a pin surviving a
  reload. Dragging in a table tall enough to scroll, and the native app, were
  not exercised.
- Card placement, the outline and folding were checked in a browser at
  1,180 x 852 on a long reviewed document: cards line up with their text, an
  outline jump lands on the heading, a comment in a folded section sits at
  the heading and opens it when clicked. They were not checked in the native
  app with the view options applied.
- The many-tabs fix was checked in the native app: with nine tabs open, a new
  tab loaded and the app held six connections, four of them from two tabs
  still running the old page code. Upstream bug left as is: `findCommentRange`
  in `PageCard.tsx` never looks inside paragraphs, so clicking a comment card
  does not select its text.
