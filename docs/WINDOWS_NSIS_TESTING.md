# Windows x64 NSIS 测试包（0.4.2 未发布开发版本）

当前 `master` 的 0.4.2 主要用于验证稳定性、性能、内存占用和跨版本升级。0.4.1 未对外发布，公开下载仅提供 macOS v0.4.0。Windows 正式支持仍计划在 0.5.0 提供。当前 NSIS 作业的 Actions artifact 只含验收证据和构建元数据，保留 14 天，有仓库访问权限者可以下载。安装器不上传。

## 配置与构建边界

锁文件当前为 Tauri 2.11.5、tauri-build 2.6.3、Tauri CLI 2.11.4，不升级依赖。`tauri.windows.conf.json` 只在 Windows 合并：NSIS、已有 ICO、当前用户安装、英文/简体中文、GPLv3 许可证页、禁止降级。不添加 MSI、ARM64 或自动更新；基础配置的产品 Milo、identifier `io.github.milo.editor`、版本来源保持不变。macOS DMG、Universal 构建和 release workflow 门禁原样保留。

在装好[开发工具](DEVELOPMENT.md#环境与启动)的 Windows x64 主机上，从仓库根目录执行与 [NSIS 工作流](../.github/workflows/windows-nsis.yml)一致的普通 Release 构建。

```sh
npm ci
npm run tauri -- build --config src-tauri/tauri.windows.conf.json --target x86_64-pc-windows-msvc --bundles nsis --ci -- --locked --no-default-features
```

指定目标后安装器位于 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。工作流的 `scripts/build-windows-nsis.ps1` 还依赖 64 位 PowerShell、7-Zip 和 runner 临时目录。日常开发只需上方构建命令。

没有 `--debug`、`instance-test`、`diagnostics` 或 `native-test`。构建脚本额外检查实际 Cargo 产品 fingerprint。完整验收和保存专项分别在全新的 Windows runner 上自行构建、校验并安装普通 Release。安装器只留在各自的临时 runner 上，公开 Actions 只上传合成验证证据和构建元数据。普通双平台 CI 继续独立执行。该 workflow 只有 contents:read，没有发布权限、标签触发或 Release 上传步骤，不调用现有 release workflow。

两个作业都必须通过，任一失败不会取消另一作业。两个作业都执行包含跨会话及只读场景的 14 项保存验收。`full` 另验快捷键、菜单退出、HTML、系统打印、直接 PDF、同版本重装及卸载。仅在验收环境用 pypdf 检查直接导出的文字，应用不依赖 Python。`save` 通过 `-SaveOnly` 在安装后直接执行中文界面跨会话取消、明确替换、只读解除与跨标签保护，以及原保存矩阵，成功后验证卸载。仅在一次性 Windows Actions 环境运行，脚本会归档切换合成配置，切勿在日常账户运行。

保存专项证据位于 `windows-x64-save-verification` 的 `milo-nsis-verification/save-targets`。先查 `save-target-native-report.json`，再按用例查看 `events.jsonl`、截图和 `case-result.json`。用例分别记录实际按钮、完整路径、编辑器标记、进程退出及磁盘字节。独立文件系统通知只能证明系统观察到了属性变化，不能证明 Milo 内部回调已完成。检查点之间的瞬时写入和写入进程身份也不能由终值哈希确定。

构建脚本保留源码 SHA、完整命令、CLI/Rust 版本、普通应用/安装器的版本资源、PE 架构、图标、签名状态、字节大小和 SHA-256、实际生成的 NSIS 脚本及许可证校验值。普通 Release 应用必须为 GUI 子系统，避免附带控制台。锁定 Tauri 打包器临时将普通 exe 的唯一 `__TAURI_BUNDLE_TYPE_VAR_UNK` 标记改为 `NSS` 放入安装器，再还原构建目录 exe；因此脚本用 runner 现有 7-Zip 提取真实包内应用，逐字节哈希核对它与普通构建仅有该标记差异，安装后哈希必须等于实际包内应用，不能拿还原后的 exe 哈希误报。NSIS 的安装器引擎本身可为 x86，**安装的应用必须是 AMD64 (0x8664)**；不能仅凭安装器 PE 头推断应用架构。

## 跨版本升级基线

后续 Windows x64 **0.4.1 → 0.4.2** 验证固定使用 0.4.1 最终源码 `7aa9f3ff1905b2917b7447f782d8f282c61eed62`。本轮只记录基线，尚未执行跨版本升级。不能用更早的 0.4.1 构建或同版本重装代替。

[原 NSIS 作业](https://github.com/cocoCzl/Milo/actions/runs/52917220452)在两台独立 runner 上分别构建了普通 Release。现有归档保留了构建报告及校验文件，未找到对应安装器。下表是当时两个安装器各自的记录。

| 作业   | 字节数    | 安装器 SHA-256                                                     |
| ------ | --------- | ------------------------------------------------------------------ |
| `full` | 3,833,306 | `680619b6f2f0070b871f38876e79c78c1f8e1b1a14dcf8f2096bb663d4b81929` |
| `save` | 3,837,877 | `fefb7bf833916ec9eb7d126f6d733df8a786815f6bcd4de699074a618753859d` |

后续需要重建时，在独立的干净 Windows x64 runner 上用 `actions/checkout` 的 `ref` 指定上述完整 SHA。准备 Node.js 24、MSVC Rust 目标、7-Zip 和 64 位 PowerShell，在该次检出的根目录运行以下命令。

```powershell
$ErrorActionPreference = 'Stop'
if ((git rev-parse HEAD).Trim() -ne '7aa9f3ff1905b2917b7447f782d8f282c61eed62') { throw 'Wrong baseline' }
node scripts/check-release-version.mjs v0.4.1
if ($LASTEXITCODE -ne 0) { throw 'Unexpected source version' }
npm ci
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed' }
$output = Join-Path $env:RUNNER_TEMP 'milo-041-7aa9f3f'
./scripts/build-windows-nsis.ps1 -Output $output
Get-FileHash (Join-Path $output 'Milo_0.4.1_x64-setup.exe') -Algorithm SHA256
```

保留此次构建的 `build-report.json` 和实际 SHA-256，核对源码、版本、x64 架构和空产品功能集。将重建包标为同一源码的新构建，不能沿用原作业的哈希。安装器留在隔离验证环境，勿上传至公开 Actions 产物或 Release。

## 文件关联：候选而不是默认编辑器

锁定 CLI 2.11.4 的默认 `APP_ASSOCIATE` 会直接改写 `Software\Classes\.ext` 默认值，`APP_UNASSOCIATE` 无条件还原备份；重复安装也可能改写备份。默认命令没有将可执行路径独立引号包裹。此轮依据该实现语义，Windows 覆盖 `fileAssociations: []`，不使用其默认关联宏。

Windows 专用小型 NSIS hooks 只注册 `io.github.milo.editor.Markdown` ProgID、带引号的可执行路径及 `%1`，将其加入 `.md`/`.markdown` 的 `OpenWithProgids`。不写扩展名默认值，不碰 Explorer `UserChoice`，不选择系统默认应用。卸载仅在该命令仍属于本安装目录时移除自己的候选，不移除其他应用关联。macOS 仍使用基础配置的文件关联。

## WebView2 与签名

采用明确的 `downloadBootstrapper`（silent）策略：已有 WebView2 时复用；缺少时需要联网下载 Evergreen 引导器及运行时，不捆绑离线运行时，也不跳过依赖安装。CI 记录安装前运行时状态；已有运行时的通过不能证明全新机器、离线或受企业策略限制时的部署通过。暂不无依据硬编码最低版本。

应用、安装器和卸载器预期均未签名，记录 Authenticode 状态。构建成功不等于 SmartScreen 信任或企业允许安装；测试者不应关闭 SmartScreen、杀毒或系统安全保护，遇到阻止应保留截图/信息并报告。

## 实际安装验证与限制

`scripts/test-windows-nsis.ps1` 只允许在隔离 Windows Actions runner 执行，拒绝已有 Milo 安装/进程/ProgID。完整作业使用合成文件、中文/空格/#/% 安装路径，执行一次静默安装、一次同版本重复安装、一次卸载。独立保存作业在保存验收后直接卸载。检查实际安装的普通 `milo.exe` 与构建哈希一致、注册版本及关联命令正确，保留模拟的既有默认关联和无关候选。原有 Explorer UserChoice 只读快照，不伪造其 hash 或写入系统选择。

启动安装后的普通产品，观察主窗口句柄和真实 WebView2 子进程；尝试采集 accessibility 文档标签及窗口截图，结果单独记录，不能将缺失记录为通过。现有产品的窗口关闭会隐藏而不退出：先通过系统窗口关闭请求核对隐藏，再以安装的普通程序重复启动核对原窗口恢复、第二进程退出，最后通过实际原生菜单 Quit Milo（标准 WM_COMMAND）和前端退出保护正常退出。没有自定义诊断 IPC；若失败，保留失败，强制清理不能算作正常退出通过。重复安装不是跨版本升级。卸载后检查应用/卸载器/卸载注册/自己的候选清理，合成文档（安装目录外和目录内）字节完整，其他关联及默认值保持。

这些检查不代替完整 Windows GUI 验收，也不保证桌面前台聚焦、渲染、输入法或关联选择界面。实际结论以最终 SHA 对应 workflow 和原始 JSON/日志为准，未执行项目不写为通过。

以下清单用于获准取得测试包后的实机抽查，按已有证据补缺。

1. 在允许未签名测试软件的隔离 Windows x64 环境，核对 SHA-256，检查安装界面、图标、GPLv3 页、中文/空格路径和当前用户安装；保留任何安全阻止信息，不关闭系统保护。
2. 确认原默认 Markdown 编辑器没有变化，通过“打开方式”显式选择 Milo，用合成中文/空格/#/% 文件检查冷启动、多文件和已有实例转发，确认真实编辑窗口显示；不重复此前全部人工回归。
3. 关闭后同版本重装，再卸载；确认合成文档完整、Milo 候选和快捷方式清理、其他默认编辑器不变。该结果不标作跨版本升级通过。
4. 在缺少 WebView2 的干净环境核对联网部署/失败反馈；离线或企业策略限制单独记录。跨版本升级、真实 UNC、提权和不同高 DPI 配置等仍需实机覆盖。

历史阶段仓库外证据入口：`~/Documents/Milo-verification/2026-12-10/windows-nsis/ARCHIVE_README.md`。包含源码 SHA、构建/安装运行链接、原始产物与哈希、实际检查及失败历史；未执行前不能引用为通过。
