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
- Files always open as tabs of the front window; use Window, Move Tab to New
  Window for a separate window.
