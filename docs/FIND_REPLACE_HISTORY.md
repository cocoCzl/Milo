# 查找替换与撤销调查（0.3.7 未发布）

起点：`472ad4a7da638dc278d13b258527ddfc91017b97`，本地与 fetch 后远端一致，工作区原先干净。本轮不修改保存算法、Milkdown 撤销规则、模式边界、版本或性能策略。

## 历史问题：本轮可视化路径未复现

`12360d2` 首次在已知问题中记录“连续快捷键后未恢复替换前文本”，同时说明正常 Release 小文档替换／撤销／重做／保存／重开通过，真人分步及 Esc 连续快捷键只在诊断构建通过。保留的 Git 说明与精简交付材料没有原失败的完整查询、正文、逐事件时序和磁盘快照，因此不能把这个概括还原成唯一根因，也不能将本轮的新发现视为那次历史失败的解释。

当前代码已经在 `replaceFindMatches` 前后调用 `closeHistory`。单次替换和全部替换分别是一项显式历史操作，前后普通输入保留自己的分组；没有因此改动这套规则。Source 只有精确查找与上／下一个，没有单次／全部替换命令。本轮检查 Source 的“查找选中后直接键入替代文本”，没有新增 Replace All，也没有复活历史上撤回的 Source Replace All 实验。

固定正文：

```markdown
# alpha

alpha **alpha** [alpha](https://example.org)

alpha tail
```

已验证的可视化操作：查找 alpha → 单次／全部替换为 omega → 查找框内撤销不改正文 → Esc → 保存 → 未改动 Read／Source 往返 → 切换另一标签再返回 → ⌘F、Esc、⌘Z、⌘S（连续发送，无额外等待）→ ⇧⌘Z、⌘S → 独立页面重开保存结果。标题、加粗、链接及全文哈希恢复正确。真实 Milkdown 组件另验证替换前后相邻输入的三项撤销／重做、选区及完整模型恢复；原有异步准备取消回归保留。

这些路径**本轮未复现**历史异常，不证明所有原生快捷键竞态或历史根因已解决。

## 独立复现并修复：Source 的原生输入分组被打断

Chromium 151.0.7922.34 下，Source 查找 alpha、Enter 选中首个匹配、键入 omega、保存，再撤销一次，实际变为 omeg；有无标签切换均如此。再次保存的内容也是 omeg，属于撤销分组问题，不是保存丢失或写入旧版本。WebKit 26.5 同一操作一次撤销恢复 alpha。

最小原生 textarea 对照排除了标签和会话：普通 textarea 的选中替换一次撤销恢复 alpha；在每次 input 后写 `defaultValue`，Chromium 的撤销依次为 omeg → ome → om → o → alpha。React 19 不仅在父组件回传文本时更新 defaultValue，还在输入结束的表单状态恢复中调用其 setter；仅固定 defaultValue 的值仍失败，这个初版已撤回。

最终让 Source 的一个原生 textarea 由稳定宿主创建、持有并在销毁时移除，避免 React 将其识别为受管表单恢复目标。React 仍通过宿主接收冒泡的 input 和 composition 事件，没有阻断传播、替换撤销命令或建立自定义历史。自身发布不写 value/defaultValue、不重建字段，标签切换保留同一字段；模式进入的显式同步和 DocumentPanel 已有的文档／editorVersion 所有权边界继续生效，外部重载创建正确的新所有者。标签名称、只读状态、拼写及自动更正属性维持原行为，宿主使用 display: contents 保持布局。

这项修复恢复浏览器自身的输入分组，不承诺所有 Source 输入、粘贴、输入法或浏览器都具有统一的撤销步数。没有改可视化 Replace／Replace All 的历史规则，也没有清空历史来消除异常。

## 验证与边界

