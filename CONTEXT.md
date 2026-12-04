# Milo

Milo is a local-first desktop Markdown editor. Markdown files are the user's documents and remain usable outside Milo.

## Language

**Document Tab**:
An independently editable Markdown document open within Milo's single main window. A tab has its own dirty state and participates in close confirmation.
_Avoid_: editor instance, workspace tab

**Auto Save**:
The default behavior of writing an existing document directly to its Markdown file after roughly one second of idle editing. A new document without a file path remains unsaved until its first explicit save.
_Avoid_: private draft, background backup

**Current Folder**:
The single directory whose Markdown file tree is displayed in the sidebar of the main window, loading one level on expansion with 200-entry pages. Dependency and build folders are excluded by default and can be explicitly shown. Individually opened documents may exist outside it without becoming part of that tree.
_Avoid_: workspace, vault, project

**Command Surface**:
The native application menu, standard keyboard shortcuts, block menu and floating selection toolbar through which Milo's file and formatting commands are available. There is no persistent formatting toolbar. Native Bold/Italic use the same guarded model commands as contextual controls; formatting is unavailable outside Edit or during unsettled composition. Native menu labels follow the resolved interface locale.
_Avoid_: ribbon, dashboard toolbar

**Image Asset**:
An image pasted into a saved document, stored under `assets/` beside that document and referenced with a collision-safe relative Markdown path. In-flight insertion is cancelled if the document path, editor generation, mode, activity, content or model selection changes, including moving away and returning. The explicit first save initiated by a paste into an Unsaved Document may complete at the unchanged original selection; a further path transition cancels it. An asset already written is retained under the ordinary orphan policy. A document must have a file path before it can receive pasted images.
_Avoid_: attachment blob, embedded image store

**Focus Mode**:
A distraction-free view that hides the sidebar, document tabs, and in-window title controls while leaving the editor and native application menu available. It is separate from merely hiding the sidebar.
_Avoid_: full-screen mode, sidebar hidden state

**Milo Distribution**:
A public GitHub project distributed under GPL-3.0, so redistributed derivative versions must provide corresponding source under the same license.
_Avoid_: proprietary freeware, permissive-license project

**File Tree**:
The sidebar representation of the Current Folder that shows only directories and Markdown documents with `.md` or `.markdown` extensions. Other local resources remain available through document-relative references but are not tree entries. Files, directories, loading, error and continuation rows share a viewport window with bounded overscan and a pinned focused row. Directory controllers retain paging, expansion and request state when their rows leave the viewport. Arrow keys, Home/End and Page Up/Down traverse loaded rows without replacing pagination, snapshot validation or retry state.
_Avoid_: file browser, asset browser

**Semantic Paste**:
Pasting rich text converts only formatting with a direct Markdown representation into document structure. Unsupported external styling becomes clean text or paragraphs and is never stored as HTML or a private rich-text format.
_Avoid_: HTML paste, rich-text import

**Front Matter**:
YAML metadata at the beginning of a Markdown document. Milo preserves it byte-for-byte while editing the document body in the MVP, without metadata controls in WYSIWYG; whole-file Source mode also allows explicit metadata edits.
_Avoid_: document properties, editor metadata

**Protected Document**:
A document containing syntax Milo cannot reliably round-trip in the current release. It opens read-only, with its reason shown, so automatic saving cannot destroy unsupported content.
_Avoid_: partially supported document, best-effort edit

**Appearance Preference**:
The persisted choice to follow the operating-system appearance or force Milo into light, dark, or warm mode. `system` resolves to light or dark from macOS; warm is always independent of the operating system. It applies immediately and is stored in the settings JSON file.
_Avoid_: theme pack, skin

**System Typography**:
The platform-provided proportional and monospaced font stacks used by Milo's interface and documents. Milo does not load or bundle third-party fonts in the MVP.
_Avoid_: web font, bundled typeface

**Remote Image**:
An image referenced by an HTTP(S) Markdown URL. Milo does not load it automatically; a user must explicitly request loading, while document-relative and local-file images render directly.
_Avoid_: embedded cloud image, automatic external resource

**External Link**:
A non-local URL in a Markdown document. It opens through the operating system's default browser, never within Milo's editor surface. Edit uses Command/Control-click; Read mode also accepts an ordinary click.
_Avoid_: embedded web view, normal-click navigation

