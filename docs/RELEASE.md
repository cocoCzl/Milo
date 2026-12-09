# 发布指南

供维护者准备实际发布时使用。公开版本与下载入口见[项目首页](../README.md)；编辑版本号或本地构建不代表发布。

## Windows 开发与 0.5.0 版本策略

- 现有 `v0.4.0` 保持不变，不移动或覆盖标签，不重新发布或替换现有资产。
- Windows 支持、跨平台 BUG 修复、CI 和测试直接以小提交进入 `master`，不创建长期 Windows 分支。开发期间不创建 `0.4.x` 发布标签，不发布新的 `0.4.x` 正式安装包；package／Cargo／Tauri 等版本来源统一为 **`0.4.1` 未发布开发版本**。本次源码版本升级不代表发布，公开下载继续指向既有 `v0.4.0`；不新增 `0.4.1` 下载链接，不随每个开发提交反复升级版本号。
- Windows CI 通过只代表对应提交的自动化检查通过。文件打开、保存、外部修改监听、中文输入、文件关联、打印、高 DPI 和重复启动均**需要 Windows 实机验证**，逐项保留结果和阻塞问题；不能据 CI 将 README 改成“Windows 正式支持”。
- 全部 Windows 实机验证完成且没有阻塞问题后，才准备 `0.5.0`：统一更新 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json` 及其他版本来源，新增 `0.5.0` release notes，同步 README、安装说明和平台支持范围，并生成 macOS 与 Windows 发布候选包。
- 候选完成全部发布前检查后，等待维护者最终确认。维护者明确确认前，不打标签，不创建正式 Release，不推送发布包；开发提交及 CI 授权不等于发布授权。

## Windows 安装包构建准备清单（尚未启用）

当前 macOS 应用／DMG 由 macOS runner 生成；Windows 应用由 Windows runner 生成。现有 Windows CI 仅执行 `tauri build --debug --no-bundle`，没有 NSIS／MSI 构建、安装验收或 Windows Release 资产。本清单只记录后续工作，不授权运行现有 release workflow、创建标签或发布附件。

1. **分平台配置。** 后续新增 `src-tauri/tauri.windows.conf.json`，在 Windows 覆盖 `bundle.targets` 为 `nsis` 或 `msi`，保留现有 macOS DMG 配置及发布流程。先选择一种格式做内部构建验证，不复制应用实现。
2. **图标与安装信息。** 将已存在的 `icons/icon.ico` 纳入 Windows `bundle.icon`，核验应用、安装器与卸载器图标；校验产品名、应用标识、许可证和安装目录。NSIS 可配置 `bundle.windows.nsis.installMode`、`languages`、`displayLanguageSelector`；MSI 使用 `bundle.windows.wix`，确定升级标识及版本映射，避免后续升级产生另一份安装。
3. **WebView2 与签名。** 明确 `bundle.windows.webviewInstallMode` 和最低 WebView2 版本，选择联网引导或离线部署方式并验收无运行时场景。明确内部未签名预览的限制；正式签名证书、摘要与时间戳配置另行准备，不借用 macOS 的 ad-hoc 签名说明宣称 Windows 已受信任。
4. **文件关联与启动。** 验证现有 `.md`／`.markdown` 关联在所选安装器中的注册、卸载和用户选择，不能强行改变默认编辑器。按既定顺序完成路径、监听、相对链接和单实例适配，再验证首次打开及第二实例路径交接，保留 macOS Opened／OpenQueue 语义。覆盖保存保留为后续验证项，只有复现失败或确认语义缺口后才修改；不能因调用 `fs::rename` 就认定 Windows 覆盖失败，禁止先删除原文件再重命名。
5. **独立 Windows 构建作业。** 在 `windows-latest` 安装 MSVC Rust target 与所选打包工具，按锁文件安装依赖；通过检查后，使用显式配置和 `--bundles nsis` 或 `--bundles msi` 构建。安装器来自 Windows runner，macOS Universal 包继续来自 macOS runner。校验对应 `target/.../release/bundle/nsis` 或 `msi` 产物、架构、版本和 SHA-256；若需要内部测试产物，使用独立 CI artifact，不能自动上传为 Release 附件。
6. **安装与升级验收。** Windows 实机检查安装／卸载／升级、中文和空格路径、盘符／UNC、首次／重复启动、文件关联及默认应用选择，再覆盖打开、保存、外部监听、中文输入、打印与高 DPI。构建成功不等于安装或原生交互通过，结果未齐全时继续标记“需要 Windows 实机验证”。全部验证无阻塞后才统一准备 `0.5.0` 候选，最终发布仍等待维护者确认。

## 发布前检查

- 取得维护者对版本升级、正常推送、创建标签、触发工作流及公开发布的明确授权；历史授权和预算豁免不适用于未来版本。
- 只在 `master` 准备候选，保留已有修改与提交历史。按[开发指南](DEVELOPMENT.md#检查)完成仓库门禁及改动所需的原生验收，确认[已知问题](KNOWN_ISSUES.md)准确披露。保存、恢复、冲突、组合输入、退出及隐私契约不可因打包而放宽；未通过项目不能写成通过，如需豁免须由维护者明确决定并记录。
- 确认候选源码干净，记录完整 SHA；排除真实文档、用户设置、诊断应用及内部验收产物，不顺带升级依赖。候选正常推送后，确认对应 SHA 的新 CI 通过，不能引用旧提交结果。
- 未发布的开发版本不单独创建 `RELEASE_NOTES` 文件；开发期间在现有维护文档中记录必要更新与限制，实际准备发布时再汇总一次 `docs/RELEASE_NOTES_<版本>.md`，供工作流使用。已发布的 [0.3.0](RELEASE_NOTES_0.3.0.md) 和 [0.4.0](RELEASE_NOTES_0.4.0.md) 说明保留原文，不改写历史事实。

## 版本与构建

在仓库根目录执行轻量一致性检查：

```sh
node scripts/check-release-version.mjs "v$(node -p 'require("./package.json").version')"
```

检查覆盖 npm/Cargo/Tauri 元数据及锁文件，同时校验应用标识 `io.github.milo.editor`、最低 macOS 13.0 和 ad-hoc 签名配置。关于菜单使用应用元数据，打包脚本读取 `package.json`，不要另加硬编码版本或修改第三方版本。普通 master push／PR 的 CI 也执行该检查，但不会创建标签、安装包或 Release。

获准构建后使用：

```sh
./scripts/build-macos-universal.sh
```

脚本清理旧打包输出，按锁文件安装依赖，安装 arm64／x86_64 Rust target，构建 Universal Release DMG 并调用验证脚本。单独核验已有产物时使用：

```sh
./scripts/verify-macos-release.sh
```

默认产物位于 `src-tauri/target/universal-apple-darwin/release/bundle/dmg/`，为 DMG 及同名 `.sha256` 文件。校验文件使用相对文件名，可在产物目录运行 `shasum -a 256 -c 'Milo_<version>_universal.dmg.sha256'`。

## 验证与签名边界

- 验证脚本检查映像完整性、包内版本、应用标识、最低 macOS、arm64／x86_64 两个架构、ad-hoc 签名完整性和 100 MiB 包体上限，成功后生成 SHA-256。生成后不再修改或重签包内应用。
- 采用 `signingIdentity: "-"`，没有 Developer ID 身份签名或 Apple 公证。脚本清除继承的 Apple 凭据，不需要 Apple 账号；不能将正式签名失败悄悄降级成此模式。签名完整性不等于发布者身份或 Gatekeeper 信任通过。
- 未公证包的 Gatekeeper 策略拒绝是预期结果；工具执行错误仍阻止验证。不要指导用户关闭 Gatekeeper；更换签名方式时同步验证脚本和安装说明。
- 在公开前下载草稿中的实际安装包，核对文件名、版本、正文、GitHub digest 和 SHA-256；完成挂载、隔离安装／启动、核心编辑、保存、重开及导出冒烟。使用合成文件，保护正常应用数据；不能用单架构 Debug DMG 或本地另一份包代替待发布包。
- macOS 13+ 与 Universal 是分发目标，包含 Intel 架构不等于 Intel 实机验证。实际硬件、原生性能、输入法和辅助功能覆盖如实记录；浏览器或诊断构建不能代替发行包验收。原性能目标见 [CONTEXT.md](../CONTEXT.md)，历史版本豁免不自动延续。

## 发布步骤

1. 从通过候选检查的提交创建匹配版本的 `v<版本>` 标签，核对指向后推送。标签一旦推送，不得移动或强制覆盖；如果确需修改已打标签的源码，停止发布并说明具体情况。
2. [.github/workflows/release.yml](../.github/workflows/release.yml)先执行复用 CI，再构建并验证 Universal Release；只附 DMG 与 SHA-256，生成 `draft: true`、`prerelease: true`、`make_latest: false` 的草稿。也可经 `workflow_dispatch` 指定已有标签，工作流必须检出并核对该标签提交。
3. 完成实际草稿资产验收并确认所有发布条件满足后，按维护者的公开授权发布草稿，保持预发布状态，不自动设为稳定版 Latest。
4. 公开后匿名检查页面与下载，保留下载隔离属性，再核对 SHA-256 和安装行为。README 下载入口仅指向真实存在的资产；此类文档提交不移动标签、不替换附件，也不修改历史 Release。其他发布后变更须另有明确授权。

## 故障处理

先核对运行 SHA、失败步骤、runner 和注释。代码或工作流错误做最小修复并验证；环境问题如实报告，不删除检查、不反复触发相同失败。作业 cancelled、步骤为空且提示 runner 不支持、容量不足或未接单时，应归为调度问题，不能记成代码测试失败或本地已代替远端通过。

若只需更换受支持的 runner，可修复 master 的发行调度，再经 `workflow_dispatch` 构建原固定标签；不得将后续 master 源码混入包内。版本、源码身份、签名及全部验收仍须通过。`.app`、DMG 和 Universal 验证分别记录；本机 LINKEDIT 工具链问题的诊断与受限处理见[开发指南](DEVELOPMENT.md#诊断与必要复现入口)。
