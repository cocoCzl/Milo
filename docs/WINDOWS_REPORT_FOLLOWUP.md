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

## 后续收尾：Source 挂载、Windows 系统 PDF 与流程图视口

以下结果追加在历史失败之后，不覆盖前面的未闭环记录。版本仍为 0.4.1 未发布；W-01 已通过结论及 W-03 固定自动保存设计不变。

### macOS Source 测试

最终历史失败 [49091194830](https://github.com/cocoCzl/Milo/actions/runs/49091194830) 是测试点击 Source 后立即在 `page.evaluate` 查询 textarea；产品的 `setSourceMode` 先异步稳定文档，再由 SourceLoader 懒加载并挂载 SourceEditor。按钮 click 完成不保证 textarea 已存在，选择器本身并未被产品 DOM 删除。

17ea4cf 改为活动 tabpanel 内按完整无障碍名称定位 Source textbox，明确等待 visible、检查唯一/connected/非 hidden/非零尺寸，再通过 locator.evaluate 测量。针对性入口 `MILO_SOURCE_MODULE_GATE=1` 阻塞实际 SourceEditor 模块请求，Chromium/WebKit 均观察到“Opening document…”且 textarea 尚未挂载；释放请求后均通过原有中文/长行/换行/字体/缩放/宽度/选择/清理几何断言。没有新增固定 sleep、放宽容差或修改产品 DOM。

修正后首次完整 CI [49097254687](https://github.com/cocoCzl/Milo/actions/runs/49097254687) 的双平台均通过，包括 macOS WebKit、Rust fmt/clippy/test 和原生构建，不是只跑该单测，也没有同 SHA 重跑。

### Windows 打印工具逐项修正

- [49096999535](https://github.com/cocoCzl/Milo/actions/runs/49096999535)：作用域修正已生效，但 Win32 WindowFromPoint 把透明 Select Printer 分组框报为 Preferences 按钮点击点。完整原始日志/截图保留；改用实际按钮 `&` 文案提供的系统助记键及窗口状态核对。
- [49098199262](https://github.com/cocoCzl/Milo/actions/runs/49098199262)：单独测量观察请求调试端点，但普通 Release 未提供端点，未进入系统打印。它不是普通 GUI/PDF 验收，后续与原生验证解耦；该路径默认关闭。
- [49099946524](https://github.com/cocoCzl/Milo/actions/runs/49099946524)：实际助记键已打开 Printing Preferences；其标题为通用标题，工具错误地要求打印机名，未点击 Print。改为核对隔离 runner 唯一设备 Name/DriverName 和真实 SysListView32 的项目数/选中索引，不修改默认打印机。
- [49101108759](https://github.com/cocoCzl/Milo/actions/runs/49101108759)：已验证选择 Microsoft Print to PDF 并执行实际 Print 助记键。Save Print Output As 已出现，但工具在切换瞬间把上一层 Print 的 `#32770` 误认成 Save；改为在原有等待上限内同时等待所属进程/窗口与真正的 Save 按钮。进入前后的原生状态、路径回读、阶段/耗时仍全部保留。

这些都是有具体现场依据的工具修正，不是反复运行直到变绿，未改变产品打印、关闭、恢复或保存机制。

### Mermaid：生成尺寸缺口与有边界的适配

固定最小样例为 `flowchart LR; A[Start]-->B[End]`。普通 Windows WebView2 的旧/新版 SVG 字节相同；节点最终 transform 正确，生成 viewBox 却排除了最终节点。产品 Read、HTML、打印预览均裁切，因此不是任务 CSS、foreignObject（数量为 0）或系统分页才造成。库 `setupViewPortForSVG` 直接以生成阶段根 SVG getBBox 设置尺寸；独立 Chromium151、Edge158 的开发/生产 Read 对照均正常，不能据此宣称所有引擎相同或单纯是版本问题。

5a7f0aa 尝试仅将库的临时测量容器移到视口内，本机通过但 [49101108759](https://github.com/cocoCzl/Milo/actions/runs/49101108759) 的实际 Windows HTML 仍为原错误 viewBox；9bbdb7b 用新提交撤回该无效实验，保留提交和失败证据，不改写历史。

48258be 在共用 renderMermaid 返回前，将**完整、已序列化且经过库清理的 SVG 快照**挂载并同步读取布局/边界。仅针对 `svg.flowchart` 且实际内容越过 viewBox 时，按原有 8px diagramPadding 重算 viewBox/最大宽度；正确结果原字节返回。没有统一扩大容器、overflow:visible、延时、全局原型补丁或依赖升级。非 flowchart，或含 foreignObject、嵌套 SVG、image/use/script 的图保留原路径；不宣称覆盖所有 Mermaid 图种。生成阶段内部为何在该 WebView2 状态下返回不同边界仍未完整解释，但“完整快照测量后尺寸正确”已被普通产品结果验证。

单测覆盖裁切修正、正确结果逐字节保留、变换保留、非目标图/外部资源排除、测量失败清理；Read/HTML 浏览器回归增加严格内容落在 viewBox 内的断言，三主题、原编辑历史/错误图表等断言保留。31 项针对性测试与本机 Chromium/WebKit 回归通过。

### 实际产品验证与剩余限制

48258be 双平台首次 CI [49111105852](https://github.com/cocoCzl/Milo/actions/runs/49111105852) 及普通安装回归 [49111105860](https://github.com/cocoCzl/Milo/actions/runs/49111105860) 通过。Windows 普通 Release HTML 为 24,640 字节，SHA-256 `0b37cb2330bffd27896858acaebc3fe082d65ba91d16cb1a542e458fc5495b4e`，正常退出后不变；viewBox `0 0 247.9765625 65` 完整包住内容 `{x:8,y:8,width:231.9765625,height:49}`，screen/print 均通过。

真正的系统 PDF 验证 [49111832805](https://github.com/cocoCzl/Milo/actions/runs/49111832805) 使用安装后 features=[] 的普通 Release，无诊断功能、探针或调试参数；主进程/打印宿主 PID、原生 Print 选择、Save Print Output As 路径、完整 PDF、正常退出码0和退出后同一哈希均核对。PDF Producer 为 **Microsoft: Print To PDF**，254,976 字节、两页，SHA-256 `b76988b45ee12bcd4b2fe733b1bf1cfa05beb650d14b7643b39a4757e0e569de`。Poppler 逐页检查：中文、四项任务未完成/已完成状态及删除线、表格、代码、完整 Start→End、第二页完整图片可见，无空白页；Read 实际截图的 Start/End 标签均可见，End 不再被 SVG 右边界裁掉（当前截图下沿仍是可滚动窗口边界，不能据此证明全图同时在屏幕内）。这个结论来自系统驱动，不是 Chromium page.pdf。

macOS 新普通 Release 构建通过，本机 Chromium/WebKit Read/HTML 回归通过；**修订后的 AppKit 系统 PDF 尚未完成**。本次 CUA 原生控制会话失效，绑定测试 app 的工具调用最终报 unknown/expired continuation，未绑定成功，已停止自动控制。前次修订前的 Quartz PDF 通过不能补填本次结果。最小人工入口仅为隔离 app 打开本轮 `tasks.md` → Read → 打印/存储 PDF，检查完整 Start→End、任务状态/删除线及两页中文/表格/代码/图片；不要求重做全套 macOS 清单。

本轮持久证据入口：`~/Documents/Milo-verification/2026-12-13/windows-export-closure/ARCHIVE_README.md`，最终 SHA/CI 状态与所有首次失败在入口逐项记录。旧归档、原 tmp、Node22 首次默认并发失败及历史大纲记录不变。WebView2 缺失、真实 UNC、企业策略、多档高 DPI、不同 Windows 版本继续未验证；本轮不准备 0.5.0。

## 2026-12-14：新版 macOS 系统 PDF 最小人工验收通过

本次只补齐上一轮待验项，不重复完整 macOS 人工清单、不修改产品源码。验收时 master 为 `4299103fc398e85967781ad3a87ad261e3ad95e9`；复用隔离普通 Release `Milo Export Closure.app`，构建源码 `48258beed17ab2172611c6cf2e28465f5808bd63`，两提交差异仅为验收文档和两个浏览器测试脚本，产品代码一致。版本 0.4.1、arm64、features=[]，二进制 SHA-256 `7a95bdc4373e6aac509601a8f59abb0a0a471306a7550f0c0b3324af0abcfcf1` 与先前构建审计相符，codesign 完整性核对通过；隔离标识为 `io.github.milo.exportclosure20261213`。

用户手动打开本轮合成 `tasks.md`、切换阅读并通过系统打印存储 PDF，保存后通知完成；没有再次尝试原生控制工具。文档 9,963 字节，SHA-256 `e74034d8e46b5e05d8b6954a9ff596d56cae7edac445fba3e9b309d03acfcf5e`，打印后未变。两份文件实际保存在合成文档旁，原件均保留：

- `/private/tmp/milo-export-closure-20261213/mac/tasks.md.pdf`：09:52:15 生成，47,396 字节，SHA-256 `db4b5f96ce8a4ef17c0dcd95043b2b36ea9ae964b920f1b6abacaad3dd6b8249`。
- `/private/tmp/milo-export-closure-20261213/mac/actual-macos-system.md.pdf`：09:52:59 生成，作为主要验收件，47,376 字节，SHA-256 `82a4ff25beb9e89d9b09e83732f82c92f48b30cdea7a91c8309f05973647de75`。上述时间均为北京时间。

两份 PDF 的 Creator 均为 **Milo Export Closure**，Producer 均为 **macOS Version 27.2.1 (Build 26B131) Quartz PDFContext**，A4、两页。来源核对基于打印前后的应用构建审计、用户手动操作路径和 PDF 元数据；完成后未观察到仍运行的对应测试进程，没有伪称自动捕获了打印时的进程/窗口。

使用 Poppler 将主要验收件以 144dpi、首份以 110dpi 渲染，四张页面图逐页视觉检查均通过：

- 第 1 页 Start → End 的两个节点、箭头、文字和边框完整；未完成/已完成及嵌套四项任务的标记正确，已完成项目有删除线。
- 中文段落、表格外边框和行列边线、`const product = "Milo"` 代码完整可见。
- 第 2 页本地图片完整；两份均未见裁切、内容缺失、异常分页或空白页。第 2 页没有可提取文字是图片页的正常情况，不能据此判断空白。

**本次新版 macOS 系统 PDF 最小验收通过**，补齐此前因原生控制不可用而保留的待验项；历史“尚未完成”记录与失败现场保持不变。仅覆盖本轮合成样例及该普通 Release，不扩展为所有 Mermaid 图种、完整 macOS/Windows 人工矩阵或正式发布批准。

持久证据入口：`~/Documents/Milo-verification/2026-12-14/macos-system-pdf/ARCHIVE_README.md`，含两份实际 PDF、每页截图、原路径/元数据、构建身份、验证 JSON 和 SHA256SUMS；原始文件及临时副本均保留。版本仍为 **0.4.1 未发布**，不创建标签、Release 或公开安装包；Windows 的 WebView2 缺失、真实 UNC、企业策略、多档高 DPI 和其他版本待验范围不变。

## 2026-12-16：第二轮及补充真人反馈（保存专项开始前）

基准仍为 c2687c3、普通 Release 0.4.1。维护者提供的 12 月 16 日第二轮总结记录 9 通过、1 部分通过、5 未测；随后《Milo补充测试报告\_2026-12-16.md》对剩余六项补回正常人工反馈：保存失败后继续编辑、多标签撤销重做、重复打开脏文件、外部冲突、隐藏恢复及 150% 布局。文件/截图/进程证据等级分别保留，不再将这些项目统一写成“未做人工操作”。其中 S-04 副本复核仍只读且字节未变，没有保留外部成功写入版本与冲突画面，仍需独立确定性回归；不是已确认异常覆盖。

四个新草稿样本实际只有一个扩展名；退出样本 D 的基础名与操作指引不同、输入框未留存，不据此宣称此前 `.md.md` 已定位/修复。禁止自动折叠合法的重复 `.md` 名称。Edge 选字/复制/搜索据人工反馈可用，独立核验仍发现三页 PDF 无原生文字层；阅读器如何获得文字未知，不改写为内容丢失或所有阅读器均不可选字。

本阶段只处理保存目标与冲突：原生返回路径不再追加扩展名；无支持扩展名时明确拒绝、不写其他目标。macOS/Windows 不同目标 Save As 先只读捕获 B，另一次明确确认绑定该版本，再复核并传入 B 基线；取消或变化不写入，不能用源 A 或确认后任意新 B 作为授权。其他已打开标签的目标拒绝覆盖，保存选择期间原生打开请求保留至队列恢复消费。新目标使用排他提交，防止检查为不存在后外部创建的目标遭覆盖；已有 macOS Safe Save V2 不改为 rename，不删除原文件、不取消基线、不失败降级。最后检查到提交仍不构成通用文件系统 CAS，K-02 既有限制保留。

对应前端/Rust/浏览器回归与普通安装版 Windows 原生验证分别记录。本地 Node 24 默认并发首次 883/883、Rust 59/59，以及 Chromium/WebKit 定向保存/退出/冲突/导出通过；历史 Node 22 默认并发首失败和新浏览器工具的对话框契约错误均保留。Windows 和 macOS 原生结果以本轮最终 SHA 的归档记录为准，此段不预填通过；版本仍为 0.4.1 未发布。

专项追加：定向前端用例先确认“保存失败 → 外部冲突 → 明确重新载入”后旧 saveError 仍保留，后续自动保存被抑制；首次失败日志已保留。最小修复仅在成功载入外部版本时清除旧保存/操作错误，不清除失败重载的保护，不新增自动保存开关。含原生打开请求在保存选择期间保留的新增回归，本机 Node 24 默认并发现为 885/885；上述 883/883 保留为较早源码阶段结果。

Windows 普通安装版首轮 `49761396137` 已实际核对无扩展名、md、markdown、大小写扩展名、中文/空格/#/% 及原生默认文件名的输出字节。随后停在系统 Confirm Save As：标准 Win32 `&Yes` Button 在 UIA 中为 Pane，测试只按 UIA Button 查找，未发送确认；原文件/截图/原生窗口控件与失败日志保留，不认定为产品保存失败。第二轮同一工具边界仍失败，最后一次定向验证改为实际标准控件和已观察到的 `&Yes` 助记键，不增固定等待。普通 Release 无调试端点已确认不可用，最后一轮不再重试，不能将最终文件/源码一致性核对冒充已采集完整原始 IPC 返回路径。

macOS 普通 Release 隔离构建成功（明确记录本机既有 LINKEDIT 错误及临时 strip=none 工具链适配）。CUA 本次成功绑定新隔离应用，但原生 Return/Escape 输入重置 GoTo 字段、建议项动作未导航，未打开样例/执行保存，已停止控制并保留现场说明；不记作产品失败或原生保存通过，不用 Rust/浏览器结果代替这项 GUI 验收。
