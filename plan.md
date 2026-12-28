# Logbuch – Plan

Started on 2026-12-08. This file holds the goal, decisions and plan. A `README.md` for the repo comes later.

## Goal
An editor of my own for Markdown, code files, PDF and LaTeX. Open source and public.

Why build my own:
- I'm not happy with today's Markdown PDF export and Markdown preview
- Learning: I want to practise building and shipping one program for all platforms (Linux, Windows, Android)

What sets it apart: simple Markdown editors built with Tauri and CodeMirror already exist (e.g. Sheaf, Kladde). What's new is the combination of:
- **Export via Typst templates** (letter, university submission, …)
- **Academic features:** citations, comments, suggested changes, LaTeX
- **Code files**
- **Android**

In short: "Overleaf for Markdown, offline, powered by Typst".

## Principles
- **Not overloaded:** a clean interface. Features are reached through the command palette (Ctrl+Shift+P) and `/` commands, not through many buttons and menus
- **Plain files, no hidden database:** content, settings and templates are ordinary files. Indexes (search, backlinks) are only a cache and can be rebuilt at any time
- **Clean Markdown:** the file always stays readable and works in other programs too. No syntax of our own; adopt existing conventions instead (CommonMark/GFM, Pandoc Markdown, CriticMarkup)
- **Security from day one:** the app can read and write files, so an untrusted `.md` must never be able to run code. Filter HTML in Markdown, run Mermaid in its secure mode. Typst is sandboxed by itself
- **Ready for translation:** the UI starts in English. All UI strings live in their own file from the start, so more languages can be added later
- **Core and UI kept separate** (see Architecture)

## Decisions
| What | Decision | Why |
|---|---|---|
| Program name | Logbuch | German for a ship's log, the book everything on board is written down in. Other small projects use the name too, that's fine |
| App ID | `de.argimlas.logbuch` | App data and Android updates depend on it, so it must not change after the first install |
| Language | English everywhere (files, docs, code, comments, commits, issues) | Public open source project, so others can contribute |
| App framework | Tauri 2 | One codebase for Linux, Windows, macOS, Android and iOS. Small apps, because Tauri uses the system's webview |
| Core | Rust | Fast. Typst is written in Rust and can be embedded directly as a library. The same core can later also run as a server |
| UI | TypeScript + CodeMirror 6 | The web has the best ready-made building blocks for editing, Markdown and highlighting. Native Rust UIs (Slint, egui) lack a usable editor text widget, and GPUI (Zed) does not run on Android |
| PDF export | Typst, embedded in the app | Tauri has no PDF printing of its own, and every webview prints differently. With Typst the PDF looks the same everywhere, and neither TeX Live nor Pandoc is needed. Works on Android too |
| Markdown to Typst | Typst package `cmarker` (for now) | Converts CommonMark to Typst, supports tables and figure captions. Custom mappings are possible |
| Export templates | one `.typ` file per template, in a global folder plus per project | Same idea as Quarto and Zettlr. The university template is needed everywhere, a course-specific one only in its project |
| Document data | YAML front matter at the top of the file | Name, group, date, template. The editor also shows it as a form |
| Comments | CriticMarkup in the file (`{==text==}{>>comment<<}`) | Comments survive file sync and edits in other programs. The editor shows them as bubbles in the margin. Export leaves them out of the PDF; the file itself stays unchanged |
| Captions | Pandoc syntax: a lone image `![Caption](img.png){#fig:id}` becomes a figure, `: Caption {#tbl:id}` before or after a table is its caption. References as `[@fig:id]` | Same as Pandoc, Quarto and Zettlr, with labels like pandoc-crossref. Reads cleanly, unlike HTML `<figure>`. On GitHub the caption shows as alt text or a plain paragraph. Bare `@fig:id` (pandoc-crossref) can be added later as one more conversion step in the core |
| Links between files | standard Markdown links `[text](file.md)` | Work everywhere (Zed, GitHub, PDF), unlike `[[file]]` |
| Desktop app or web | desktop app first | The files are local. Works offline and needs no server that would have to be secured |
| Sync | none of our own | The files are plain files, so any file sync tool works. A custom sync would be hard (conflicts, deletes, renames) |
| Settings | as a file (`settings.json`) | Can be synced like any other file, and read and edited by hand |
| Open source | yes, public | So others can use it and contribute |
| License | AGPL-3.0-or-later, see [LICENSE](LICENSE) | Everyone may use it, but modified versions must stay open source, even if they are only offered as a web service (matters for server mode). Selling is allowed, since a ban on commercial use would not be open source. While I'm the only author, the license can still be changed |

