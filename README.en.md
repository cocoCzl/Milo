# Milo

[简体中文](README.md) | [English](README.en.md)

Milo is a free, open-source, lightweight Markdown editor for visual writing, source editing and reading. Your documents stay in ordinary Markdown files on your own device.

## Development status

Milo is in active development and testing. **No public installers are available.** The v0.3.0 and v0.4.0 prereleases have been withdrawn. Their Git tags remain available.

The current development version is **0.4.2**, which is unreleased. We are testing compatibility, stability and performance on macOS and Windows. We plan to officially support both platforms in 0.5.0. To try the development version, [build it from source](docs/DEVELOPMENT.md#环境与启动).

## Core features

- **Three document views**: visual editing, Read and Source modes for headings, lists, tables, task lists, images and code blocks.
- **Document find**: visual Edit supports find and single/all replacement; Read offers find only. Source offers whole-file find only, with match counts, a case toggle, no-results feedback and cyclic previous/next navigation.
- **Navigation**: tabs, folder browsing, recent files, Quick Open (`⌘P` on macOS, `Ctrl+P` on Windows) and a resizable heading outline.
- **Local saving**: Auto Save for existing files, Save As and recovery copies for unsaved documents. External conflicts offer read-only comparisons with multiple hunks, line numbers and expandable unchanged regions.
- **Diagrams and export**: Preview Mermaid diagrams in Read mode. Both platforms support HTML export and system printing. Windows can export searchable PDFs directly. On macOS, choose Save as PDF in the system print dialog.
- **Focused writing**: Light, Dark and Warm themes, Focus Mode and separate document/interface zoom.

## Using Milo

1. Open a Markdown file or create a document. Choose a location the first time you save a new document. Existing files save automatically when you pause typing. To save manually, press `⌘S` on macOS or `Ctrl+S` on Windows.
2. Use the top controls to switch between Edit, Read and Source. Press `⌘F` or `Ctrl+F` to find text.
3. Use More actions to export or print the current document. On Windows, choose direct PDF export if you need selectable or copyable text. Microsoft Print to PDF may preserve only the page appearance.

Preferences, session metadata and recovery copies stay in local app data. Recovery copies can lag edits and do not replace saving. Pasted images go into an `assets/` directory beside the saved document; remote images load only on explicit request. Milo has no account, telemetry, automatic cloud sync or background update check.

## Important limitations

- **Chinese IME quit/save risk remains unresolved**: quitting with an unconfirmed Pinyin candidate in a code block has saved raw Pinyin to disk. Confirm candidates before quitting and check the save status and file contents.
- **History and formatting boundaries**: Source and visual editing have separate undo histories; returning after actual Source edits starts a new visual history. Visual editing may normalize Markdown formatting. Use Source and review saved differences when exact source formatting matters. The historical find/replace undo anomaly also has no confirmed root cause.
- **Export scope**: remote images, raw HTML and unreadable or undecodable local images stop export. Relative document links require review of the list and explicit confirmation before becoming plain text. Cross-document batch export is unavailable.
- **Performance and platform coverage**: the memory target remains unmet, and browser measurements do not establish native speedups. Most macOS hardware testing has been on Apple Silicon. Coverage of Intel Macs, Windows versions and high-DPI displays is still limited.

See [Known issues](docs/KNOWN_ISSUES.md) for details, workarounds and verification limits.

## Development and feedback

For development on `master`, use Git, Node.js 24 (npm 11) and stable Rust (minimum 1.88.0). macOS requires Xcode Command Line Tools. Windows x64 testing requires MSVC C++ Build Tools, the Windows SDK and WebView2.

Run these commands in the repository root to install dependencies and start the development app. Use backed-up or disposable files for testing.

```sh
npm ci
npm run tauri -- dev
```

Run `npm run tauri -- build` to build the desktop app for your current platform. See [build requirements and output paths](docs/DEVELOPMENT.md#构建宿主与当前产物).

- [Report an issue](https://github.com/cocoCzl/Milo/issues): include the version, operating system, chip and reproduction steps; avoid uploading private documents.
- [Development guide](docs/DEVELOPMENT.md): setup, checks, master-only workflow and diagnostic entry points.
- [Domain and engineering contracts](CONTEXT.md): file semantics, saving, privacy and history ownership.
- [Release guide](docs/RELEASE.md): versions, fixed tags, package verification and publication.
- [License: GPL-3.0](LICENSE).
