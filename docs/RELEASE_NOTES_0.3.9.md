# Milo 0.3.9 — Unreleased / 未发布

These notes prepare a future release; no 0.3.9 download has been published. The current public download remains v0.3.0 Pre-release.

- Source search shows match counts, no-results feedback and a case toggle. Source replacement remains unavailable pending reliable native undo grouping.
- Mermaid previews in Read mode; HTML export and system Print / Save as PDF for the current stable document, including local images and diagrams. Documents containing remote images or raw HTML stop with an explicit error; partial export is not reported as success.
- Read-only comparisons between current edits and the latest disk version during external conflicts.
- Clearer grouped menus, distinguishable long document tabs, a sidebar Quick Open entry and an adjustable outline.
- Lower Markdown conversion costs in fixed large-document browser samples through a narrowly scoped Milkdown matcher patch. Input P95 did not improve; this does not establish native performance gains or eliminate all long tasks.

Known limits: the historical code-block Chinese IME quit/save root cause remains undetermined; native performance has no before/after comparison. The earlier DMG packaging failure is distinct from successful `.app` validation and does not yet have a confirmed cause. Builds remain ad-hoc signed and unnotarized; platform coverage remains limited. See [Known issues](KNOWN_ISSUES.md).

此版本说明仅用于发布准备，0.3.9 尚未发布；公开下载仍为 v0.3.0 预发布版。

- 源码查找增加匹配计数、无结果和大小写切换；替换仍受原生撤销分组限制，未提供。
- 阅读模式 Mermaid 预览；当前稳定文档可导出 HTML，或通过系统打印“存储为 PDF”，包含本地图片和图表。包含远程图片或原始 HTML 时会明确报错并中止导出，不静默漏掉内容。
- 外部冲突可只读对比当前编辑内容和最新磁盘版本。
- 菜单分组、长标签辨识、侧栏快速打开入口和可调宽大纲。
- 通过局部 Milkdown 补丁降低固定浏览器大文档样本的 Markdown 转换耗时。输入 P95 未改善，不代表原生性能提升或所有长任务消失。

中文退出保存历史问题根因仍未确定，没有原生性能前后对照。历史 DMG 打包失败与 `.app` 构建成功分开记录，尚无已确认根因；签名、公证及平台验证限制见[已知问题](KNOWN_ISSUES.md)。