## Architecture
The program follows the **sync model**: every device has its own copy of the files, and a file sync tool of your choice keeps them in sync. The editor only works on local files.

A **server mode** should be easy to add later. In that mode the core and the files live on a server, and a browser or phone connects to it. That's why there are two separate parts from the start:

- **Core (Rust):** read, write and list files, notice external changes, Typst export, templates, search, later language servers (LSP) and LaTeX builds. It offers a small, clearly defined interface
- **UI (TypeScript):** talks to the core only through that interface, never directly to Tauri or the file system

The folders in the repo follow this split:

| Folder | What | Rules |
|---|---|---|
| `core/` | Rust library: lists, reads, writes and watches files | Doesn't know Tauri. Works on one opened folder and refuses every path that leads outside, also through `..` and links |
| `app/` | Tauri shell | Thin: only passes calls on to the core, shows the folder dialog and opens web links in the browser. The dialog runs here and not in the UI, so the UI can't open a folder nobody picked. Links go through a command of our own that only takes `http(s)` and `mailto`, so the UI can't open files or start programs |
| `ui/` | TypeScript + CodeMirror 6 | `src/core.ts` defines the interface to the core. `src/tauri.ts` is the only file that knows Tauri, server mode gets a second one like it. `test/` holds tests for `bun test` |

| Mode | Core runs | Connection |
|---|---|---|
| Desktop app (now) | inside the app | Tauri commands |
| Server (later) | as a service on a server | HTTP or WebSocket, encrypted, with login |

Server mode only adds a second kind of connection. Core and UI stay as they are. That's why the core stays in Rust rather than Go; otherwise it would have to be written twice.

Consequences:
- **Mermaid in export:** Typst can't render Mermaid. The UI draws the diagram as SVG and passes it to the export. In server mode the browser has to do this
- **LaTeX and language servers** need external programs (texlab, latexmk, TeX Live). That only works on desktop. On Android it could later work via server mode
- **External changes** (file sync, other programs): the core notices them immediately and only tells the UI in which folders something changed, so the message fits any connection. If there's nothing unsaved, the editor reloads the file. If both sides changed, it shows the differences and lets me decide place by place; nothing is merged automatically. Conflict files, which file sync tools put next to a file that was changed on two devices, are marked in the file tree and merged in the same view. So far that is the naming of Syncthing (`.sync-conflict-…`)

## Features

### Stage 1: first version (Linux only)
- Project folder as a file tree. Folders like `.git` and `node_modules` are shown but skipped by search and indexing; `.gitignore` is respected
- Open and save Markdown, autosave
- Pick up external changes live, compare and merge them if both sides changed, also conflict files (see Architecture). Changed images are reloaded in the preview
- Write in the preview like in Obsidian: everything not under the cursor is shown rendered. This includes clicking task list checkboxes (`- [ ]`) in the preview, which writes `[x]` into the file
- Views: Source, Preview, and Split with source and preview side by side, both editable, scrolling locked together or free. Ctrl+E switches between Source and Preview and keeps the cursor in place
- Images are shown in the preview. Only local files are loaded; remote images show a placeholder, so an untrusted file can't report to a server that it was opened
- Tables
  - In the source view the `|` line up cleanly. They are realigned after every change
  - In the source view tables don't wrap but scroll horizontally. Prose keeps wrapping
  - You can type directly in the rendered table; changes go back into the Markdown
- Links between files: clickable, file names are suggested when typing `](`
- PDF export with one Typst template (university submission: name, group, page numbers), using data from the YAML front matter
- Zoom with Ctrl+Plus/Minus and Ctrl+mouse wheel
- Detect and keep Windows line endings (CRLF), also in files that mix them
- The principles above apply from the start: security, UI strings in their own file, settings as a file

### Stage 2: everyday use
- Tabs and split view, restore open tabs after restart
- Quick file search (Ctrl+P), command palette (Ctrl+Shift+P), find and replace across the project
- `/` commands (`/table`, `/image`, …)
- Outline in a sidebar
- Word and character count
- Math `$…$` (preview via KaTeX, export via Typst)
- Mermaid diagrams in preview and export
- Insert images (from the clipboard into a folder)
- Footnotes
- Auto-close brackets, German quotation marks „…“
- Comments with CriticMarkup, shown as bubbles in the margin
- YAML front matter as a form, templates for new files (e.g. "new submission")
- More export templates (letter, …), template folders global and per project
- Numbered headings, table of contents in the export (via the template)
- Citations and bibliography from `.bib` files (e.g. from Zotero)
- Spell checking German/English, local only (Hunspell) or via a self-hosted LanguageTool, no third-party service
- Version history in the editor: compare and restore versions
- Code files with syntax highlighting and code editor basics (multiple cursors, folding, line numbers, go to line)
- Dark mode
- Build and ship for Android and Windows (signing, packages)

