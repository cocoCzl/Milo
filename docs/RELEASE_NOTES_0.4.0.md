# Milo 0.4.0 — Pre-release / 预发布版

> 历史记录。此预发布版本及附件已下架，以下安装说明仅反映当时的发布情况。
>
> Historical record. This prerelease and its assets have been withdrawn. The installation instructions below describe the original release.

This prerelease collects the changes since the public v0.3.0 beta. Version 0.3.9 was an unreleased development version.

- Clearer grouped menus and long tabs, sidebar Quick Open and a resizable outline.
- Source find counts, case toggle, cyclic navigation and no-results feedback. Repeated match navigation reuses a bounded read-only text layout; it never rewrites the textarea or its native history.
- Mermaid previews in Read mode. Obsolete queued requests are skipped and coalesced per code block; running renders are not interrupted. Export requests remain independent.
- Current-document HTML export and system Print / Save as PDF, with local images and diagrams. Relative links require explicit confirmation before conversion to plain text; anchors and the confirmed document snapshot are preserved.
- Read-only external-conflict comparisons with multiple line hunks, both line numbers, previous/next navigation and expandable unchanged regions. A fixed computation budget falls back to a clearly labelled simplified comparison.
- Scoped serializer matcher reuse lowers Markdown conversion costs in fixed browser samples. It does not establish improved input P95 or eliminate all long tasks.

In the fixed 1 MB / 160,000-match development-browser sample, Source navigation medians changed from about 100/107 ms to 0.3/2 ms in Chromium/WebKit. First jumps were slower: about 107/106 ms before versus 142/202 ms after. All samples, including slower ones, are retained by the measurement entry point. Six obsolete queued Mermaid renders became zero in the tested invalidation scenarios. These are browser measurements, not native performance improvements.

macOS 13+; Universal DMG contains arm64 and x86_64. Ad-hoc signature only: no Developer ID identity signature and no Apple notarization. Verify the matching SHA-256 file before installation. Universal architecture inclusion is not Intel hardware validation.

Known limits: Source replacement remains unavailable; undo histories are separate across modes; visual edits may normalize Markdown. Remote images and raw HTML stop export. Cross-document export is not supported. The historical Chinese IME quit/save problem remains unresolved: confirm candidates before quitting and verify saved content. Use backed-up files. Native performance has no before/after comparison; full Intel/macOS compatibility, memory targets and VoiceOver coverage remain incomplete. See [Known issues](KNOWN_ISSUES.md).

本预发布版汇总自公开 v0.3.0 以来的累计变化；0.3.9 从未公开发布。包括 UI 与导航、源码查找、Mermaid 阅读预览、HTML 导出与系统打印／存储为 PDF、导出链接确认、多片段冲突对比，以及序列化和本轮定向性能优化。

固定开发浏览器样本中，Source 重复定位显著减少布局；首次定位更慢，具体数字与边界见上文。Mermaid 跳过尚未开始的过期预览，不能中断已开始的渲染，不取消有效导出。浏览器结果不能宣称为原生提速。

下载包面向 macOS 13+，包含 Apple Silicon 与 Intel 架构，采用 ad-hoc 签名，没有 Developer ID 身份签名，未经 Apple 公证。请核对 `.sha256`，再安装；不能将包含 Intel 架构等同于 Intel 实机验证。源码替换、跨模式撤销、远程图片／原始 HTML 导出、中文候选未确认时退出保存等真实限制仍保留，请使用备份文件。
