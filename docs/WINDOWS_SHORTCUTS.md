# Windows 快捷键一致性（0.4.1 未发布开发版本）

`src/lib/shortcut.ts` 只负责轻量平台显示和 `aria-keyshortcuts`：macOS 保留 ⌘/⌥/⇧，Windows 使用 Ctrl/Alt/Shift；Linux/未知宿主显示 Control，不对所有平台作字符串全局替换。没有新增依赖。事件处理仍使用现有主修饰键和 Tauri `CmdOrCtrl` accelerator。

| 操作                          | macOS        | Windows                  | 实际入口                                                               |
| ----------------------------- | ------------ | ------------------------ | ---------------------------------------------------------------------- |
| Quick Open                    | ⌘P           | Ctrl+P                   | 原生菜单；WebView keydown；无文件夹时先选文件夹                        |
| 打开/打开文件夹               | ⌘O / ⇧⌘O     | Ctrl+O / Ctrl+Shift+O    | 原生菜单 CmdOrCtrl+O / CmdOrCtrl+Shift+O；Windows WebView 补同组合入口 |
| 保存/另存为                   | ⌘S / ⇧⌘S     | Ctrl+S / Ctrl+Shift+S    | 原生菜单及会话 keydown，现有保存/选择框去重                            |
| 专注模式                      | ⇧⌘F          | Ctrl+Shift+F             | 原生菜单及 App keydown                                                 |
| 文内查找                      | ⌘F           | Ctrl+F                   | 原生菜单与活动编辑器；Source 不接受 Shift/Alt 扩展组合                 |
| 侧栏                          | ⌘\           | Ctrl+\                   | 原生菜单                                                               |
| 文档缩放                      | ⌘+ / ⌘− / ⌘0 | Ctrl++ / Ctrl+- / Ctrl+0 | 原生菜单及 App keydown；WebView 也接受主修饰键加 =                     |
| 剪切/复制/全选/粗体/斜体/链接 | ⌘X/C/A/B/I/K | Ctrl+X/C/A/B/I/K         | 原生/编辑器 keymap；链接由活动编辑器处理                               |

修正位置包括侧栏 Quick Open、更多菜单的打开/文件夹/另存为/专注、专注/侧栏/保存 tooltip、设置页缩放说明，以及编辑器右键菜单。可见提示和无障碍主修饰键按同一宿主生成，不再将 Meta+P 与 Control+P 一起当成 Quick Open 的平台说明。原生菜单 accelerator 没有换成文字显示工具或另建一套键盘映射。

实际行为缺口与最小修改：Source 查找原来未排除 Shift/Alt，会将用于专注的 Ctrl/⌘+Shift+F 同时当成 Find；现在仅接受自己的组合，并回归普通 Find。App 原生命令与部分 keydown 原来未完整检查对话框、关闭和组合状态；现在在这些边界拒绝工作区命令，同时忽略重复、已消费的相关 WebView 事件。保存内部稳定快照/排队/冲突实现和 macOS 原生关闭语义不改。原生菜单事件没有 KeyboardEvent，依据当前会话组合状态及对话框/关闭状态处理，不用时间阈值去重或延长 sleep。

## 验证范围

- 单测：两平台标签与 ARIA、右键菜单、缩放、Source Find/Focus 分离、单次切换、repeat/Alt/组合状态、设置与脏文档关闭确认保护；原有会话保存/关闭测试继续运行。
- `scripts/test-shortcuts-browser.mjs`：两种平台标识、实际 App/Source 编辑器和浏览器键盘，IPC 为合成 harness；Chromium/WebKit 纳入 macOS CI，不能称作 Windows 原生按键验收。
- `scripts/test-windows-shortcuts.ps1`：独立 NSIS 安装作业中，对安装的普通 Release Milo 使用 Win32 **SendInput OS 注入**，先确认前台窗口；观察 Ctrl+Shift+F 往返单次切换，以及 Ctrl+O、Ctrl+Shift+O、Ctrl+Shift+S、首个 Ctrl+P 的实际原生选择框与单次 Escape 返回。不是 DOM `dispatchEvent`、诊断 feature 或实例探针，也不是物理键盘/真实 IME 验收。前台不可取得则明确 unavailable，动作失败记录 failed，不用模拟替代。具体是否通过以对应 SHA 的原始报告为准。

实测 `21ae3ab` 与补窗口证据的 `6531c55` 中 Ctrl+Shift+F 往返通过，但 Ctrl+O 后没有产品原生文件选择框，前台仍是主窗口。这是明确的操作失败；没有改原生 accelerator。Windows WebView 因此补 O/Shift+O 入口，原生菜单/界面共用选择框 pending 标记，防止同一请求多次弹框；macOS 仍用原入口。首次失败、窗口证据与修复后的结果分别保留。显示正确、浏览器模拟通过、OS 注入通过与完整实机人工验收分别记录。新 NSIS 包继续由独立 Windows runner 普通 Release 构建，不触发现有 Release 工作流；macOS DMG/发布门禁和版本来源不变。

完整人工清单见 [Windows GUI 验收](WINDOWS_GUI_ACCEPTANCE.md)。本轮不恢复 IME/内存/大纲调查，不增加 MSI、ARM64、更新器、标签或 Release，不修改公开下载。证据入口：`~/Documents/Milo-verification/2026-12-10/windows-shortcuts/ARCHIVE_README.md`，最终源码 SHA、CI/NSIS 结果及实际限制在该处保留。
