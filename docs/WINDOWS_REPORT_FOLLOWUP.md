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

`test-task-export-browser.mjs` 生成真实产品 HTML（浏览器入口原生 IPC 模拟），独立 Chromium/WebKit 打开，检查 screen/print 可见盒宽、checked 状态、删除线及嵌套任务，保留截图；Chromium 实际打印 PDF 后用 Poppler 渲染每页检查。本机样例的表格/代码/Mermaid/图片显示正常；Windows 的 SVG 存在检查不能证明未裁切，见下文逐页复核。基线及修复后 HTML/PDF 并列保留，不只检查 data 属性。Windows 安装脚本另外操作普通产品导出实际 HTML，再以独立 Chromium 生成 PDF。**该 PDF 不是 Microsoft Print to PDF**；修复后系统原生打印到 PDF 仍需 Windows 用户定向复核，不把浏览器 PDF 当成该项通过。macOS Chromium/WebKit 及既有导出回归继续保留。

8198e72 的普通安装回归终于完成全部退出矩阵、只读失败保护和真实 HTML 导出，正常 OS 粘贴的路径与磁盘全文均核对通过。逐页检查其实际导出 HTML 打印的 PDF：四项任务状态/删除线、表格/代码/图片正确，但 Mermaid 的 End 被裁切，原检查只确认 SVG 存在，不能据此说布局通过。Windows SVG viewBox 为 `-55.83203125 -32.5 213.49603271484375 73`，End 节点中心 x 为 196.8203125，超出右界。仅增加一次 c500007 已安装普通旧版、同合成文档的导出对照；记录实际几何和 PDF，不因旧版或当前自动化绿色忽略画面。若旧版同样发生，列为既有待修项，不扩大本轮产品修改。

## W-03：固定自动保存，不新增开关

现有设计为已命名且可写文档空闲后自动保存，未命名草稿定期写恢复副本；没有自动保存偏好设置。本轮保持该设计，修正 Windows GUI 清单，在自动保存开启的条件下测试外部修改、保存时序及退出。未命名脏草稿用于退出三选；已命名可自动保存文件退出时可能先保存后退出，不应强求确认框。需要用户控制自动保存时应另行设计，不在本轮混入。

## W-04：平台文案

Windows 中英文分别为“在文件资源管理器中显示”/“Show in File Explorer”；macOS 保留 Finder，其他平台用文件管理器通称。只改文案选择，不修改 revealItemInDir 行为；文案通过不等于所有系统文件管理器交互通过。

## 历史测试结果与发布边界

报告中的 Node 22.23.2 默认并发首次 855/857：App 恢复重试找不到文本框、长文档原始 HTML 检查超过 5000ms；`--maxWorkers=2` 后 857/857。首失败保留，根因未确定，Node 22 与 CI Node 24 差异未单独排除。不能因本轮 CI 通过写成 Windows 所有默认并发均通过。依赖安装 CRLF 两次失败同样保留，非本轮扩大修复内容。

0.4.1 仍未发布，不准备 0.5.0，不创建标签、Release 或公开新安装器。Windows workflow 在隔离 runner 内构建和安装普通 Release，仅上传 JSON/截图/HTML/PDF 等验证证据，不上传新 exe；不移除或替换既有测试资产。源码正常小提交到 master，不新建分支。原用户报告仍作为未跟踪文件保留，不擅自提交。

证据入口：仓库外 `~/Documents/Milo-verification/2026-12-12/windows-report-followup/ARCHIVE_README.md`。原生 Windows、浏览器模拟 IPC、Rust 文件测试、PDF 渲染与尚未完成的人工作业逐项记录，未执行项目不写为通过。