### Stage 3: later
- Backlinks (which files link here), link preview on hover, update links on rename
- Accept and reject suggested changes (`{++new++}`, `{--gone--}`)
- Comments as margin notes in the PDF, as a template option (for proofreading)
- Language servers (LSP) for code and LaTeX (texlab): autocompletion and diagnostics
- Build LaTeX on save (latexmk)
- PDF viewer with jump to the matching place in the source (SyncTeX)
- Live PDF preview next to the text
- Edit CSV as a table, embed other files (CSV as a table, code file as a block)
- Slides from Markdown (via Typst)
- Style check (filler words, readability)
- Bookmarks and favourites
- Vim keys, themes
- More export formats (Word, HTML)
- More UI languages
- Automatic updates (Tauri updater)
- Server mode (see Architecture)

## Non-goals
These are deliberately not planned:
- **Real-time collaboration** (like Google Docs). Possible later via server mode and Yjs (a CRDT with a ready-made CodeMirror binding), but it would be a big rework of the editing layer
- **Annotating and marking up PDFs.** Maybe someday, but it's a large project of its own
- **Git inside the editor.** Other tools cover that
- **AI inside the editor**
- **Third-party plugins.** Templates as files are enough as an extension point
- **Graph view, canvas, daily notes, Pomodoro**
- **Focus and typewriter mode.** Would overload the interface
- **A sync or Markdown syntax of our own** (see Principles)

## Open questions
- **Website:** possibly one for the program