**Supported Text File**:
A UTF-8 Markdown file, optionally with a UTF-8 BOM, whose original LF or CRLF line ending style is retained on save. Files with unverified encodings open read-only.
_Avoid_: arbitrary text file, auto-converted document

**macOS MVP**:
The first supported release target: macOS 13 or later, distributed as one universal package for both Apple Silicon and Intel Macs.
_Avoid_: Apple-Silicon-only release, legacy macOS support

**Public Release**:
Version 0.3.0 is the first public beta: a GitHub Pre-release containing an explicitly ad-hoc signed, unnotarized Universal DMG for macOS 13 or later. No Apple Developer membership, Developer ID certificate or notarization credentials are required. The identifier stays `io.github.milo.editor`. Ad-hoc integrity, Developer ID identity and Apple notarization/Gatekeeper trust are separate checks; expected Gatekeeper rejection must be disclosed. Release automation creates a draft prerelease, never stable Latest.

Historical publication approvals and budget exceptions do not authorize future releases or validate current source. Preserve real documents, settings and the existing session during verification. Current acceptance limits belong in [Known issues](docs/KNOWN_ISSUES.md), and future publication follows the [release guide](docs/RELEASE.md).
_Avoid_: Apple-certified beta, notarized beta, silent signing fallback

**Repository Quality Gate**:
Every pull request and master-branch change must pass formatting, TypeScript checking, linting, frontend/Rust tests, Clippy and a macOS build check. A matching version tag additionally builds and verifies the ad-hoc Universal DMG and SHA-256 file, then attaches only those files to a draft GitHub Pre-release. Public publication requires explicit maintainer authorization; historical exceptions do not waive the gates for subsequent source changes. Browser layout and interaction checks use the lockfile-pinned development Playwright dependency in CI.
_Avoid_: unverified master branch, release-only testing

**Application Settings**:
Global preferences and session state held in one JSON file in the operating system's app-data location. They include appearance, interface and document zoom, window state, recent files and folders, and the last open document-tab session; no settings file is created in a user's document folder.
_Avoid_: folder configuration, document metadata store

**File Association**:
Milo registers as an optional macOS editor for `.md` and `.markdown` files so Finder can open them with Milo. Installation never changes the user's default editor choice automatically.
_Avoid_: default-app takeover, exclusive file ownership

**Code Block Language**:
The optional language identifier on a fenced Markdown code block. Milo preserves it and offers a lightweight in-place selector. The editor uses `miloPrism` with Refractor for syntax decorations. Blocks exceeding 16,384 UTF-16 code units, or containing a line exceeding 1,000 units, use plain code without token decorations to bound synchronous highlighting and DOM size; their content and language remain intact, and coloring resumes within both budgets. Shiki remains deferred. The authored code stays in a stable `<pre>` content DOM for Safari/WKWebView composition.
_Avoid_: syntax-highlighting theme, executable code

**Editable Table**:
A Markdown table edited visually with cell navigation and contextual row or column changes. Presentation-only column sizing is not saved as a private document representation.
_Avoid_: spreadsheet, layout table

**Safe Save**:
On macOS, writing an existing document through the inode-preserving Safe Save V2 path, with recovery metadata established before in-place content replacement and checked before the next read. Logical saved text and exact decoded disk text have separate baselines, so LF serialization of CRLF documents cannot create a false external conflict. BOM and line-ending metadata changes remain external changes. External changes and unsafe symlink or hard-link states stop the write; failure never silently falls back to replacing an existing file.
_Avoid_: atomic rename fallback, direct unchecked overwrite, best-effort save

**Background Networking**:
Network activity initiated by Milo without a user's immediate content action. It is prohibited in the MVP: there is no telemetry, analytics, crash reporting, or update check.
_Avoid_: anonymous usage data, passive update polling

**Presentation Mode**:
The active Edit, Read or Source state for a Document Tab. Edit/Read share a view; Read disables mutation without rebuilding. Source loads a whole-file textarea on demand, owns the only editable state while active, and uses ordinary session saves. An unchanged return (including exact text reversion) preserves visual-editor history; actual Source edits establish a new visual-editor undo boundary. Source native undo is local to that Source view. The boundary is explained in the Source UI; one read-only pre-edit checkpoint per tab is copyable during the session and is not a persistent backup. Async conversion revalidates document identity, revision, ownership, composition, activity and external changes before applying its result.
_Avoid_: simultaneous editable models, simultaneous dual-pane editor

