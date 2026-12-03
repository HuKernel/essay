## 0.9.130 - 2026-12-03

- **Storage Crypto Key Caching**: Added an LRU-bounded, SHA-256-indexed session key cache (`clearStorageKeyCache` on lock/PIN change/quit) in `src/main/security.ts`, avoiding repeated synchronous `scryptSync(N=2^18)` derivations across reads/writes when storage encryption is enabled.
- **Cold Start & Persistence Optimization**: Separated fast path setup (`prepareStoragePaths`) so window creation runs in parallel with single-flight SQLite WASM initialization, optimized `syncJsonNotesToDatabase` to inspect only missing or recently modified shadow JSONs (`mtimeMs` vs `suiji.db`), removed unconditional `suiji.db` rewrites on clean startups, switched internal shadow JSONs to compact serialization, and added an in-memory `lastNoteBackupAt` cooldown cache in `backupExistingNoteIfStale`.
- **Lean Auto-Save Payload**: Eliminated redundant `editor.getHTML()` DOM serialization on every 650ms auto-save in `saveActive` and updated `purgeBlankNotes` to match `"image"` nodes in `content_json`.
- **Single-Editor Reuse & Hover/Transaction Throttling**: Reused a single Tiptap `Editor` instance across note switches by resetting `EditorState.create` (clearing undo history and plugin state cleanly), coalesced block hover tracking in `EditorArea` with `requestAnimationFrame` + same-target short-circuiting, and skipped 23-check `refreshEditorUi` scans on metadata-only transactions.
- **On-Demand KaTeX Lazy Loading**: Removed eager `katex` JS and CSS preloads from `main.tsx` / `math-extension.tsx`, dynamically importing `katex` + `katex.min.css` (`~525 kB` JS + styles) only when a document actually renders a math node.
- **Renderer Memoization & Lookups**: Wrapped `WorkspaceHome`, `DocumentListPage`, `TabBar`, `Sidebar`, `InfoPanel`, and `FormatPanel` in `React.memo`, memoized `WorkspaceHome` metrics, introduced O(1) `notesById` lookup, stabilized `allTags`/`allFolders`/`tabItems` via primitive keys, and pinned IPC listener subscriptions to refs.

## 0.9.129 - 2026-12-02

- **Collapsible Block Floating Menu Fix**: Portaled `.collapsible-block-menu` to `.app-shell` (`position: fixed; z-index: 260;`) with viewport-aware positioning (`computeCollapsibleMenuPosition`) that flips above the trigger (`data-placement="top"`) near the bottom edge and dismisses on scroll out of view, preventing clipping by outer `.collapsible-block-content` (`overflow: hidden`) and stacking occlusion from nested or sibling collapsible blocks.

## 0.9.128 - 2026-12-02