- 组件回归先在基线失败；最初固定 defaultValue 的实验在实际 Chromium 仍失败。最终组件检查输入后不再调用 defaultValue setter、同一字段保持不变，原生浏览器回归保持原断言通过。
- 最终 71 文件、653 项前端测试通过；格式、TypeScript、lint、版本一致性和普通生产前端构建通过。Rust 代码未改，原生普通 Release 构建通过；未重新进行 Rust tests／Clippy，与未变的起点 CI 证据分开。
- Chromium／WebKit 新回归均通过：可视化单次／全部替换、查找框焦点、标题／加粗／链接、保存／重开、标签历史、未改动模式往返、Source 原生输入撤销／重做、实际 Source 修改后的既有可视化边界，以及外部冲突重载后的新 Source 正文。该脚本已加入两引擎普通 CI；提交 `61e92a8` 的 [CI #28](https://github.com/cocoCzl/Milo/actions/runs/46578326184) 通过，不替代原生验收。
- Source 事件所有权改变后的已有合成 IME 关闭／恢复及写作工具模式回归结果另见本轮检查摘要。合成事件不是真人输入法验收。
- 原生验收使用独立标识 `io.github.milo.findhistory037`、默认 features、Tauri 生成并 ad-hoc 签名的 arm64 Release。当前本机沿用文档记录的 `CARGO_PROFILE_RELEASE_STRIP=none` 链接规避；不把此构建作内存或性能结果。原生控制工具的窗口绑定持续超时，工具不能声称已操作成功。用户随后进行实际操作并报告无异常，独立文件观察确认两轮均为追加型样本：末尾追加 omega，以及首行 alpha 后追加 omega；两轮撤销均逐字节恢复各自基线，重做恢复各自追加结果，所有记录保留 BOM／CRLF。第二轮实际首行为 `# alphaomega`，并非计划的 `# omega`，不能算作选中替换通过；没有原生选区的独立观察，原因未确认。上述较早试次没有验证原生选中替换、Find 焦点与完整重开的独立内容，不将用户的简短正常反馈扩大为这些场景均通过；后续固定场景的补充验收见下。

历史可视化失败根因仍未确认。真人拼音退出保存、输入法完整时序、VoiceOver、其他 macOS 与 Intel 仍未验收；不以本轮 Source 的 Chromium 修复替代这些结论。

### 2026-12-01：Source 固定场景原生验收通过

基于 `61e92a8ac6c2ef7aa7b1ccb2324b69f3c9d01090`，使用独立标识 `io.github.milo.sourceaccept037` 的普通 arm64 Release、默认 features、无诊断标记；沿用上述本机链接规避。临时文件初始全文为 `# alpha\n\nbody\n`，LF、无 BOM。工具先核对隔离进程、应用标识、完整文件路径和 Source 全文，再由用户分阶段操作：

1. 用户明确确认只选中 `alpha` 五个字母，英文输入 `omega` 并保存；独立读取磁盘，精确为 `# omega\n\nbody\n`，确认是替换而非追加。选区证据来自用户确认，不冒称工具独立观察到高亮选区。
2. 用户一次 `⌘Z` 并保存；磁盘逐字节恢复原文，Source AX 也读到 `# alpha\n\nbody\n`。原文 SHA-256 为 `cafb5b28643acf56550a33bcafa91a67cbf50e8b15a55bb33733df8e134c6a1f`。
3. 用户一次 `⇧⌘Z` 并保存；磁盘精确恢复 `# omega\n\nbody\n`，SHA-256 为 `c0e443ed0f540bd4e4be9121a6dfd88b219d438f83e180d1cca93145ec72b698`。
4. 用户关闭标签、从最近使用重开并确认正文，提供截图；工具独立通过 AX 核对同一完整路径和已保存状态，再进入 Source，全文与再次读取的磁盘完全一致。标签关闭动作由用户执行／确认，未声称工具观察了卸载瞬间。

因此，该固定场景的原生选中替换、一次撤销／重做、保存和标签关闭重开通过。它不是进程冷启动，不验证 Find 定位选区、跨模式统一撤销、全部输入／粘贴场景或其他平台，也不把 LF／无 BOM 样本扩大成 BOM／CRLF 验收。真人 IME 仍未验收，历史可视化异常根因仍未确认。

### 发布前验收清单

- [x] 固定 LF／无 BOM 小文件：用户确认 Source 选区后替换输入，一次撤销／重做，逐阶段核对实际落盘。
- [x] 同一固定场景：用户关闭标签并重开，独立 AX 正文及磁盘全文一致。
- [ ] 对本轮 Source 输入事件所有权变化进行真人 IME 验收；合成组合事件回归不计为完成。

已完成项仅限上述样本和证据来源，不将独立的 Source 修复或本次验收作为历史可视化异常已解决的依据。

## 复现入口

```sh
npm run build
npm exec vite -- preview --host 127.0.0.1 --port 1420
MILO_TEST_URL=http://127.0.0.1:1420 MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-find-history node scripts/test-find-history-browser.mjs
MILO_TEST_URL=http://127.0.0.1:1420 MILO_BROWSER=webkit MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-find-history-webkit node scripts/test-find-history-browser.mjs
npx vitest run src/editor/source/SourceEditor.test.tsx src/editor/milkdown/documentFind.history.test.tsx src/editor/milkdown/documentFind.test.tsx src/editor/milkdown/documentFind.cancellation.test.ts src/hooks/useDocumentSession.test.tsx
```

浏览器使用真实 App／编辑器／原生浏览器输入历史，IPC 和文件存储为模拟，不能替代真实磁盘与 AppKit 快捷键。精简调查、失败记录、textarea 对照、检查摘要及补丁保存在本轮仓库外目录，不制作应用／依赖／原始截图的大包。