**Granted File Scope**:
The files and folders the user explicitly selects through system dialogs, plus necessary descendants of a selected Current Folder. Milo does not scan or request broad filesystem access outside that scope.
_Avoid_: whole-disk access, background file discovery

**File Tree Boundary**:
The File Tree browses and opens Markdown documents only. Renaming, moving, and deleting files or directories remain Finder operations in the MVP; a new document acquires a file through Save or Save As.
_Avoid_: file manager, destructive tree action

**Interface Locale**:
Milo's first-release interface languages are Simplified Chinese and English. It follows the macOS language by default and permits a persisted manual choice; public project documentation defaults to Chinese in [README.md](README.md), with an English [README.en.md](README.en.md).
_Avoid_: English-only interface, machine-translated runtime UI

**MVP Accessibility**:
The first release requires keyboard-reachable commands, labelled icon controls, visible focus states, and respect for system reduced-motion and text-scaling preferences.
_Avoid_: mouse-only editor, visual-only controls

**Performance Budget**:
The MVP targets an editable empty document within 1.5 seconds median, opening a roughly 1 MB Markdown file within one second, at most 200 MB while idle on a 16 GB Apple Silicon Mac, and a universal `.dmg` no larger than 100 MB. These are acceptance targets, not guarantees for the current development version. The general memory target has not been met; actual-access and editing runs do not establish stable memory improvement. Deferred rendering extensions stay out of the startup path. See [Known issues](docs/KNOWN_ISSUES.md) for evidence limits and the [development guide](docs/DEVELOPMENT.md) for measurement methods.
_Avoid_: subjective lightweight claim, eager extension loading

**Save Feedback**:
A quiet, transient indicator near a document-tab title for a pending or in-progress save, which fades after success. The top bar retains a subdued Saved state and full-path tooltip, without a second document information row. A save failure instead remains visible and actionable; no permanent status bar is used.
_Avoid_: always-visible save status, silent write failure

**Sidebar Layout**:
The adjustable File Tree sidebar, initially about 240 px wide, remains separate from the writing workspace. On wide windows, the centered reading column has contextual block controls and a generated Document Outline to the right. At 900 px and below the sidebar toggle opens a modal file drawer with Escape dismissal and focus restoration, independently of the saved wide-window sidebar preference. Auxiliary rails collapse responsively and disappear in Focus Mode. The sidebar offers a labelled Quick Open entry with Cmd+P, using the same folder selection, scan and cancellation flow as the shortcut.
_Avoid_: fixed-width navigator, permanent inspector, cramped three-column layout

**Document Outline**:
A read-only navigation rail generated from the current document's Markdown headings, with section folding, a persisted maximum depth (initially 3), and an independently hideable inline rail. It updates as headings change. Choosing a heading scrolls the document without moving its editing selection; the chosen section stays active near the document bottom until deliberate scrolling or editing navigation. Long titles display up to two lines with full-title hints. The inline rail can be resized with a pointer or arrow keys (Shift for larger steps, Home/End for limits); its preferred width is persisted from 240 to 480 px. Available document space and interface zoom bound the effective inline width before switching to the drawer. It stores no private navigation metadata in the document.
_Avoid_: manually maintained table of contents, document database

**MVP Command Access**:
The native menu, contextual menu, and standard shortcuts that expose first-release commands. A command palette is deliberately deferred.
_Avoid_: command-palette-first interface

**Document Zoom**:
A persisted global display preference that scales Milo's reading and editing typography from 80% to 160%, controlled by standard zoom shortcuts. It never changes the Markdown file.
_Avoid_: document font size, exported style

**Interface Zoom**:
A persisted accessibility preference, adjustable from 90% to 140%, that scales labels and text in Milo's window chrome, menus, File Tree, formatting controls, and Document Outline independently of document content.
_Avoid_: browser zoom, changing document typography

**Orphaned Image Asset**:
An image remaining in an `assets/` directory after its Markdown reference is removed. Milo never deletes it automatically because other documents may use it.
_Avoid_: automatically cleaned attachment, deleted paste image

