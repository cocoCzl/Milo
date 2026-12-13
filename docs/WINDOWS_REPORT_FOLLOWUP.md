# Windows 实机报告跟进（2026-12-12，0.4.1 未发布）

依据维护者提供的 `Milo测试总结_2026-12-12.md`，测试对象是 c500007 的已安装普通 Release，Windows 11 26200、150% 缩放、WebView2 158.0.4370.61。本机仅取得总结 Markdown；其相对链接的 `Milo测试记录_2026-12-12` 目录未随报告出现在仓库，不声称已查看那些截图/HTML/PDF。原报告和首次失败记录不改写，不把“部分通过”升级成完整通过。

## W-01：原生菜单退出绕过保护

锁定 muda 0.19.3 的 Windows 预定义 Quit 直接 `PostQuitMessage(0)`，不是 Tauri 的 cancellable ExitRequested 请求；原先产品虽然有 ExitRequested/complete_close 保护，这个菜单入口仍会结束事件循环。恢复副本可读不能代替退出批准。

基线 workflow `windows-quit-baseline.yml` 下载已有 c500007 普通 NSIS（固定 SHA-256），在隔离 Windows runner 真实安装，使用系统菜单 WM_COMMAND、鼠标和 Unicode 输入。最初三次测试准备失败分别为 NSIS 路径分隔符、Source 按钮不提供 UIA InvokePattern、Unicode LF 不产生 Enter；均未到 Quit，不是产品复现。截图显示实际缺换行，改为系统 Enter，保留严格全文核对，不加 sleep 或容差。第四次运行 [48975477917](https://github.com/cocoCzl/Milo/actions/runs/48975477917) 成功复现：脏 Source 全文已核对，Quit 后进程 exit 0、不是隐藏、没有确认。其“passed”只表示缺陷复现成功，不表示退出保护通过。

最小修复：仅 Windows 使用自定义 Quit 菜单 ID，原生回调直接进入现有 `request_close("quit")`。前端未就绪则保留请求，就绪后重放；取消清除请求，只有现有 complete_close 才批准 app.exit。没有增加延时、强制恢复或 blanket 禁止退出。macOS 仍用原预定义 Quit、macos_termination、Opened/Reopen、窗口隐藏路径，没有修改它们。

安装后的普通 Release 回归在 `test-windows-menu-quit.ps1`，不用实例探针：干净退出、单脏取消后继续编辑、混合干净/多个脏标签逐个确认、保存并退出及磁盘全文、明确放弃、真实只读失败后保留原字节/可见窗口/本地内容、取消可编辑。窗口 X 隐藏与菜单 Quit 退出分别核对。最终是否通过以对应源码的实际 runner 报告为准，不能用脚本存在或单测通过替代。

修复后首轮 [48975769111](https://github.com/cocoCzl/Milo/actions/runs/48975769111) 已出现确认框，但测试在点击取消后报 Source 不可用，未完成后续分支。原始截图显示 runner 终端遮挡应用、底部取消按钮接近任务栏；UIA 仍能读到确认框，不能把这轮写成取消通过。测试驱动改为最大化到桌面工作区、核实前台与点击点未遮挡，并等待实际 Source 出现；不增加固定 sleep，不改变产品窗口尺寸或退出逻辑。首次失败证据保留。

[48977995207](https://github.com/cocoCzl/Milo/actions/runs/48977995207) 已通过单脏取消后编辑、多个脏标签逐项放弃/取消、干净退出、保存退出并核对磁盘全文。只读失败保住原文件和窗口，但测试取消后立即读 Source 的断言失败；随后原始截图仍完整显示 `UNSAVED_AFTER_WRITE_FAILURE`。这次不能记作全通过或内容已丢失。该分支改为等待严格相等的可访问 Source 全文，截图同时保留 Edit 的实际值，之后才继续编辑；不修改产品保存或关闭逻辑。

[48978674844](https://github.com/cocoCzl/Milo/actions/runs/48978674844) 的保存退出等待超时，原始截图显示仍停在 Save As，文件名只有 `D:\a\_temp\milo-nsis-verifi` 前缀和自动补全列表，未生成目标文件，不能认定为产品保存后不退出。文件选择框自动化改为确认所属进程/原生对话框、等待实际可用的文件名 Edit，通过该标准控件设置并完整读回路径，再发送 OS Enter；不用无检查的 Unicode 输入突发或重试。文字编辑仍用系统输入。此轮双平台 CI 通过，安装 GUI 回归失败照实保留。

后续原生测试驱动失败同样保留：[48983431904](https://github.com/cocoCzl/Milo/actions/runs/48983431904) 使用了不适合跨进程 Edit 的 GetWindowText，路径读回超时，改用 WM_GETTEXT；[48983814886](https://github.com/cocoCzl/Milo/actions/runs/48983814886) 在第二份新草稿输入时超时，最终新 Source 值为空。脚本的 PostMessage 只排入菜单动作，旧 Source 仍可能暂时可访问；新建后必须等实际标签数量增加，输入前必须等实际键盘焦点。没有改为设置产品内部 Source 或删掉全文断言。双平台 CI 与普通应用安装回归仍分别记账。

[48988925766](https://github.com/cocoCzl/Milo/actions/runs/48988925766) 新标签和第二份文本已出现，截图及 UIA Value 均为完整 `SECOND_DIRTY_002`，但等待谓词在 UIA 暂时不可见时先对 null 调用 Replace，抛异常而未继续观察。补充空值短路，仍须精确全文相等才继续，不重发输入。此轮双平台 CI 通过，普通安装回归因驱动异常未完成，不算全通过。

[48992996180](https://github.com/cocoCzl/Milo/actions/runs/48992996180) 经 WM_SETTEXT 设置的文件名已完整读回，进程退出但预期路径不存在，未记录实际保存位置，不能宣布保存成功，也不能仅凭此归因产品写入。原生 Edit 的显示值与 IFileDialog 内部文件名可能未同步；下一次使用正常 OS 剪贴板粘贴，保留完整路径读回和磁盘全文断言，并在失败时归档合成 runner 的设置路径与仓库状态。没有修改产品保存实现、删除断言或重试覆盖原文件。

## W-02：任务状态的导出表示

产品导出用 schema DOMSerializer 构造独立 HTML，并不包含编辑区 task node view 和 CSS；原来只剩 data-checked，离开 Milo 后既无标记，也无删除线。新增独立导出 DOM 的 disabled checkbox，按原 checked 状态序列化，并为屏幕/打印设置任务布局及完成项删除线。只影响脱离编辑器的导出 DOM，不改编辑区任务交互或 schema。

`test-task-export-browser.mjs` 生成真实产品 HTML（浏览器入口原生 IPC 模拟），独立 Chromium/WebKit 打开，检查 screen/print 可见盒宽、checked 状态、删除线及嵌套任务，保留截图；Chromium 实际打印 PDF 后用 Poppler 渲染每页检查。本机样例的表格/代码/Mermaid/图片显示正常；Windows 的 SVG 存在检查不能证明未裁切，见下文逐页复核。基线及修复后 HTML/PDF 并列保留，不只检查 data 属性。Windows 安装脚本另外操作普通产品导出实际 HTML，再以独立 Chromium 生成 PDF。**该 PDF 不是 Microsoft Print to PDF**；该阶段修复后的系统原生打印到 PDF 尚未完成，不把浏览器 PDF 当成该项通过。macOS Chromium/WebKit 及既有导出回归继续保留；本轮后续见 2026-12-13 跟进与归档入口。

8198e72 的普通安装回归终于完成全部退出矩阵、只读失败保护和真实 HTML 导出，正常 OS 粘贴的路径与磁盘全文均核对通过。逐页检查其实际导出 HTML 打印的 PDF：四项任务状态/删除线、表格/代码/图片正确，但 Mermaid 的 End 被裁切，原检查只确认 SVG 存在，不能据此说布局通过。Windows SVG viewBox 为 `-55.83203125 -32.5 213.49603271484375 73`，End 节点中心 x 为 196.8203125，超出右界。仅增加一次 c500007 已安装普通旧版、同合成文档的导出对照；记录实际几何和 PDF，不因旧版或当前自动化绿色忽略画面。若旧版同样发生，列为既有待修项，不扩大本轮产品修改。

## W-03：固定自动保存，不新增开关

现有设计为已命名且可写文档空闲后自动保存，未命名草稿定期写恢复副本；没有自动保存偏好设置。本轮保持该设计，修正 Windows GUI 清单，在自动保存开启的条件下测试外部修改、保存时序及退出。未命名脏草稿用于退出三选；已命名可自动保存文件退出时可能先保存后退出，不应强求确认框。需要用户控制自动保存时应另行设计，不在本轮混入。

## W-04：平台文案

Windows 中英文分别为“在文件资源管理器中显示”/“Show in File Explorer”；macOS 保留 Finder，其他平台用文件管理器通称。只改文案选择，不修改 revealItemInDir 行为；文案通过不等于所有系统文件管理器交互通过。

## 历史测试结果与发布边界

报告中的 Node 22.23.2 默认并发首次 855/857：App 恢复重试找不到文本框、长文档原始 HTML 检查超过 5000ms；`--maxWorkers=2` 后 857/857。首失败保留，根因未确定，Node 22 与 CI Node 24 差异未单独排除。不能因本轮 CI 通过写成 Windows 所有默认并发均通过。依赖安装 CRLF 两次失败同样保留，非本轮扩大修复内容。

0.4.1 仍未发布，不准备 0.5.0，不创建标签、Release 或公开新安装器。Windows workflow 在隔离 runner 内构建和安装普通 Release，仅上传 JSON/截图/HTML/PDF 等验证证据，不上传新 exe；不移除或替换既有测试资产。源码正常小提交到 master，不新建分支。原用户报告仍作为未跟踪文件保留，不擅自提交。

证据入口：仓库外 `~/Documents/Milo-verification/2026-12-12/windows-report-followup/ARCHIVE_README.md`。原生 Windows、浏览器模拟 IPC、Rust 文件测试、PDF 渲染与尚未完成的人工作业逐项记录，未执行项目不写为通过。

## 2026-12-13：W-02 导出验证跟进

本轮从 b2b7ce6 继续，只修改验收工具和说明；未修改产品导出、保存或退出实现。W-01 已完成的原生退出结论、macOS Opened/Reopen/隐藏窗口路径及 W-03 固定自动保存设计保留。

### HTML 超时现场与工具修正

单独执行 [49085744394](https://github.com/cocoCzl/Milo/actions/runs/49085744394)，使用该 SHA 重新构建并安装的普通 Release、同一合成文档，无前置退出/快捷键矩阵。完整 `stages.jsonl`、原生日志、UIA/桌面/进程/文件现场均在清理前留存：

- 7.187 秒时前台是 **Select Folder**，不是 Save As。脚本把 `actual-product-export.html` 填入 Folder 栏；截图明确显示 `Path does not exist`，后台焦点为 Quick open。
- HTML 文件等待耗时 45.184 秒，主进程及 WebView 仍在，主窗口 `Hung=false`；失败后的进程清理仅 38 毫秒。这不是 WebView/进程退出等待造成的超时，也未真正验证 HTML 写入失败。错误的对话框没有进入目标文件的产品导出写入链。
- 原工具只判断同进程 `#32770`，会把文件夹框误认成保存框；点击也只检查可访问矩形位于产品窗口内，没有确认坐标下的实际目标。历史失败未记录点击瞬间的命中控件，因此误触的瞬时几何原因仍有不确定性，不能仅凭之后通过就认定全部根因已解释。

383d47c 的工具修正使用 UIA `FromPoint` 与 RuntimeId 核对实际命中元素及所属窗口，等待连续两次一致的可见矩形/命中状态后只发一次 OS 点击；保存前核对标准确认按钮确为 Save，保存后等待对话框消失。没有增加单项等待时限、固定 sleep、重发点击或放宽断言。

仅运行一次修订后的独立验证 [49087220456](https://github.com/cocoCzl/Milo/actions/runs/49087220456)，通过。`clicks.jsonl` 记录实际命中 More actions 和 Export HTML，`dialog-purpose.json` 为 Save As / &Save。完整 HTML 24,612 字节，SHA-256 `6756ac58c2eb23b5a8b1822486488f84d0a2e86f6cd17a8b175ae382666d8e92`；文件等待 15ms、普通 Quit 282ms、总计 9,965ms，exit 0，退出后哈希未变。四项任务的勾选状态/删除线通过独立 HTML 屏幕与打印渲染，生成的 Chromium PDF 两页另行渲染复核；这部分不是 Windows 系统 PDF。

同 SHA 的综合安装作业 [49087189562](https://github.com/cocoCzl/Milo/actions/runs/49087189562) 在前置退出矩阵的 `full source publication` 等待失败，现场显示第二份新 Source 为空，尚未进入 HTML 测试。该失败保留，不能写成综合全通过，也不能据此宣称 W-02 写入失败或推翻此前 W-01 已通过的原生产品结论。

### macOS 实际导出与 Mermaid 边界

隔离普通 Release（features=[]；仅临时应用名/标识隔离用户配置）实际完成 Read、HTML 导出、AppKit `PDPrintPanel → PDF → Save as PDF`。系统 PDF 是 Quartz 生成的两页、40,345 字节，SHA-256 `b91aaba0e80718fa2edc7c80e6fcf5734ea8df62dd32c7aec5d95e0e7e308b05`。逐页渲染可见四项任务的未完成/已完成状态与删除线、表格边线、代码、完整 Start→End、第二页完整图片，无空白页。实际 HTML 在独立 Chromium/WebKit 的 screen/print 复核通过，两类 PDF 明确分开。

本机默认 Apple 链接器的 proc-macro LINKEDIT 校验失败，另一个 SDK27.2 + LLVM 尝试也失败，原日志保留。最终仅用本机已有 SDK26.5 + Rust 自带 LLVM 链接器构建成功，未修改项目依赖、源码或全局工具链。不能把前两次失败写成默认本机构建通过。

同一合成文档为 9,907 字节，SHA-256 `f4c622138ed85e6c206de0472e3f918f2425cd442d9273bbddac3f7f93f07750`。Windows 旧版与新版 SVG 字节一致，新的独立普通 Release HTML 再次出现 viewBox `-55.83203125 -32.5 213.49603271484375 73`；内容边界为 `{x:8,y:8,width:231.9765625,height:49}`，右端超出 viewport，屏幕和 print 均裁切。macOS 实际 HTML/打印缓存为 `0 0 247.28125 64.59375`，内容在边界内，Read 与实际系统 PDF 完整。因此 Windows 问题至少已存在于生成的 SVG viewport，不是本轮任务列表 CSS 才引入、也不只发生在系统分页。尚不能说明 Mermaid 生成该错误边界的完整原因，本轮不靠 overflow、容差或延时伪装修复。

### Windows 阅读与系统打印的真实入口

普通已安装 Release 的首次系统打印观察 [49087682781](https://github.com/cocoCzl/Milo/actions/runs/49087682781) 再次完成 HTML 导出并正常退出，之后独立启动同一合成文档：Read 的实际截图可见 Mermaid Start/箭头，End 被截断；产品打印预览同样裁切。UIA 中存在 Start/End 文本不等于可见，因此以截图和 SVG 边界为准。

从 WebView 打印 UI 的实际 `Print using system dialog… (Ctrl+Shift+P)` 进入 Windows `#32770 / Print`，已记录桌面与原生控件。首次脚本错误地仅按 ComboBox 读取打印机，实际窗口是 `SysListView32 / FolderView`，传统原生按钮在该 runner 的 UIA 中均暴露为 Pane；6.696 秒即停止并保留现场，没有生成系统 PDF，不能记作产品打印失败或系统 PDF 通过。针对这份现场，后续入口改为点击真实原生 Preferences 按钮，必须观察到当前选中的 Microsoft Print to PDF 驱动属性标题，取消返回后才确认 Print。按钮按 HWND/ID/文案/可见与可用状态/实际命中校验，不假定默认打印机，不改用浏览器 Save as PDF。限一轮针对性验证，其完整结果及最终 SHA 的 CI 见本轮持久归档入口；若未生成可核验的系统 PDF，保持未通过/待验，不因入口存在而补填。

最后一轮 [49089719694](https://github.com/cocoCzl/Milo/actions/runs/49089719694) 使用 8d2125d 的普通已安装产品，HTML 再次成功并正常退出；Read 和产品打印预览仍裁切。系统 Print 截图已明确显示选中 Microsoft Print to PDF，实际 Preferences 按钮 HWND/ID 1010/可见/可用均存在。新增测试函数却在等待回调中复用了 `$Label`，被 `Wait-Observed` 的动态作用域同名参数覆盖，导致按钮过滤不匹配；等待 30 秒后失败，总计 37.857 秒，没有点击 Print，也没有生成系统 PDF。这是本轮新增的验收工具错误，不能归为产品打印失败。修正参数名为 `$ButtonLabel`，但按预先限定次数不再重跑原生打印；修订后的完整系统 PDF 流程仍未执行验证，不能记为通过。之前因同一现场证明 Print 来自 WebView2 子进程，在原生阶段开始前取消的构建 49088655395 单独保留，不计为产品/打印验收执行。

8d2125d 的普通产品综合安装回归 [49089627962](https://github.com/cocoCzl/Milo/actions/runs/49089627962) 通过：普通 features=[]、安装/重复安装/卸载、既有退出矩阵、实际 HTML 24,612 字节与正常退出后同一哈希；该作业没有系统 PDF 验收。最终源码双平台 CI 与各次 SHA/状态均归档，未重跑直到变绿。**W-02 的 Windows HTML 已闭环，Windows 系统 PDF 未闭环；Mermaid 未修复。**

本轮证据入口：`~/Documents/Milo-verification/2026-12-13/windows-export-followup/ARCHIVE_README.md`；含完整原始失败、阶段/耗时、实际 HTML、系统 PDF、每页图片、构建审计和 SHA256SUMS。原 `/private/tmp` 文件和 2026-12-12 历史归档保留。WebView2 缺失、真实 UNC、企业策略、多档高 DPI 与其他 Windows 版本继续未验，不因单一 runner 通过扩大结论。