- **Optional Uninstall Cache & Data Cleanup**: Added an interactive NSIS uninstall option page (`assets/installer.nsh`) with an unchecked-by-default checkbox allowing users to explicitly remove local app caches (`AppData`, Chromium caches, `LocalAppData\suiji-updater`), settings, startup registry entries, and note data on manual uninstall (safely skipped during app updates and silent installs; custom `dataRoot` folders only delete Suiji's managed `notes`, `backups`, `attachments`, `suiji.db*`, and `settings.json` without touching external files).

## 0.9.127 - 2026-12-02

- **Themed About Modal (`AboutModal`)**: Replaced the unstyled native OS `dialog.showMessageBox` in「关于随记」with a themed, glassmorphic React `AboutModal` featuring the Suiji logo SVG, version badge, core privacy/local-first/editor highlights, built-in update check/download/restart controls, quick Shortcuts & GitHub links, Help-menu IPC dispatch (`menu:about`), `Esc` key dismissal, and `app:version` query.

## 0.9.126 - 2026-12-02

- **GitHub Releases In-App Auto-Update & Notifications**: Integrated `electron-updater` targeting `HuKernel/essay` GitHub Releases (`package.json` `publish` config + repository metadata), adding silent background startup update checks (configurable via Settings「自动检查更新」), Help menu「检查更新...」trigger, tray desktop notifications when hidden, TopBar update status pill, floating `UpdateBanner` with release notes and live download progress, Settings version/update controls, safe dirty-note/DB flush before `quitAndInstall`, and graceful GitHub Release download fallback for Portable / unpackaged environments.

## 0.9.125 - 2026-12-02

- **Collapsible Block Rebuild (Notion / Feishu Style)**: Redesigned `collapsibleBlock` from the ground up into a standard rich-text toggle container. Pressing `Enter` inside the collapsible body now creates normal paragraphs and continues lists/code blocks instead of forcing nested collapsible blocks, while pressing `Enter` twice on a trailing empty paragraph (or `Ctrl+Enter`) cleanly exits back outside the block.
- **Improved Toggle Ergonomics & Visuals**: Newly inserted collapsible blocks default to open with an initial editable body paragraph and support `>>> ` + space quick creation, selection-to-title wrapping, `Enter` mid-title split or empty-title unwrap, non-destructive `Backspace` unwrap, `ArrowDown` escape past closed blocks, `Ctrl+Shift+Enter` open/close toggle, `取消折叠` / `展开/收起` menu actions (both block `...` and editor context menu), and a borderless minimal disclosure visual style aligned to the chevron guide line.

## 0.9.124 - 2026-12-02

- **Unified Tab Workflow & Context Menu**: Unified「新记录」/ `Ctrl+N` with「新建标签页」/ `Ctrl+T` so creating a record always opens in a new tab preserving the active document; added a right-click tab context menu（关闭标签页、关闭其他标签页、关闭左侧所有标签页、关闭右侧所有标签页、新建标签页）and middle-click close.
- **Isolated Tab Closing & Deduplication**: Added `computeRemainingTabs` / `dedupeTabs` so closing any tab (including middle-click or bulk left/right/other close) cleanly preserves all surviving tabs and active editor state without duplicate tabs or accidental blank-note purging on active-tab edits.

## 0.9.123 - 2026-12-02

- **Tab Bar Placement & Sync**: Moved `TabBar` out of the root `.app-shell` grid (where missing grid coordinates pushed it to row 3 col 1 at the bottom-left below the Sidebar) into `.workspace` right under the breadcrumb `TopBar`; kept open blank multi-tabs in `notes` / "全部记录" until closed, cleared stale folder/tag filters when switching to "全部记录", returned to reader view when selecting a tab, inherited active folder / `active` view on `openNewTab`, and pruned deleted/purged notes from open tabs.
- **Collapsible Block Visual Polish**: Replaced the curved one-sided `border-left` hook (`border-radius: 18px`) and hover vertical jump (`translateY(-1px)`) on `.collapsible-block` with a cohesive rounded container, hover-reveal drag handle and action trigger, aligned header chevron + title + straight body indentation guide line, and aligned empty-body insert prompt.

## 0.9.122 - 2026-12-02

- **Search & Find**: Added CJK/substring search fallback with matched snippets (`notes:search-hits`), eliminated the N+1 metadata query in `listNoteSummaries`, fixed dead return in `readNote` and dialog title encoding, and upgraded in-note find to match text across inline formatting marks and auto-expand collapsed blocks during navigation.
- **Export, Markdown & Storage Cleanup**: Completed HTML/PDF exports (`textAlign`, `pageBreak`, `blockGroup`, `pageLink`, `blockRef`, callout variants, async SVG asset inlining), added Markdown round-trip support for `==highlight==`, `<u>underline</u>`, `> [!CALLOUT]`, and `<!-- pagebreak -->`, added storage stats & grace-window orphan attachment cleanup (`notes:storage-stats`, `notes:cleanup-assets`) honoring `cover_asset` references, and added one-click Empty Trash (`notes:empty-trash`).
- **Backlinks, List Performance, Palette & Accessibility**: Added an incremental `note_links` SQLite index and targeted SQL queries for backlinks, batch exports, expired trash cleanup, and tag renaming; added progressive 60-item list rendering in `DocumentListPage`; added fuzzy/pinyin-initial matching and extra commands to the Command Palette; implemented modal focus trapping with focus restoration (`useDialogFocus`) and unified shortcut definitions (`src/shared/shortcuts.ts`).
- **Architecture & Bundling**: Fixed global `keydown` listener re-binding via `useWindowKeybindings`, extracted `useSettingsAndBackup` and main-process `storage-maintenance`, lazy-loaded overlay modals, and isolated KaTeX/highlight bundles in Vite `manualChunks`.

## 0.9.121 - 2026-12-02

- Fixed code-block language selector and header buttons bubbling clicks to the editor wrapper (which triggered `focus()` + `scrollIntoView` back to the bottom of the document), replaced the fixed backdrop with an outside-mousedown listener, raised `.code-block-header` stacking above `<pre>`, and guarded `.editor-wrap` `onClick` against interactive controls.

## 0.9.120 - 2026-12-02

- Preserved editor focus when toggling the top-bar Format panel and stopped click propagation on collapsible-block and code-block fold toggles so toggling doesn't jump scroll to the end.

## 0.9.119 - 2026-12-02

- Restored live table row-height dragging during mousemove and added a `.table-cell-scroll` container inside table cells so rows can shrink below tall cell text with clean per-cell vertical scrolling.
- Fixed code block body rendering as `<div>` instead of `<pre>` (missing `as="pre"` on `NodeViewContent`), restoring the dark code block background below the header bar, and added a collapse/expand toggle that auto-collapses code blocks over 20 lines on load.

## 0.9.118 - 2026-12-02

- Smoothed table row height dragging by previewing DOM height during mousemove and committing a single undo step on mouseup, and added double-clicking a row's bottom border to reset its height to auto-fit content.

## 0.9.117 - 2026-12-02

- Fixed table column resizing and cell-selection plugins being dropped when `TableGuardExtension` overrode `addProseMirrorPlugins()`, restoring drag-to-resize column borders (`handleWidth: 6`, `cellMinWidth: 60`).

## 0.9.116 - 2026-12-02

- Table polish and ergonomics: unified table framing with rounded `.tableWrapper` + `border-style: hidden` inner grid, added dark-theme contrast blending via `--cell-bg`, added an 8×10 hover size picker and header-row toggle in the table builder, grouped format-panel table actions with icons, scoped right-click text alignment to active `CellSelection` ranges, and exported semantic `<colgroup>` and `<thead>` markup in HTML exports.

## 0.9.115 - 2026-11-22

- Security and dependency pass: patched vulnerable runtime dependencies, upgraded the editor stack to Tiptap 3.35 and KaTeX 0.19, rendered Mermaid diagrams in strict mode, and sanitized callout attributes in HTML exports.
- Data-safety pass: data-folder migration now includes attachments, storage encryption reconfiguration is backup/recovery protected, encrypted note and batch exports carry referenced attachments, saves retry transient Windows file locks, and close/quit waits for the renderer to flush unsaved edits.
- Table and editor fixes: inserted cells default to paragraphs, legacy generated collapsible-cell data is repaired, table deletion keeps an editable boundary, clicks outside a table land after it, tables share the body-text width, each note rebuilds its editor state to avoid stale-selection crashes, and autosave no longer moves the caret to the document end.
- Performance and maintenance improvements: note lists lazy-load content, task and backlink queries avoid full-note scans, image insertion no longer restarts the in-memory database, version-history retention is per note, purge operations clean metadata rows, debug logging is opt-in in packaged builds, and Vitest runs single-worker for reliable local Windows checks.

## 0.9.114 - 2026-11-19

- Fixed table context-menu row and column operations to act on the cell that was right-clicked instead of always resetting to the table's first cell. The custom table builder entry is now labeled more clearly and explains that a new table can only be inserted when the cursor is outside an existing table.

## 0.9.113 - 2026-11-19

- Expanded table editing: rows can be resized by dragging their bottom border, new tables support custom row and column counts, the first column can be toggled as a header column, and cells support six safe background colors with a clear action. Cell backgrounds and first-column headers are preserved in JSON, HTML, and PDF exports; Markdown and TXT retain text and basic table structure without visual styling.

## 0.9.112 - 2026-11-18

- Fixed duplicated titles in exported HTML, PDF, Markdown, and TXT files when the first body heading matched the note title. HTML and PDF exports now also preserve the note page background, including solid colors, gradients, dots, grids, and paper patterns.

## 0.9.111 - 2026-11-18

- Performance and reliability pass: automatic saves now coalesce SQLite persistence with bounded delay, backup pruning and blank-note cleanup move out of hot read paths, task reminders only parse task-bearing notes, editor/save serialization is reduced, and Mermaid plus selected code-highlighting dependencies load separately from the initial bundle. Markdown table cells are upgraded to a valid editable structure, legacy inline-only cells are repaired on load, list covers render across the card top, and cover changes now update the recent-edit timestamp. Image uploads also transfer binary buffers directly instead of base64 strings.

## 0.9.110 - 2026-11-18

- Added multi-select cleanup to All, Recent, Favorites, and Archive. Selections are limited to the current visible filter results, and the batch action moves notes to Trash without permanent deletion or touching external source files. A single Undo restores the whole batch, while list metadata such as favorites, archive state, tags, and folders is preserved.

## 0.9.109 - 2026-11-17

- Reopening an imported Markdown/text file now reloads the latest content from disk instead of showing the stale in-app snapshot. Tags, folder, and other app metadata are preserved, and the currently open editor refreshes even when the reopened file maps to the same note. Unchanged files are not rewritten.

## 0.9.108 - 2026-11-16

- The sidebar's 最近编辑 (Recent) view is now actually distinct from 全部 (All): it only shows notes edited within the last 7 days, while 全部 keeps showing everything. Previously Recent had no filter of its own and displayed the same list as All, just sorted identically. This is a display-only filter — no note data is ever removed (the 7-day backup cleanup from 0.9.107 operates on background backup files and likewise never touches note content).

## 0.9.107 - 2026-11-16

- Rolling cleanup for derived data: version-history backups now keep a 7-day window (beyond the existing per-note count cap), interrupted-write `.tmp` leftovers in the backups folder that were never cleaned before are removed after 24h, and a maintenance scheduler now runs expired-trash purge + backup pruning on startup and every 6 hours — previously trash cleanup only ran once at startup, which for a tray-resident app that rarely restarts meant the retention setting almost never took effect. Note content itself is never touched by this cleanup.

## 0.9.106 - 2026-11-11

- Critical fix for the "自动保存保存失败 / Note not found" issue reported on other machines: the blank-note cleanup added in 0.9.100 ran inside listNotes(), which the 60-second task-reminder scheduler also calls — so a freshly created note that was still empty (user hadn't typed the first character yet) could be physically deleted from the database about a minute after creation, while the editor kept it open. Every subsequent autosave then failed with "Note not found" and a restart lost the content. Two changes: the database-side blank cleanup now only touches placeholder notes whose updatedAt is older than 10 minutes (leave-a-note cleanup in the renderer remains the immediate path), and saving is now a full upsert — if the row is missing (previously deleted or any other anomaly), the note is re-inserted whole, which also self-heals machines already affected: their stuck "ghost note" recovers on the first save after updating, content intact.

## 0.9.105 - 2026-11-10

- Made the shortcuts modal's "Ctrl+K (选中文字) → insert link" claim real: that binding never existed — the global palette Ctrl+K always won. Now, when the editor is focused and text is selected, Ctrl+K opens the link dialog; without a selection it toggles the command palette as before. Both entries in the shortcuts overview now explain the shared-key behavior, resolving the "why are there two Ctrl+K" confusion.
- Packaged builds now write a debug log by default to the app data folder (suiji-debug.log, 1MB rotating, disable with SUIJI_DEBUG_LOG="") — previously logs existed only in dev mode, leaving packaged-app issues undiagnosable. Every Ctrl-combo keystroke the app actually receives is logged (code/key/composing/prevented), so a shortcut eaten by an IME or a global hotkey shows up as a missing line instead of a mystery.

## 0.9.104 - 2026-11-10

- Fixed most keyboard shortcuts silently dying under a Chinese IME (e.g. Microsoft Pinyin): with the IME in Chinese mode, letter keydowns reach the app with key="Process" and punctuation as fullwidth characters, so every shortcut matched on the character value stopped working — Ctrl+Shift+E (math block), the tab group (Ctrl+T / Ctrl+W / Ctrl+Tab), the palette (Ctrl+K / Ctrl+P / Ctrl+O), Ctrl+Shift+F, Ctrl+H and Ctrl+, were all affected, while menu-accelerator ones (Ctrl+F/N/S, Ctrl+/) kept working. All window-level shortcuts now match on the physical key (event.code), which is IME- and layout-stable. In-editor formatting shortcuts that TipTap itself binds (Ctrl+B/I/U/E, Ctrl+Shift+X strike, Ctrl+Shift+H highlight) get an event.code fallback inside the editor for the same reason. Also: keystrokes already handled by the editor (e.g. Ctrl+K link) no longer trigger a second action (palette) from the window handler, and the shortcut listener now re-subscribes each render instead of holding stale first-render closures.

## 0.9.103 - 2026-11-09

- Shortcut discoverability round, built by multi-model collaboration (spec negotiated by deepseek-flash + qwen3.8-flash, frontend glm-5.3-flash, backend glm-5.3, acceptance glm-5.3): the shortcuts overview (Ctrl+/) was previously reachable only by already knowing Ctrl+/ — now it has real entry points. The ☰ Help menu gains a "快捷键总览" item showing Ctrl+/ (ownership moved to the menu accelerator; the renderer keydown branch was removed so there is exactly one trigger path), command palette commands display their shortcuts on the right (only ones that actually exist: Ctrl+N, Ctrl+F, Ctrl+,, Ctrl+Shift+F, Ctrl+/), the sidebar new-note buttons' tooltips mention Ctrl+N, the empty-workspace welcome hero points to Ctrl+/, the shortcuts modal itself lists Ctrl+/, and Esc now always closes the shortcuts modal first when it is on top.

## 0.9.102 - 2026-11-09

- Quick-wins round, built by multi-model collaboration (spec negotiated by deepseek-flash + qwen3.8-flash, frontend glm-5.3-flash, backend glm-5.3, acceptance glm-5.3):
- Shortcuts the help modal promised but were never registered now work: Ctrl+P opens the command palette (alias of Ctrl+K) and Ctrl+, opens Settings.
- Save failures now surface a bottom toast with a 重试 (retry) button instead of a silent top-bar caption. Consecutive failures replace the toast instead of stacking, a successful save dismisses it, storage-locked failures get a targeted message, and switching away from a note whose last save failed no longer abandons the unsaved content (the error state now also triggers a re-save).
- The window now remembers its position, size and maximized state across restarts: bounds are saved on hide-to-tray and on quit, and restored bounds are validated against the current display layout (falling back to defaults if the monitors changed, with clamping for resolution/DPI changes).

## 0.9.101 - 2026-11-09

- Fixed the blank-note cleanup from 0.9.100 not actually firing while the app was running: the discard guard treated the note as "still open" at the exact moment it was being left, so switching away or creating yet another note never removed it (only an app restart did). Cleanup is now driven by the active-note switch itself — any way you leave a note (clicking another note, creating a new one, closing its tab) drops the blank note immediately, and notes you merely pin/favorite/export/backup without leaving are untouched.

## 0.9.100 - 2026-11-09

- Blank notes are no longer kept: a freshly created note that never got any input, or one whose content was typed and then fully deleted, is now discarded instead of being saved. Discarding happens the moment the note is left (switching away or closing its tab) and physically removes it — it does not go to trash. Notes that only look empty because they produce no plain text (pure-image notes, formula-only notes) are never treated as blank; notes with a real title (e.g. today's journal, sub-pages) are kept. Leftover blank records already in the database are purged on the next list load, and the tray "保存剪贴板为记录" action no longer creates an empty record when the clipboard is empty.

## 0.9.99 - 2026-10-22

- Fixed Ctrl+Z blanking a freshly opened note: loading a note's content went through the undo history, so the first Ctrl+Z undid the load itself and left an empty white page (which could then auto-save the empty doc). Loading a note now rebuilds the editor state instead, so undo history starts from the loaded content — and each note keeps its own undo history instead of leaking edits across notes you switch between.

## 0.9.98 - 2026-10-22

- Markdown paste auto-detection: pasted markdown source without code fences (e.g. a README/AGENTS.md excerpt) is now parsed into real rich text — `##` lines become headings, `-`/`1.` lines become bullet/ordered lists, `**bold**` and `[links](url)` become formatted runs. The check runs only when the clipboard is not rich HTML (plain text or IDE-highlight shells), so pasting from web pages keeps the original formatting, images and tables. Single `#` lines (common shell/Python comments) are deliberately not treated as headings.

## 0.9.97 - 2026-10-22

- Fixed multi-line plain-text paste collapsing into a single block: the plain-text paste path used to merge single line breaks (originally meant to rejoin PDF visual wraps), so pasted line-per-line text ended up in one paragraph. Pasted plain text now becomes one block per line, preserving the source's line structure (line-internal whitespace is still squeezed). Note: PDF-copied paragraphs that are hard-wrapped per visual line will now also split per line.

## 0.9.96 - 2026-10-14

- Moved the note title out of the editor: the big title input above the text is gone; the title now lives in the top breadcrumb only. Click the note name in the breadcrumb to rename it in place (Enter or click-away saves, Esc cancels, switching notes exits editing). The reading area starts directly with your content.

## 0.9.95 - 2026-10-14

- Table merge/split via right-click: shift-click cells to select them, right-click the table and hit 合并选中单元格; right-click inside a merged cell and hit 拆分当前单元格. The right-click itself no longer destroys the cell selection (the selection is snapshotted and restored after the click pipeline).
- Right-clicking a table now opens a table section in the block menu: insert/delete rows and columns, whole-table text alignment (left/center/right), and delete-table — no need to hunt for the floating toolbar while inside the table.

- Restyled math blocks: rendered formulas now sit on a quiet rounded card (muted surface, hairline border, accent hint on hover/select), and the LaTeX editor panel follows the app's floating-panel look — softer border, roomier padding, focused textarea outline, dashed live-preview area. All colors follow theme tokens.
- Fixed math blocks vanishing as soon as you typed in them: keystrokes in the formula editor panel were leaking into ProseMirror's input pipeline, which tried to edit the document at the atom's boundary position (throwing "Position out of range" or replacing the block away). The panel's NodeView now stops all input-related events. Renderer-side uncaught errors are also logged (forwarded to SUIJI_DEBUG_LOG) for future diagnosis.

- The in-app sidebar rail logo (top-left) now uses the new note-and-pen icon as well — it previously loaded a small legacy png from the renderer assets, which was missed in the first icon pass; that file now renders from the same SVG source.

## 0.9.94 - 2026-10-14

- Reworked the theme system: both stock presets now use a real accent color instead of slate gray — 纸感 pairs its cream paper with warm ochre (matching the amber selection tint), and 纯白 pairs white with a system blue; hover highlights, the current-block outline, selections and links all follow the accent now, fixing the flat all-gray look. Secondary text contrast on light paper was also nudged up.
- Added three new theme presets (each with a dark variant), selectable in 设置 → 主题预设: 琥珀 (warm beige + amber, bookish), 林间 (ivory + forest green, calm natural) and 海雾 (cool white + misty blue, crisp focus). All ten light/dark combinations pass WCAG AA (body text ≥ 11:1, accent ≥ 4.6:1).
- Fixed switching to a new theme preset not surviving save: a second validation site in the settings storage layer only accepted the original two presets, silently rewriting 琥珀/林间/海雾 back to 纸感 on read-back and persist. Both the read-back and stored-settings validators now share the full preset whitelist.
- The settings dialog's 取消/保存 bar now sticks to the bottom of the dialog while scrolling, so the buttons stay visible at any scroll position.
- New app icon: a deep-teal rounded tile with a cream note sheet and an amber pen (replaces the previous icon across the window, taskbar, tray and installer). The icon source is now a single SVG (`assets/icon-source.svg`) that `npm run icons` rasterizes into the full size set.

## 0.9.93 - 2026-10-13

- Expanded the doodle decoration into a style group: the format panel's 涂鸦 button now opens a picker with five hand-drawn styles — 手绘框 (sketch border), 荧光笔 (marker highlight band), 波浪线 (wavy underline), 圈选 (loose ellipse), 双线框 (double sketch border) — plus "无" to clear. All styles follow the block's accent color and compose with card/focus modes; existing doodle blocks migrate to the sketch style automatically.
- Fixed mouse text selection flickering and failing across blocks (over ~2 lines): the hover/current block highlight used to toggle classes directly on ProseMirror-owned DOM, which its MutationObserver treated as external tampering — every highlight re-dirtied and rebuilt the block, and the accompanying selection write-back fought the native drag selection (selection visibly shrank back and ended up collapsed, so copying copied nothing). Highlights are now applied through a ProseMirror decoration plugin, which stays on the official update path with no DOM rebuild loop.
- Squared off block frames: the hover/current block highlight and the grouped-block container now use square (4px) corners instead of the previous large radius, so they read as structural frames rather than cards. The hover/current highlight is now a plain accent-colored outline only (no background tint, no left bar) — stronger when hovered and focused at once.
- Fixed short documents triggering a scrollbar: the editor surface had a hard-coded `min-height` (640px / dvh-based) that overflowed smaller windows. The editor content holder now stretches to fill the scroll container via flex, so a four-line note uses exactly the visible height with no scroll, while long documents still scroll naturally (and clicking empty space below the text still focuses the end).

## 0.9.92 - 2026-10-13

- Added browser-style tabs: a tab bar appears under the top bar when more than one note is open. Ctrl+T opens a new tab (new note), Ctrl+W closes the current one, Ctrl+Tab cycles, Ctrl+click a list card opens it in a new tab; tabs persist across restarts and the active tab follows any navigation.
- Added block grouping: select across blocks and hit the new "组合" toolbar button to wrap them in a movable dashed container; right-click the group to ungroup.- Added a keyboard-shortcuts overview (Ctrl+/ or command palette) grouped by general/editing/find/tabs.
- Added forward navigation: the top bar now has a forward arrow alongside back, with browser semantics (new jumps clear the forward stack).
- Added page breaks: a "分页符" slash-menu item inserts a divider that breaks pages when printing / exporting to PDF.
- Added a "涂鸦" hand-drawn border decoration in the format panel (composes with card/focus modes and colors).
- Added page background patterns (dots / grid / paper) alongside the existing solid and gradient presets, theme-aware.
- Added list sorting: the document list header gains a sort selector (default / recently edited / created / title), persisted locally.
- Added sub-page card styling: right-click a page-link card to switch between standard and compact layouts.
- Added task scheduling and timed reminders: the task popover now separates 截止 (deadline) and 计划 (scheduled) dates with separate badges, plus timed reminders (20 min / 1 / 3 hours later, tomorrow 9:00) that trigger a system notification via a 1-minute main-process scan; today's scheduled tasks join the home "今日待办" section.

## 0.9.91 - 2026-10-13

- Fixed block-move commands moving blocks to the wrong place: the ProseMirror `forEach` callback signature is `(child, offset, index)` and the offset was being used as the index when recomputing the insert position. Also fixed "move to bottom" falling back to the document start when the post-delete index is out of range.
- Fixed Mermaid previews failing with parse errors and white-background artifacts: sources are now dedented before rendering (copied diagrams often carry leading indentation), the security level is `loose` so htmlLabels-based diagram types don't misreport syntax errors, and the preview SVG background is forced transparent to follow the theme.

## 0.9.90 - 2026-10-13

- Removed the floating "+" insert button that appeared on every empty line (insert entry points are now the `/` slash menu, the format panel, and the block context menu).
- Added regex find & replace: a toggle in the find panel switches to regular-expression matching (invalid patterns fail safe to zero matches), and replacement strings support `$1..$9` capture-group references.
- Added block move commands in the block context menu: move block up/down/one-up/one-down (top/bottom included).
- Added focus mode (Ctrl+Shift+F or command palette): hides sidebar, info panel and format panel, remembers and restores the previous layout on exit; Esc exits.
- Added Mermaid diagrams: code blocks with the "Mermaid 图表" language render a live diagram preview below the source (lazy-loaded, dark-theme aware, syntax errors shown inline).
- Added per-note page backgrounds: preset solid/gradient swatches in the info panel, stored per note in `note_meta.page_bg` (auto-migrated).
- Added custom block styles: the format panel can save the current block's format (text role, color, focus/card decorations) as a named reusable style (stored locally, up to 24), apply or delete with one click.
- Added task due notifications: the main process scans unfinished tasks every 30 minutes and raises a system notification when a task's due date arrives (deduplicated per session); clicking the notification jumps to and scrolls to the task block.
- Added "图链" (image URL) insertion in the format panel for embedding network images by link.
- Note: inline TeX math (`$...$`) already existed (MathInline) — no change needed.

## 0.9.89 - 2026-10-13

- Fixed right-clicking a divider still opening the wrong menu: replaced the `posAtDOM` boundary-based lookup with an exact reverse match that walks the document and compares `view.nodeDOM(pos)` against the clicked `hr` element — the divider style menu now always appears.
- Added a "分割线" (divider) button to the format panel's block-type row (next to 代码/表格), so dividers can be inserted from the format panel and not only from the `/` slash menu or the floating + menu.
- The floating block-insert menu now caps its height (72vh / 580px) and scrolls, so long command lists are no longer clipped off-screen.

## 0.9.88 - 2026-10-13

- Fixed the horizontal-rule context menu never appearing: a 1px-tall divider makes `posAtCoords` resolve to the neighboring block, so right-clicking showed the paragraph menu instead of the divider-style options. Right-click now resolves the position from the DOM element directly (`posAtDOM`), and a transparent `::after` hit area extends the divider's clickable region by ±12px.

## 0.9.87 - 2026-10-13

- Added "promote to sub-page": select content (or right-click a block) and hit the new toolbar button / context-menu item to extract the covered top-level blocks into a brand-new note linked via `parentId`, replacing the range in place with a page-link card. The sub-page title defaults to the first heading or the first line of text.
- Added a sub-page grid at the end of the document: page-link blocks in the current note are aggregated live (follows edits) into a clickable card grid.
- Added decorative horizontal-rule variants: right-click a divider to switch between solid, dotted, and a washi-tape style (stored as `data-variant`; exports fall back to a plain `---`).

## 0.9.86 - 2026-10-13

- Fixed the block context menu closing when scrolling inside the menu itself: wheel events originating inside `.block-ctx-menu` no longer dismiss it; scrolling the page still does.
- Added task due dates: task items now carry a due-date badge (today / tomorrow / next week / custom date picker). Overdue items highlight in red; completed items dim. Dates are stored on the task item as `data-due-date`.
- Added a "Today" section on the workspace home aggregating unfinished tasks due today or overdue across all notes (oldest first, up to 8), each row jumps to the note and scrolls to the task block.
- Added note cover images: optional cover at the top of the reader (hover to change/remove, dashed "add cover" appears on hover), stored per note in `note_meta.cover_asset` (auto-migrated) referencing the attachments folder. List cards and home rows show a cover thumbnail when present.

## 0.9.85 - 2026-10-13

- Added a per-note body font override (default / serif / mono / rounded) in the info panel, stored per note in `note_meta.body_font` (auto-migrated) and taking precedence over the global font preset; "follow default" falls back to the global setting.
- Added theme presets: alongside the existing warm "paper" look, a new "pure" preset provides a cool-white light theme and a deeper pure-black dark theme. Only surface/line tokens are overridden, chosen in Settings next to the dark-mode toggle.
- Added a block context menu (right-click in the editor): turn the block into paragraph/headings/quote/code block/lists (current type hidden), copy block text, duplicate block, and delete block (replaces with an empty paragraph when it is the only block). Container blocks (callouts, tables, images, page-link cards) only offer copy/duplicate/delete.
- Added Ctrl+O for note-only quick jump: opens the command palette in a notes-only mode, while Ctrl+K keeps the combined commands+notes palette.

## 0.9.84 - 2026-10-10

- Fixed the code-block "copy" button doing nothing: the session permission handlers rejected every web permission, which silently denied the `clipboard-sanitized-write` permission required by `navigator.clipboard.writeText`. Only that permission is now allowed (plain-text clipboard writes); clipboard reads and all other permissions remain denied.

## 0.9.83 - 2026-09-24

- Completed the table toolbar: added delete-column, merge-selected-cells, split-cell, and header-row toggle buttons alongside the existing row/column insert and delete operations. Cell selection highlight and column-resize styles were already in place, so merge/split works immediately.

## 0.9.82 - 2026-09-24

- Added an "adaptive line width" reading option (on by default): the text column now stretches with the window up to a 1400px readability cap instead of a fixed width, shrinking the empty margins on large screens. The existing line-width slider becomes the fixed-width fallback (enabled only when adaptive is off). Settings plumbing carries the new lineWidthAuto flag through defaults, sanitizing, and IPC.

## 0.9.81 - 2026-09-24

- Flattened the reader title to match the body exactly: the doc title now uses the editor font size (16px default, follows the font-size setting) with only weight/serif distinguishing it — no title/body size gap at any window size. In-content headings trimmed to 1.4/1.25/1.1x body. Removed the unreachable ≤760px title override.

## 0.9.80 - 2026-09-24

- Narrowed the reader title further at small window sizes only: clamp floor 22px → 19px (title ≈ 1.19x body at the 820px minimum width); large-window sizes (24–26px) unchanged.

## 0.9.79 - 2026-09-24

- Rebalanced reader typography: the document title shrinks from clamp(30px, 3vw, 36px) to clamp(22px, 2.2vw, 26px), and in-content headings scale down accordingly (h1 2.18x → 1.6x, h2 1.68x → 1.35x, h3 1.34x → 1.18x of the body font) so titles no longer dwarf the content while the title > h1 > h2 > h3 > body hierarchy stays intact.

## 0.9.78 - 2026-09-23

- Reworked the back button into a page-history stack: jumping into a document from the list/home/linked notes now returns to that page (not to the previously restored document), and reader→reader jumps return to the previous document. Also fixed the original implementation that fired side effects inside a setState updater, which could pop the stack without switching the page.

## 0.9.77 - 2026-09-23

- Back navigation for documents: a ← button appears at the top bar (left of the breadcrumb) after jumping between documents via lists, linked notes, or breadcrumb parents — click to return to the previous document. Narrow windows show a compact ☰ (instead of the app logo) before the breadcrumb; the app logo returns to the top of the collapsed rail.

## 0.9.76 - 2026-09-23

- Whenever the sidebar is collapsed (80px rail or compact overlay mode), the top bar now shows the app logo at the far left (before the breadcrumb) — hover swaps it to a » expand arrow, click expands the sidebar. Replaces both the compact-only ☰ button and the rail-top logo (removed to avoid duplicates).

## 0.9.75 - 2026-09-23

- Compact windows (below 980px, where the sidebar is a hidden overlay) now show a ☰ button at the top-left next to the breadcrumb — click it to expand the sidebar overlay (Notion-style narrow-window behavior); previously the sidebar had no way back once collapsed.

## 0.9.74 - 2026-09-23

- Fixed the rail logo hover: the expanding arrow was absolutely positioned against the window (missing position:relative on the button), so it floated to the middle of the app; it now swaps in place like the ☰ toggle.

## 0.9.73 - 2026-09-23

- Info panel group order fixed: 概览 → 目录 → 属性 (outline sits below overview, above properties). Hover-swap icons (☰→««, rail logo→») now toggle via display instead of opacity/transform animation, which could render blank in GPU-composited layers.

## 0.9.72 - 2026-09-23

- Outline returned to the info panel (first group, above 概览) as before; removed the "目录" dropdown beside the document title. Sidebar-at-window-top layout from 0.9.71 is kept.

## 0.9.71 - 2026-09-23

- Sidebar now starts at the very top of the window (the top bar with breadcrumb/status only spans the workspace column). The outline moved out of the info panel into a "目录" dropdown on the right of the document title — click it to pop the outline and jump to any heading; the info panel now leads with 概览.

## 0.9.70 - 2026-09-23

- Document title now sits right under the top bar (removed the extra top padding of the editor column and doc head), and the info panel leads with 目录 (outline) instead of 概览 — the outline top now aligns roughly with the document title.

## 0.9.69 - 2026-09-23

- Merged the two header rows into one: the breadcrumb moved up into the top bar (filling the empty area on the left), so the whole content area gains ~48px of height. The single top bar now reads [breadcrumb | drag area | 最后编辑 | 已保存 | Aa | info toggle].

## 0.9.68 - 2026-09-23

- "最后编辑" date now lives in one place: the top bar shows "最后编辑 yyyy/MM/dd" to the left of the save status, replacing both the App Header's "最后编辑于 …" tag and the info panel's "更新时间" row. The info panel overview group also sits closer to the panel top (reduced header/body padding).

## 0.9.67 - 2026-09-23

- App menu and sidebar toggle moved into the sidebar (Notion/Obsidian style): the top bar now only carries the drag area with save status + format/info toggles on the right (save status sits left of the format button). Expanded sidebar header is a ☰ toggle (hover swaps to a collapse arrow) + 我的空间; the collapsed rail shows the app logo on top (hover swaps to an expand arrow). The full app menu (new/save/history/exports/find/pin/settings/hide/about/quit) moved to the sidebar footer user row — click to pop it upward; in rail mode a single user icon does the same.

## 0.9.66 - 2026-09-23

- Knowledge Assistant panel is now a persistent column of the workspace: it no longer disappears when switching the center between Home / document list / reader. The panel moved out of the document stage into the workspace grid (300px column; same floating-overlay behavior below 1280px width), showing the current document's outline/metadata in every view.

## 0.9.65 - 2026-09-23

- Sidebar is now pure navigation (Notion/Craft style): removed the live document list at the bottom and added a user row ("本地空间", click to open settings) pinned at the sidebar foot. Clicking a nav item, folder, or tag now always opens the filtered list page in the center so every navigation click has visible feedback. Center editor and right info panel untouched.

## 0.9.64 - 2026-09-23

- Sidebar rebuilt as one unified knowledge navigation system: main nav (全部记录/最近编辑/收藏/待办/归档/回收站) is followed by collapsible folder and tag sections and then a live document list that filters with the selected nav item — all in a single scrolling column with consistent row styling, no more split "nav above / content below" look. Clicking a nav item while reading no longer yanks you out of the document (the sidebar list re-filters in place; other center views still switch to the big list). The calendar entry point is removed from the sidebar (calendar list-page code retained).

## 0.9.63 - 2026-09-23

- Document list page title and breadcrumb now show the active folder/tag name (e.g. "公司" or "#标签") instead of the generic "全部记录" when a filter is applied.

## 0.9.62 - 2026-09-23

- Fixed dead clicks: the folder segment in the breadcrumb and the folder/tag chips in the Knowledge Assistant panel now actually navigate — they set the filter and switch the center to the filtered document list (previously they only set the filter silently, so nothing appeared to happen).

## 0.9.61 - 2026-09-23

- Information architecture rebuilt: the sidebar is now navigation-only (search, new note, views, tags/folders) with no document list pinned at the bottom. The center routes between three states — Workspace Home (click 我的空间 or the home rail icon: recent documents, favorites, tag groups, view-all entry), Document List (click any view/tag/folder or type in search: card grid with full note actions; tasks and calendar render as list variants), and Document Reader (click any document card). The breadcrumb adapts per state (我的空间 / view name / document path) and the editor stays mounted, so returning to a document is instant. Sidebar header 我的空间 and the breadcrumb root are both clickable shortcuts back to Home.

## 0.9.60 - 2026-09-23

- Wide-block reading layout: the editor container widens to reading-width + 180px (~1030px at the default 900px setting) while every text block stays capped at the reading width and centered — code blocks, tables, and images now break out to the wider measure, symmetric around the text column. Small windows keep near-full-width content; long text lines remain comfortable. Verified in-app: body ~900px, code/table ~1030px, both centered.

## 0.9.59 - 2026-09-23

- Removed the AI actions section (copy markdown / prompt context / outline) from the Knowledge Assistant panel and the Share button from the App Header. The assistant panel now shows Overview, TOC, Properties, Related documents, and Export only; the header carries breadcrumb + last-edited.

## 0.9.58 - 2026-09-23

- Document header is now title-only: the meta line (updated/words/reading time) and tag chips under the title were removed — that information already lives in the Knowledge Assistant panel on the right, so the reading canvas stays clean.

## 0.9.57 - 2026-09-23

- Tightened the gap between the App Header divider and the document title (was ~65px of stacked paddings, now ~22px) so the title sits closer to the breadcrumb bar like Notion/Linear; narrow-viewport paddings scaled down to match.

## 0.9.56 - 2026-09-23

- Top layout rebuilt into three separated layers (Navigation / App Header / Document Header), moving the page from "web article reader" toward a desktop knowledge app: a new 48px App Header below the window bar carries the breadcrumb (workspace / folder / parent / title — folder and parent are clickable filters/jumps), the last-edited date, and a Share button that copies the document as Markdown for pasting anywhere. The Document Header now shows title + meta line + tag chips (click to filter) with proper top breathing room, and the body no longer hugs the top. Old in-canvas subpage breadcrumb merged into the App Header.

## 0.9.55 - 2026-09-23

- Panel-internal toggle buttons removed: the sidebar header no longer has a "collapse sidebar" button and the Knowledge Assistant header no longer has a fold button — the top bar switches are the single control point for both panels at every width.

## 0.9.54 - 2026-09-23

- Removed the expand button from the collapsed icon rail — the top bar sidebar toggle is now the single way to expand/collapse; the rail starts directly with the view icons.

## 0.9.53 - 2026-09-23

- Responsive sidebar with a proper collapse pattern instead of squeezing content: desktop (≥1280px) keeps the full 260px icon+text sidebar; tablet (980–1279px) auto-collapses to an 80px icon rail (view icons with separators and active highlight, plus new/settings/pin/hide); mobile (<980px) hides the sidebar entirely behind the top bar toggle. No font sizes shrink at any width.
- Sidebar reorganized: fixed area (workspace header, search, new note) → navigation (All / Favorites / Recent / Tasks / Archive / Trash / Calendar) → Tags and Folders are now collapsed-by-default sections with chevron + count (auto-expanding while one of their filters is active) → document list fills the rest. The icon rail switches the view and expands the sidebar in one click.

## 0.9.52 - 2026-09-23

- Fixed the right-panel TOC rows collapsing to slivers: the outline list is a constrained-height flex column, so its items were shrinking to fit (each row compressed below the text size on long documents). Items now keep their height and the list scrolls internally; max height also raised from 240px to 320px.

## 0.9.51 - 2026-09-23

- TOC readability hardening: level-2 entries now use the full text color (indent-only hierarchy), level-3 uses the muted gray with a 13px floor, and the right-panel overlay breakpoint moved from `max-width: 1280px` to `1279px` so a window that is exactly 1280 CSS px stays docked instead of half-switching to overlay mode.

## 0.9.50 - 2026-09-23

- Right panel table of contents is readable now: entries enlarged to 13.5px with the level-1 headings in full text color, sub-levels in progressively muted gray, and comfortable row height.

## 0.9.49 - 2026-09-23

- Desktop layout rebuilt as an AI Knowledge OS rather than a Markdown editor. Left sidebar is now a vertical knowledge navigation system: workspace header, search, new note, then a vertical nav list (All / Recent / Favorites / Tasks / Archive / Trash / Calendar) with the selected view highlighted, followed by vertical Folders and Tags sections (drag-to-classify and rename/delete kept) and the document list for the current view. The old horizontal view tabs, outline pane and bottom mode switch are gone; the document outline moved into the right panel.
- Right panel upgraded from metadata-only to a Knowledge Assistant (300px): Overview, clickable Table of Contents (jump to heading), Properties, Related documents, AI actions, and Export. AI actions are local clipboard helpers for working with LLMs — copy full document as Markdown, copy as a ready-to-paste prompt context (title + body + prompt lead-in), and copy the heading outline.
- Center document stays a floating border-less reading canvas (unchanged from 0.9.48).

## 0.9.48 - 2026-09-23

- Reading-first layout pass: the document no longer sits in a paper card — no border, no rounded rectangle, content floats directly on the background (Notion reading mode / Medium article feel). Sidebar (260px) and the info panel (280px) became full-bleed recessed columns with no borders or shadows, so the center document is clearly the hero and the two side columns just support reading. Top bar divider removed.
- De-duplicated the title: the sidebar "current document" summary card was removed, and when the note's own first H1 matches the note title it is hidden visually (display-only; document data is untouched), so the title renders exactly once above the meta line.
- Document header refined: larger serif title with an "updated 2026/09/23 · 4967 chars · ~10 min" style meta line (full date format).
- Default reading width raised to 900px and default line height to 1.8 (both still adjustable in settings).

## 0.9.47 - 2026-09-23

- Visual redesign toward a quiet Notion/Craft/Obsidian-style knowledge workspace (UI only, no logic changes). New warm-paper palette (#FAF8F3 background, #222 text, #64748B slate accent; the warm yellow #E8D7B5 is reserved for the selected note and text selection), serif document headings with sans body and JetBrains Mono code stacks, sidebar narrowed to 240px.
- The permanent right-side format toolbar is gone. Selecting text now shows a floating bubble toolbar (bold/italic/underline/strike/highlight/inline code/link plus an "Aa" trigger); the full format panel became an on-demand popover toggled from the top bar.
- New collapsible Document Info panel on the right: created/updated time, word count, reading time, tags & folder (click to filter, edit inline), related notes (backlinks), and one-click export (MD/PDF/HTML/TXT/JSON). On windows narrower than 1280px it behaves as an overlay like the format popover.
- The note title moved from the top bar into the editor as a large serif heading with a meta line (updated time · words · reading minutes); the top bar keeps only menu, sidebar toggle, panel toggles and save status.
- Default reading width dropped from 1120px to 850px (setting still adjustable 640–1600px).

## 0.9.46 - 2026-09-10

- Notes imported from a file now write their markdown back to the source file on every save (attachments inlined as data URLs). Previously edits lived only in the app database, so reopening the same file through another path re-imported the stale on-disk snapshot and looked like "edits were lost". Write-back failures (file moved/read-only) are logged and never block the note save.

# Changelog

## 0.9.45 - 2026-09-09

- Opening the same file via right-click/double-click now reuses the previously imported note (tracked by file path in note_meta) instead of silently creating a duplicate — this looked like "edits were not saved" because each reopen produced a fresh unedited copy. The file-path column is backfilled via ALTER TABLE on existing databases.

## 0.9.44 - 2026-09-08

- Nudged the top bar title 56px away from the left button group so it no longer overlaps the sidebar toggle on narrow windows; everything else unchanged.

## 0.9.43 - 2026-09-08

- Top bar title input keeps a fixed comfortable width (360px / 36vw, shrinkable on narrow windows) instead of stretching across the bar; the remaining space stays as the window drag area.

## 0.9.42 - 2026-09-08

- Fixed the compact (≤980px) layout scramble: the sidebar/workspace grid placements are scoped to the desktop top-bar (topbar ~ sibling selectors), and the workspace returns to column 1 in the single-column compact grid, so the editor is no longer squeezed into an implicit column.

## 0.9.41 - 2026-09-08

- Slash menu is now clamped to the viewport (measured before positioning), so it no longer gets cut off at the right/bottom window edge when the cursor is near the edge.
- Top bar title input can shrink (min 120px, ellipsis) on narrow windows instead of pushing the meta/status controls out.

## 0.9.40 - 2026-09-08

- Restored window dragging: the flexible title input had covered the whole top bar drag area; the title now keeps a fixed width and an elastic blank drag strip sits between the title and the right-side meta/status group.

## 0.9.39 - 2026-09-08

- Top bar title nudged 24px to the right so it no longer hugs the left button group (visual balance per feedback).

## 0.9.38 - 2026-09-08

- Merged top bar row polish: menu/title/meta/state share one 44px row.
- Final layout fix for the merged top bar: the app grid is now an explicit two-row layout (44px top bar spanning full width; sidebar column 1 and editor column 2 in the second row), and the top bar carries its own grid placement. Fixes the sidebar drawer climbing to the very top and overlapping the bar.

## 0.9.37 - 2026-09-08

- Fixed the compact-viewport layout after the top-bar merge: the sidebar drawer now starts below the 44px top bar instead of covering its left segment.

## 0.9.36 - 2026-09-08

- Merged the standalone brand strip into the top bar: the app menu (with all export/settings actions) now sits next to the title row, removing the separate 40px strip and giving the editor more height. The top bar doubles as the window drag area; buttons and inputs remain clickable.

## 0.9.35 - 2026-09-08

- Fixed block-reference jump not scrolling at all: ProseMirror does not expose "scrollDOM" on its view in this setup; the scroller is now found by walking up from the block to the nearest element with overflow auto/scroll (the .editor-wrap), then aligning the block near the top.

## 0.9.34 - 2026-09-08

- Fixed block-reference jump landing at the end of the note: after successfully locating the referenced block the editor no longer re-focuses the document end, which was scrolling the viewport back to the bottom.

## 0.9.33 - 2026-09-08

- Hardened the block-reference jump: failures in the locate-and-scroll path are now caught and logged instead of propagating through a React effect (which could blank the whole app); the editor focus-to-end fallback always runs.

## 0.9.32 - 2026-09-08

- Block-reference jump now aligns the referenced block near the top of the editor viewport (previously ProseMirror's minimal scroll left it stuck at the very bottom edge).

## 0.9.31 - 2026-09-08

- Clicking a block-reference card now jumps to the referenced block inside the source note: the editor scrolls to the matching paragraph (matched via the stored text snapshot), selects it, and flashes a highlight. Falls back to the top of the note when the source text no longer matches.

## 0.9.30 - 2026-09-08

- Fixed the block-reference picker always showing "no matching content": block extraction read a property that does not exist on serialized TipTap JSON; it now collects text from text/hardBreak nodes inside paragraphs, headings and lists.

## 0.9.29 - 2026-09-08

- Fixed slash menu truncation: all commands now show (cap raised to 16) and the new 子页面 / 引用笔记块 commands sit at the top.
- Fixed note drag & drop being dead: removed the mousedown preventDefault that suppressed native dragging.
- Removed the emoji icon / cover image feature per feedback (parent-id plumbing for sub-pages stays).
- Calendar view: defaults to selecting today, the selected day's notes list renders above the month grid, and the sidebar scrolls as a block instead of squashing the tag/folder chips.
- Fixed sub-page creation losing its title/parent: sanitizeNotePayload now passes parentId through; renderer console is mirrored into the debug log in dev.

## 0.9.28 - 2026-09-08

- Craft-style improvements batch:
  - Deleting a note no longer shows a confirm dialog; it moves to trash immediately with a toast offering Undo for 5 seconds (permanent delete from trash still confirms).
  - Notes support an emoji icon and a cover image: set them in the "编辑属性" panel, shown on list items, the editor header (cover banner + title badge), and the HTML export template.
  - Sidebar notes are draggable onto folder/tag chips to reassign them (drop on "全部文件夹" clears the folder).
  - New "日历" view in the sidebar: month grid with record dots, today highlight, and a per-day note list.
  - New "子页面" slash command creates a child note and inserts a clickable page-link card; a breadcrumb shows the parent path.
  - New "引用笔记块" slash command inserts a block-reference card picked from any note; references count as backlinks.
  - HTML export gained cover banner and emoji icon rendering.

## 0.9.27 - 2026-09-08

- Made the Windows window-controls overlay background transparent so the system caption buttons (— □ ×) float directly on the page; they now dim together with the modal backdrop instead of showing a bright detached patch when a confirm dialog opens.

## 0.9.26 - 2026-09-08

- Replaced the product icon everywhere (exe/installer/ICO, tray, file associations, in-editor title bar) with the new brand mark; trimmed the white border from the supplied artwork and applied transparent rounded corners. Icon generation now builds from `build/icon-source.png` instead of the legacy SVG.

## 0.9.25 - 2026-09-08

- Pasted Markdown source containing fenced code blocks is now parsed into real editor blocks via the shared `markdownToDoc` parser instead of being flattened into plain paragraphs, fixing scrambled code blocks and captions when pasting rich text from sources like FlowUs.
- Allowed remote `https:` images in the renderer CSP so pasted/imported external images render instead of showing broken icons.
- Fixed image-only clipboard HTML (`<p><img></p>` wrappers) leaving an empty line above the pasted image and pushing it to the next line.
- Replaced the drawn title bar logo with the real app icon.
- Registered `.md`/`.markdown`/`.txt` file associations: files open via Explorer right-click "Open with" or double-click and are imported as new notes, with single-instance argv forwarding.
- Compacted the sidebar view switch into a 3-column grid and tightened section spacing so the note list gets more vertical space.
- Added debug logging to the file-open import path behind `SUIJI_DEBUG_LOG`.

## 0.9.24 - 2026-06-26

- Replaced the hand-rolled Markdown import parser with a `markdown-it`-based flow so imported `.md` files now preserve common Markdown/GFM structure including blockquotes, task lists, nested lists, fenced code blocks, horizontal rules, images, tables, and common inline marks.

## 0.9.23 - 2026-06-23

- Fixed text drag selection in the editor by pausing hover-block DOM updates while the mouse button is held down and removing hover translation from normal text blocks.

## 0.9.22 - 2026-06-22

- Simplified content-protection PIN checks to use a fast session-oriented hash so unlocking the privacy overlay no longer waits on scrypt.
- Kept legacy scrypt PIN hashes readable and migrated them to the fast hash after a successful unlock, while leaving encrypted database and export KDF strength unchanged.

## 0.9.21 - 2026-06-22

- Removed the extra encrypted database flush from normal hide and minimize actions so content-protection unlock can return immediately instead of waiting behind a background encrypted write.
- Kept database flushing for explicit saves, app quit, and strong privacy locks while trimming the lock-screen unlock path.

## 0.9.20 - 2026-06-22

- Made normal hide/minimize content protection unlock instantly by keeping the already verified encrypted-session state alive, while still clearing the encrypted session for idle timeout, system lock, and suspend events.

## 0.9.19 - 2026-06-22

- Split interactive PIN verification from storage encryption strength so content-protection unlocks no longer pay the full database-encryption KDF cost during an already verified session.
- Added an explicit "unlocking" state on the privacy lock screen and avoided reloading notes when the local encrypted store is not locked.

## 0.9.18 - 2026-06-22

- Removed the duplicate settings-save status message so encryption changes show one clear rewriting-data prompt instead of two stacked hints.

## 0.9.17 - 2026-06-22

- Added a visible busy state while saving settings that rewrite local data, including disabling the settings form, preventing accidental modal close, and showing a clear "rewriting local data" status for encryption changes.

## 0.9.16 - 2026-06-22

- Raised the storage encryption scrypt work factor for newly encrypted local data and encrypted exports from `N=2^15` to `N=2^18`, while keeping older encrypted files readable through per-file KDF metadata.
- Added explicit KDF metadata for newly saved privacy PIN hashes so new or changed PINs can use the stronger scrypt parameters without breaking existing PINs.

## 0.9.15 - 2026-06-22

- Fixed note state persistence for delete, restore, favorite, archive, and pin actions by updating `updatedAt` and flushing those changes to disk immediately.
- Hardened startup reconciliation so per-note shadow files also repair SQLite rows when timestamps match but record state differs, preventing deleted notes from reappearing after restart.

## 0.9.14 - 2026-06-22

- Fixed collapsible-block dragging by turning the drag affordance into a real draggable handle instead of a button that intercepted the pointer event before ProseMirror could start a node drag.

## 0.9.13 - 2026-06-22

- Added a per-note encrypted-compatible shadow file alongside SQLite saves, and startup reconciliation from `notes/*.json`, so newly created or edited notes can be recovered even if the SQLite export path is interrupted.
- Updated local encryption reconfiguration to rewrite the new per-note shadow files as well as backups.
- Fixed crowded note-list panels by preventing note cards from shrinking in the scroll container and allowing compact titles to wrap without being squeezed by action buttons.

## 0.9.12 - 2026-06-22

- Fixed the real persistence regression in the immediate-save path: note writes now always mark the SQLite session dirty before either queued or immediate flush, so newly created notes and edits to existing notes are actually written into `suiji.db` instead of only appearing in the current session.
- Improved compact-sidebar note cards by letting titles wrap to two lines and reserving space for the action buttons, reducing title truncation when the record list gets crowded in the small panel layout.

## 0.9.11 - 2026-06-22

- Tightened auto-save semantics so `notes:save` now flushes the edited note to `suiji.db` before reporting success; the “已保存” state now means the latest edit is already on disk instead of only living in the in-memory SQLite session.

## 0.9.10 - 2026-06-22

- Fixed a persistence gap where newly created notes could still be only in the in-memory database for a short window; new notes and imported notes are now flushed to `suiji.db` immediately so closing the portable app or rebuilding right after creation no longer drops them.

## 0.9.9 - 2026-06-22

- Increased the note-list excerpt area to two visible lines so the正文摘要 under each title no longer gets clipped into an undersized single-line slot.

## 0.9.8 - 2026-06-22

- Refined the in-editor find panel into a clearer floating layout with grouped search, replace, navigation, and close actions so the popup reads more like the rest of the app's layered controls.
- Fixed find next/previous navigation so the editor content area now smoothly scrolls to the active match instead of only changing the text selection.

## 0.9.7 - 2026-06-22

- Extracted application menu and tray menu construction into `src/main/app-shell.ts`, so shell-level actions are no longer embedded directly inside the main process file.
- Added tests for the new app-shell templates to keep menu and tray entry structure stable during later UI and workflow changes.

## 0.9.6 - 2026-06-22

- Split the oversized main-process file by extracting security/encryption helpers into `src/main/security.ts`, HTML export rendering into `src/main/html-export.ts`, and note transfer helpers into `src/main/note-transfer.ts`.
- Kept the existing import/export and privacy behavior unchanged while moving those domains behind clearer module boundaries for later maintenance.
- Expanded the new `vitest` baseline with coverage for security helpers and note transfer parsing utilities.

## 0.9.5 - 2026-06-22

- Added encrypted export import support so `.suiji-note` and `.suiji-export` files can be brought back into the local library instead of being write-only.
- Added a dedicated “导入加密” action in the settings data tools and unified encrypted-file PIN error messages across backup restore and encrypted export import.
- Added a first engineering baseline with `vitest` test scripts and parser coverage for encrypted export bundle detection.

## 0.9.4 - 2026-06-22

- Fixed the settings PIN verification regression caused by font preset changes calling `settings:update` immediately while the settings dialog still had unsaved security drafts.
- Changed font preset updates to stay in local draft state while the settings dialog is open, so security changes continue through the normal Save flow instead of failing early.

## 0.9.3 - 2026-06-22

- Added a plain-vs-encrypted choice to current-note exports so `HTML`、`Markdown`、`TXT`、`JSON` can now be saved as a Suiji-only encrypted note file instead of only plaintext.
- Added the same plain-vs-encrypted choice to batch exports, writing one app-specific encrypted export file when protection is selected instead of a directory of plaintext files.
- Updated export-related messaging so the app now clearly distinguishes local storage encryption, encrypted backups, and optional encrypted exports.

## 0.9.2 - 2026-06-18

- Required re-entering the current PIN before disabling local encryption or changing the privacy PIN, instead of trusting the already-open session.
- Disabled default debug-log file output in packaged builds unless `SUIJI_DEBUG_LOG` is explicitly provided.
- Added idle auto-lock timing, lock-on-suspend behavior, and real encrypted-session teardown when the app locks.
- Added app-specific encrypted backup export and restore flow so full-library backups can be protected outside the local database.

## 0.9.1 - 2026-06-18

- Reworked the settings dialog into clearer Preference, Security, and Data sections with stronger card hierarchy and better scanability.
- Pulled backup retention, encryption, and data-management actions into more deliberate grouped layouts instead of one long stacked form.

## 0.9.0 - 2026-06-18

- Added switches for local history retention so automatic note-version backups can be disabled entirely or capped to a smaller count.
- Added PIN-based local encryption for `suiji.db`, note history files in `backups/`, and full-library backup exports, with startup lock handling for encrypted storage.

## 0.8.10 - 2026-06-18

- Kept the editor `+` insert button anchored in its original position and changed only the menu to float out from the button's right side so it no longer gets clipped by the left edge.
- Fixed the insert-menu interaction regression introduced in `0.8.9`.

## 0.8.9 - 2026-06-18

- Fixed the editor insert menu so it opens toward the document interior and no longer gets clipped or covered by the left edge of the workspace.

## 0.8.8 - 2026-06-18

- Added runtime block hover and current-block focus treatment inside the editor without touching document structure or export output.
- Refined empty-line insert feedback, collapsible block expand and collapse motion, and button press states so editor interactions feel softer and more deliberate.

## 0.8.7 - 2026-06-18

- Replaced the broken system `prompt()` link action with an in-app link dialog that works inside Electron.
- Improved link editing so you can add, update, or remove links without leaving the editor flow, and plain domains now auto-complete to `https://`.

## 0.8.6 - 2026-06-18

- Unified the floating UI system so menus, the format panel, and modal dialogs share one layered surface language with softer Craft-like depth.
- Reworked the format panel into clearer stacked cards and tightened hover, lift, and panel-entry motion across editing overlays.
- Refined settings and history dialogs with structured inner surfaces and a calmer modal backdrop for more consistent transient interactions.

## 0.8.5 - 2026-06-18

- Removed the unstable editor block hover toolbar and block chrome experiment that could leave the renderer on a white screen at startup.
- Kept the earlier global motion and sidebar interaction polish while rolling the editor interaction pass back to the last stable behavior.

## 0.8.4 - 2026-06-18

- Fixed the renderer white screen caused by applying block chrome decorations to collapsible block node views during startup.
- Kept the new editor hover interactions for standard text blocks while avoiding decoration updates on collapsible blocks.

## 0.8.3 - 2026-06-18

- Added editor block chrome so the current block has a softer focus treatment and block hover states feel more intentional.
- Added a left-side hover toolbar for block-level insertion and quick formatting access inside the editor.
- Reworked collapsible block expand and collapse behavior with smoother visual transitions instead of abrupt body show/hide.

## 0.8.2 - 2026-06-18

- Started the first interaction-polish pass across the app with unified motion timing and easing tokens.
- Refined sidebar view switches, note cards, hover states, active states, and quick actions to feel lighter and more layered.
- Added smoother menu and modal entrance motion so transient UI feels closer to a Craft-style interaction rhythm.

## 0.8.1 - 2026-06-17

- Refined in-app scrollbar styling with slimmer, lower-contrast thumb treatment so scrolling feels less visually heavy, especially in dark mode.
- Kept the existing layout and interactions intact while unifying scrollbar appearance across app panels.

## 0.7.3 - 2026-05-29

- Added a collapsible outline panel so the directory can be folded away in small windows.
- Improved long-title truncation in the editor header and sidebar note cards.
- Compressed small-window header controls to reduce title clipping.

## 0.7.2 - 2026-05-29

- Tightened sidebar note-card layout for small windows so titles, actions, metadata, excerpts, and timestamps do not overlap or clip.

## 0.7.1 - 2026-05-29

- Batched SQLite database persistence to reduce full database export/write work during autosave bursts.
- Forced database flushes when hiding, minimizing, changing data directories, and quitting.
- Debounced outline regeneration during editing to reduce long-document typing overhead.
- Tightened Electron renderer security settings, permission checks, webview blocking, and CSP directives.

## 0.7.0 - 2026-05-28

- Replaced per-note JSON file storage with a local SQLite database at `suiji.db`.
- Added an FTS5 index for full-text note search and wired normal keyword search through it.
- Added first-run migration from existing `notes/*.json` files into SQLite while keeping JSON backups for version history.

## 0.6.5 - 2026-05-28

- Fixed outline navigation so clicking a heading scrolls the editor to that heading reliably.

## 0.6.4 - 2026-05-28

- Reworked the editor toolbar so typography controls live inside one cohesive "layout" menu.
- Reduced toolbar clutter while keeping font, font size, line width, and line height adjustments live.

## 0.6.3 - 2026-05-28

- Removed font, font-size, line-width, and line-height controls from the settings dialog.
- Kept typography controls in the toolbar and preserved a compact dark-mode switch in settings.

## 0.6.2 - 2026-05-28

- Made the editor toolbar responsive so controls reflow instead of being covered in smaller windows.
- Kept formatting controls and export actions visible while the rich-text tool group scrolls inside its own area.

## 0.6.1 - 2026-05-28

- Optimized compact-window layout so sidebar note cards, timestamps, and toolbar controls are not clipped.
- Moved editor typography controls into the toolbar, including default font, font size, line width, and line height.
- Added persistent editor font size and line-height settings.

## 0.6.0 - 2026-05-28

- Added Markdown import and batch export for Markdown, HTML, TXT, and JSON.
- Added hotkey recording with conflict checks, plus startup-at-login support.
- Added full-text search highlighting and syntax filters for `tag:`, `folder:`, `fav`, `archive`, and `trash`.
- Added word count, reading time, outline navigation, and heading jump support.
- Added theme, font, line-width, and dark-mode settings.
- Added tray quick-create, clipboard quick-save, and image/screenshot paste support.

## 0.5.1 - 2026-05-28

- Improved sidebar view-switch layout from cramped five-column buttons to wider two-column controls.
- Added configurable data directory selection with optional migration of notes, backups, and settings.
- Adjusted data-management controls to avoid crowded button layout.

## 0.5.0 - 2026-05-28

- Added folders, favorites, archive state, soft-delete recycle bin, and permanent delete.
- Added a recent-edit timeline view in the sidebar.
- Added current-note version history UI backed by existing `backups/` files.
- Extended the note schema with `folder`, `favoriteAt`, `archivedAt`, and `trashedAt` while keeping older notes compatible.

## 0.4.0 - 2026-05-28

- Added note tags with editing, search matching, sidebar filtering, and note-card tag display.
- Changed HTML export to render from TipTap JSON through an allowlisted HTML renderer instead of using cached raw HTML.
- Reduced automatic edit-backup churn by throttling normal save backups while keeping destructive-operation backups immediate.
- Split renderer bundles into React, editor, icons, and vendor chunks to reduce the main entry chunk size.

## 0.3.0 - 2026-05-28

- Added full-note backup export from the settings panel.
- Added backup restore with validation and pre-overwrite local backups.
- Added an "open data folder" action for troubleshooting and manual backup workflows.
- Documented the backup file shape and data-management workflow.

## 0.2.0 - 2026-05-28

- Hardened Electron navigation: external links now open through the system browser, and app windows block unexpected navigation and permission requests.
- Added IPC payload validation for note saving, exporting, settings updates, and external link opening.
- Improved autosave reliability with serialized save operations and stale-save state protection.
- Made note loading tolerant of corrupted note JSON files by isolating bad files instead of blocking the whole app.
- Upgraded Electron and electron-builder, reducing `npm audit` findings to zero in the current lockfile.
- Added a Content Security Policy and enabled renderer sandboxing.
- Made icon generation skip unchanged files and replace changed files through temporary files with retries.
- Bumped the app version to `0.2.0`.