## Risks
- **Tables scroll horizontally while prose wraps:** solved, see `ui/src/tableScroll.ts` (2026-12-10, tested in Chromium and WebKitGTK). Every table line scrolls on its own, the offsets are kept in sync, with one shared scrollbar under each table. Needed: `min-width: 0` on the content (else the widest line stops prose from wrapping), short lines padded to the widest, our own Home/End inside tables, our own Shift+wheel (WebKit's wheel step is tiny on a 22px high scroller). Limits: uses the browser's native selection instead of CodeMirror's `drawSelection`, so multiple cursors are not shown (matters for code files in stage 2); the whole document is scanned for tables on every change; height estimates for off-screen table lines assume wrapping
- **Aligning tables in the file:** solved, see `ui/src/tableAlign.ts` (2026-12-10, tested in Chromium, WebKitGTK and Firefox). Realigns on every user edit, only the table being edited, never on open. The alignment is appended to the same transaction, so one undo reverts typing and alignment together. Only the whitespace and dashes between cell contents change, so the cursor stays put. Respects `:--`, `--:`, `:-:`, adds missing outer pipes and missing cells, keeps `\|`. Emoji and CJK count as two columns. Open: CJK characters are drawn slightly narrower than two columns in the current font, so their `|` are a few pixels off in the editor (the file itself is right). Fix later with an editor font that has CJK glyphs at exactly double width, or by forcing wide characters to `2ch`. IME composition (Android) skips realignment, untested.
- **Mixed line endings:** solved, see `core/src/text.rs` (2026-12-28). The UI only ever gets lines that end with `\n`. A `\r` left in the text would be an ordinary character for the editor: the cursor can stand behind it, and the parser sees no table when it follows a `|`. When a file that mixes `\n` and `\r\n` is saved, the core compares the text line by line with the file on disk (crate `similar`): lines that are also there keep their ending, changed lines take over that of the line they replace, new lines that of the line above. Limit: where many lines in a row were changed or moved, one of them may end up with the ending of its neighbour, and of equal lines in a row it can't tell which one was deleted. The text itself is never affected
- **External changes:** solved, see `core/src/watch.rs` and `ui/src/main.ts` (2026-12-28, tested in WebKitGTK). Uses the crate `notify`. Only the folders on the screen are watched, without their subfolders: the unfolded ones and those the open file and the images shown from it are in. That keeps `.git` and `node_modules` out, because the number of watches is limited on Linux. The folder is watched and not the file, because many programs write a new file and rename it, and a watch on the old one would be lost. Messages are collected until it is quiet for 0.2 s, 1 s at most. They are only a hint to look: what counts is the version on disk, so our own saves and repeated messages do nothing. A file that is missing or empty is read again after 0.5 s, because some programs empty or delete it before they write. Everything is also checked when the window gets the focus and before saving, which covers drives and systems without messages. Reloading only replaces what differs (`diff` of `@codemirror/merge`), so cursor, scroll position, undo history and an open table cell stay. It is one undo step, so nothing is lost by it. If there are unsaved changes, nothing is loaded or saved until I decide. A deleted file stays open as unsaved, saving creates it again but never replaces a file that turned up meanwhile. Pitfalls found: CodeMirror forgets the scroll position if a second change comes before it has measured the first, and when the text gets much shorter, so it is restored with `scrollSnapshot`; a table cell only knows its row and column, so it is closed and opened again where its text went. Images are reloaded too, see `ui/src/images.ts`: the core makes a version from size and modification time, so a message costs one look per image and only changed ones are read. The old image stays until the new one has loaded, and a missing or broken one gets the same 0.5 s, so nothing flickers. A changed image that is scrolled away is only read when it is shown again. The folders above an image are watched as well, else it would go unnoticed when its folder appears. Limits: an image that is written with pauses can be half there for a moment; if a line or table with images starts above the visible area and gets taller, the text below it moves down; a rename is treated like deleting, the editor doesn't follow it; changes in folded folders show when they are unfolded; if the open file or an image is a link, changes to its target in another folder are only noticed on focus; watching is only tested on Linux
- **Comparing and merging:** solved, see `ui/src/compare.ts` (2026-12-28, tested in WebKitGTK). One column (`unifiedMergeView` of `@codemirror/merge`), because two don't fit on a phone. The document is the result and starts as my text, the "original" is the other one, and a place is decided once both are the same there: mine, theirs, or both below each other. Saving needs every place decided, so no change of the other side gets lost unseen. For the open file each place says who changed it, because the last common version is known; for conflict files it isn't. There is no typing in the view, since every edit would be a new place to decide. Saving also puts the result into the editor, as one undo step. If one of the files changes meanwhile, the comparison starts over: carrying decisions over to another text could mix up something nobody wrote. If one disappears, it closes and the text in the editor stays. A conflict file is only deleted on request, after the result is saved, and only if it still has the version that was compared. It is deleted for good: a trash needs real paths, which would go around the folder limit, a server has none, and the common crate `trash` is no longer maintained. Pitfalls found: `@codemirror/merge` 6.13.0 can miss lines that were added or removed next to blank ones, so it gets the differences in a form that avoids that (`lineDifferences`, tested with all short and many random texts); accepting a chunk only changes the "original", so undo needs `invertedEffects`; `readOnly` would switch off undo too, so a `changeFilter` blocks typing. Limits: a table whose column widths changed is one single place, and "both" gives two tables; if the file a conflict file belongs to is gone, there is only a notice; only Markdown files can be merged; between checking the version and deleting there is a tiny gap in which another program could write, the same as when saving; folded lines can only be unfolded with the mouse
- **cmarker:** good enough for stage 1, see `prototypes/typst-export/` (2026-12-10). Works: YAML front matter (`render-with-metadata`), footnotes, pipe tables with alignment and `\|`, task lists, code highlighting, smart quotes, references `[@label]` (need numbered headings). Captions only work via HTML `<figure id="…">` with `<figcaption>`, so the core turns Pandoc captions into that before export (`src/captions.rs`, see Decisions). Table captions are set above the table. CriticMarkup is not known to cmarker, so the core strips comments before export (`src/critic.rs`, skips code). Both steps find their places with `pulldown-cmark`. Security: `raw-typst` is on by default and lets a `.md` run Typst code, e.g. `read()` files into the PDF, so our template turns it off. Unknown HTML tags are dropped but their content is printed, so the template drops `<script>` and `<style>` entirely. Open: errors point at the template, not at the Markdown line; inline images are set on a line of their own
- **Which Markdown conventions exactly:** read up on Pandoc extensions and pick
- **Embedding Typst:** solved with `typst-as-lib` 0.18 and Typst 0.15.1, see `prototypes/typst-export/` (2026-12-10). About 60 lines of Rust. `typst`, `typst-layout` and `typst-pdf` are needed as direct dependencies and must stay on the same version as `typst-as-lib` uses. Packages like cmarker are bundled in `packages/preview/…` and resolved locally (`local_package_root`), so export needs no network. Fonts are the ones embedded in Typst (Libertinus Serif, New Computer Modern, DejaVu Sans Mono), system fonts off, so the PDF is the same everywhere. Export of the sample takes 0.11 s. Costs: the stripped binary is 50 MB (about 10 MB of it fonts), a clean release build takes 2.5 min and the build folder 4.6 GB. An own `World` only pays off if we need something `typst-as-lib` lacks
- **Android build:** needs the Android SDK and NDK, several GB of disk space
- **Write in the preview:** solved, see `ui/src/views.ts`, `livePreview.ts` and `tableWidget.ts` (2026-12-15, tested in WebKitGTK and Firefox, Chromium not yet; in the app since 2026-12-28). Source and preview are two CodeMirror views on one document, changes are forwarded between them (pattern from https://codemirror.net/examples/split/), the source view owns the one undo history. Table alignment skips forwarded changes, else both views would realign and drift apart. Scroll lock maps by document position, not pixels. The preview hides marks with replace decorations that are also atomic ranges: block marks (`#`, `>`, `-`) come back for the cursor's line, inline marks for the element at the cursor, nothing while the view has no focus. Task checkboxes are widgets. Links to Markdown files, websites and mail addresses (only `http(s)` and `mailto`) open with a click in the preview and Ctrl+click in the source, the real target shows on hover. Images (PNG, JPEG, GIF, WebP, SVG, up to 20 MB) are read by the core, so its folder limit applies to them too, and shown from `blob:` addresses, see `ui/src/images.ts`. That is all the CSP allows, so remote images can't load. Each image is only read again after it changed (see External changes); if there is none, a box says why. SVG is safe in `<img>`: no scripts run and nothing is loaded from it. Tables are a block widget from a state field with an HTML table that scrolls horizontally, cells rendered from the syntax tree with `textContent` only. The clicked cell gets a nested CodeMirror editor; its whole text is kept equal to the document's cell (smallest diff) instead of replaying each change, because alignment swallows spaces. A typed `|` becomes `\|`, newlines become spaces. Navigate and edit modes like LibreOffice Calc: arrows jump between cells until you type, click or press F2. Pitfalls found: keys a cell editor doesn't handle at its edges reach the browser, which moves the caret out of the cell into the document, so they must be caught; vertical cursor motion skips block widgets, so entering a table needs its own keys; CodeMirror focuses without scrolling, so the cell is scrolled into view; visible ranges are split around block widgets; page CSS for `.cm-editor` also hits nested editors; Markdown reads a line right below a table as one more row, so text typed there gets a blank line in front; a browser can't place the cursor behind a widget at the very end of the document, so there the last table row stays an empty-looking line; a link decoration only goes around an image if it is inclusive. The parser makes a link of every `[text]` in brackets, but only the ones with a definition `[ref]: target` are treated as one, everything else is shown as it is written, see `ui/src/references.ts`. For that the whole document is parsed when it is opened, because definitions are often at its end (0.25 s for 1 MB, a few ms after a change). `[^1]` is never a link, that is a footnote. Limits: a link with other brackets in its text, like `[[1]](https://…)`, is not recognised, because the parser takes the inner ones for the link; no buttons to add rows or columns (a `|` typed right below a table starts a new row); no selection across cells; the whole document is re-parsed for tables on every change; Chromium, Android and IME untested
- **Writing in the preview on a phone:** the Android keyboard (Gboard, autocorrect) sometimes behaves oddly in webviews. Test early
- **Try first (optional):** Quarto with a Typst letter template, to see whether the template approach fits

## Sources
- Tauri 2: https://v2.tauri.app/start/
- Tauri has no print API, Android only via a custom plugin: https://github.com/Hansespinosa2/elef/pull/189, https://github.com/tauri-apps/tauri/issues/12284
- cmarker: https://typst.app/universe/package/cmarker
- Typst as a library: https://github.com/Relacibo/typst-as-lib
- Zettlr export profiles: https://docs.zettlr.com/en/export/custom-templates.html
- Quarto Typst formats: https://quarto.org/docs/output-formats/typst-custom.html
- Slint has no editor text widget: https://github.com/slint-ui/slint/discussions/10563
- Rust GUI comparison: https://gpui-kit.com/docs/comparison/
- LaTeX in Zed (texlab, latexmk): https://github.com/rzukic/zed-latex/wiki/Build-Document, https://github.com/latex-lsp/texlab/wiki/Configuration
- CriticMarkup: https://criticmarkup.com
- License: https://www.gnu.org/licenses/agpl-3.0.html, https://opensource.org/osd
- Feature comparison: https://obsidian.md/help/plugins, https://docs.zettlr.com/en/, https://support.typora.io/, https://docs.overleaf.com/collaborating/track-changes, https://ia.net/writer
- Similar projects: https://github.com/SiliconZero-AI/sheaf, https://github.com/LukasDoubleU/Kladde
