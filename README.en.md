# Milo

[简体中文](README.md) | [English](README.en.md)

Milo is a local Markdown editor for macOS with visual writing, source editing and reading views. Your documents remain ordinary Markdown files on your own disk.

The current `master` version is **0.4.2, an unreleased development build** for testing stability, performance, memory use and upgrades between versions. Version 0.4.1 was never publicly released. The public download remains v0.4.0 for macOS. Official Windows support is still planned for 0.5.0.

## Download v0.4.0 Pre-release

[Universal DMG](https://github.com/cocoCzl/Milo/releases/download/v0.4.0/Milo_0.4.0_universal.dmg) · [SHA-256 checksum](https://github.com/cocoCzl/Milo/releases/download/v0.4.0/Milo_0.4.0_universal.dmg.sha256) · [Release page](https://github.com/cocoCzl/Milo/releases/tag/v0.4.0) · [Release notes](docs/RELEASE_NOTES_0.4.0.md)

Requires **macOS 13 or later**. The Universal package contains Apple Silicon (arm64) and Intel (x86_64) binaries. Installing and using Milo requires no Node.js, Rust or build tools.

This is a prerelease; use backed-up files. The package is **ad-hoc signed, not Apple-notarized, and has no Developer ID identity signature**.

## v0.4.0 features (macOS)

- **Three document views**: visual editing, Read and Source modes for headings, lists, tables, task lists, images and code blocks.
- **Document find**: visual Edit supports find and single/all replacement; Read offers find only. Source offers whole-file find only, with match counts, a case toggle, no-results feedback and cyclic previous/next navigation.
- **Navigation**: tabs, folder browsing, recent files, Quick Open (`⌘P`) and a resizable heading outline.
- **Local saving**: Auto Save for existing files, Save As and recovery copies for unsaved documents. External conflicts offer read-only comparisons with multiple hunks, line numbers and expandable unchanged regions.
- **Diagrams and export**: Mermaid previews in Read mode; current-document HTML export and system Print / Save as PDF, including supported local images and diagrams.
- **Focused writing**: Light, Dark and Warm themes, Focus Mode and separate document/interface zoom.

## Install and use

1. Download the DMG and checksum file into the same directory. There, run `shasum -a 256 -c Milo_0.4.0_universal.dmg.sha256` and confirm that it passes.
2. Open the DMG, drag Milo to Applications and eject the image. If macOS blocks opening, verify the source and checksum first, then follow **System Settings → Privacy & Security → Open Anyway**. Do not disable Gatekeeper globally.
3. Open a Markdown file or create a document. New documents need an explicit first save to choose their location; existing files save automatically after idle editing. Use `⌘S` for a manual save.
4. Switch between Edit, Read and Source using the top controls; use `⌘F` to find. HTML export and system Print / Save as PDF are in More actions.

Preferences, session metadata and recovery copies stay in local app data. Recovery copies can lag edits and do not replace saving. Pasted images go into an `assets/` directory beside the saved document; remote images load only on explicit request. Milo has no account, telemetry, automatic cloud sync or background update check.

## Important limitations

- **Chinese IME quit/save risk remains unresolved**: quitting with an unconfirmed Pinyin candidate in a code block has saved raw Pinyin to disk. Confirm candidates before quitting and check the save status and file contents.
- **History and formatting boundaries**: Source and visual editing have separate undo histories; returning after actual Source edits starts a new visual history. Visual editing may normalize Markdown formatting. Use Source and review saved differences when exact source formatting matters. The historical find/replace undo anomaly also has no confirmed root cause.
- **Export scope**: remote images, raw HTML and unreadable or undecodable local images stop export. Relative document links require review of the list and explicit confirmation before becoming plain text. Cross-document batch export is unavailable. PDF output uses Save as PDF in the system print dialog.
- **Performance and platform coverage**: the memory target remains unmet, and browser measurements do not establish native speedups. Hardware checks mainly cover Apple Silicon/macOS 27; including Intel binaries does not establish Intel or full supported-OS hardware validation.

See [Known issues](docs/KNOWN_ISSUES.md) for details, workarounds and verification limits.

## Development and feedback

For development on `master`, use Git, Node.js 24 (npm 11) and stable Rust (minimum 1.88.0). macOS requires Xcode Command Line Tools. Windows x64 testing requires MSVC C++ Build Tools, the Windows SDK and WebView2.

The Windows development build offers direct export to searchable PDF and a separate system print command. Microsoft Print to PDF may produce pages without selectable text. On macOS, use Save as PDF in the system print dialog.

```sh
npm ci
npm run tauri -- dev
```

- [Report an issue](https://github.com/cocoCzl/Milo/issues): include the version, operating system, chip and reproduction steps; avoid uploading private documents.
- [Development guide](docs/DEVELOPMENT.md): setup, checks, master-only workflow and diagnostic entry points.
- [Domain and engineering contracts](CONTEXT.md): file semantics, saving, privacy and history ownership.
- [Release guide](docs/RELEASE.md): versions, fixed tags, package verification and publication.
- [License: GPL-3.0](LICENSE).