**Startup Session**:
The available document tabs, active tab, and Current Folder restored after a normal exit. Metadata appears first; only the active document is read and safety-inspected at startup. Other paths defer recovery, content reads, safety parsing, watching and editor construction until first activation. A missing or unreadable restored path keeps a non-editable failed tab with its original path, an error and explicit Retry; it is not silently removed, retried in a loop or replaced by an empty editable document. Canonical aliases are coalesced after a successful read. A failed Finder launch remains an ordinary failed open rather than a restored-session tab. A closed loading tab cannot be resurrected by a late read. Visited editors stay mounted to retain undo, selection and plugin state. When no document can be restored, Milo shows the no-document surface and creates an Unsaved Document only after an explicit New Document action.
_Avoid_: fake Untitled document, persistent workspace database

**Unsaved Document**:
A newly created document that has not yet received a Markdown file path. Stable dirty content is copied after 600 ms to independent local app-data recovery JSON files. These copies may lag the last edit, never capture active composition, and are removed after successful first save or explicit discard. They are not a substitute for saving a Markdown file; crashes before the snapshot and disk failure remain outside the recovery guarantee.
_Avoid_: draft, temporary note

**External Change**:
A modification to an open document made outside Milo. A clean document reloads it; a document with local unsaved changes requires an explicit choice and is never silently overwritten.
_Avoid_: sync conflict, merge

**Supported Markdown**:
The CommonMark dialect with GitHub Flavored Markdown extensions for tables, task lists, and strikethrough. Content edited by Milo is serialized in this normalized dialect; unsupported syntax is preserved when reliable preservation is possible and otherwise must not be silently lost.
_Avoid_: arbitrary Markdown, private document format

## Writing optimization

Native window close and application quit share a sequential all-tab coordinator. macOS window close hides the window after approval; quit exits the process. Repeated requests are coalesced, a cancelled request returns focus to the affected tab, and in-flight writes, failures and unsettled composition remain protected. Cocoa termination on the existing application delegate, predefined Quit and Tauri exit requests must all use this coordinator.

**Document Find** searches the ProseMirror document model in Edit and Read, using decorations outside content/history. Command-F opens it, Enter/Shift-Enter navigate, and Escape restores editor focus/selection. Matching is literal and non-overlapping, Unicode simple case-insensitive (ECMAScript `/iu`), without locale tailoring, normalization or multi-character case expansion. Match offsets always refer to the original UTF-16 text. Queries are cleared on tab switch. The case-sensitivity preference has one owner per visual editor and persists when the bar closes or its tab becomes inactive, while the query clears. An optional case-sensitive literal search and single/all replacement are available in Edit; replacements inherit marks at their start and each action is one undo step. Matches span inline marks but never textblock/cell/atom boundaries; newline replacement is excluded. Decoration rendering is bounded to 500 nearby matches. Source find is literal over the whole raw text (including Front Matter), with match counts, explicit no-results feedback, a case-sensitivity toggle and previous/next/wrap navigation; it does not offer replacement controls. Cross-document content search/replacement remains deferred.

Untouched saves reuse the original Markdown body; edited bodies use normalized CommonMark/GFM serialization. This is semantic round-tripping, not byte-preserving full-document editing. Keep test logs, screenshots and temporary verification reports outside the repository. Native acceptance limits are summarized in [Known issues](docs/KNOWN_ISSUES.md); the original performance budgets above remain requirements, not claims of achieved results. Historical release IME acceptance and budget exceptions do not validate this branch.

Local navigation resolves relative `.md`/`.markdown`, percent-encoded paths and fragments at the original document path. Read uses ordinary clicks; Edit uses Command/Control-click. HTTP(S) continues through the system opener. Internal navigation never navigates the WebView; up to 50 Back locations retain tab and scroll targets. Cmd+P walks only the selected Current Folder, one directory IPC at a time, with cancellation and 500-directory/10,000-file/100-result limits. Session path metadata retains at most 64 documents independently of the recent-files list; unopened views remain lazy.

Disk jobs serialize whole document transactions (including recovery/image writes) in one cancellation-safe lane to cover path aliases; settings and recovery drafts use separate lanes. This prioritizes consistency over parallel file throughput. Frontend saves retain original document/revision identities. Independent per-tab autosave timers prevent other tabs from postponing a pending save. Directory pages reuse a bounded 30-second cache; offset zero/Refresh rescans, and changed directory metadata rejects stale continuation.

The [development guide](docs/DEVELOPMENT.md) records checks, diagnostic tool usage and interaction invariants. Milkdown views/history are still retained after a visit. View eviction and lossless block preservation are not implemented: destroying a Milkdown instance also destroys the current plugin/history lifecycle, and reference definitions resolve across block boundaries.
