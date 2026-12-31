# 发布指南

供维护者准备实际发布时使用。当前分发状态见[项目首页](../README.md)。暂不提供公开安装包。下次正式发布计划在 0.5.0，必须重新获得维护者明确授权。

## Windows 开发与 0.5.0 版本策略

- `v0.3.0` 和 `v0.4.0` 的 GitHub 预发布版本及其安装器、校验文件已下架。保留原始 Git 标签、源码提交和历史版本说明，不移动标签或重新上传旧资产。
- Windows 支持、跨平台修复、CI 和测试直接以小提交进入 `master`。当前 package、Cargo 和 Tauri 的版本统一为 **`0.4.2` 未发布开发版本**。计划在 `0.5.0` 正式支持 macOS 和 Windows。
- `0.4.1` 未对外发布。其最终提交 `7aa9f3ff1905b2917b7447f782d8f282c61eed62` 是 [Windows 跨版本升级验证基线](WINDOWS_NSIS_TESTING.md#跨版本升级基线)。开发期间不新建 `0.4.x` 发布标签、正式安装包或下载入口，不随每次提交调整版本。
- Windows CI 通过只代表对应提交的自动化检查通过。文件打开、保存、外部修改监听、中文输入、文件关联、打印、高 DPI 和重复启动均**需要 Windows 实机验证**，逐项保留结果和阻塞问题；不能据 CI 将 README 改成“Windows 正式支持”。
- 全部 Windows 实机验证完成、没有阻塞问题且维护者另行授权后，才准备 `0.5.0`：统一更新 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`src-tauri/tauri.conf.json` 及其他版本来源，新增 `0.5.0` release notes，同步 README、安装说明和平台支持范围，并生成 macOS 与 Windows 发布候选包。
- 候选完成全部发布前检查后，等待维护者最终确认。维护者明确确认前，不打标签，不创建正式 Release，不推送发布包；开发提交及 CI 授权不等于发布授权。

## Windows NSIS 测试构建（非正式发布）

普通 Windows CI 检查无安装包的 Debug 构建。[Windows NSIS 工作流](../.github/workflows/windows-nsis.yml)的 `full` 与 `save` 在两个独立的 Windows runner 上各自构建、检查并安装未签名 x64 Release。两者均要求保存专项通过，完整验收另含启动、退出、导出、同版本重装等。安装器保留在各自临时 runner 内，作业间不传递安装器。

该工作流只向公开仓库 Actions 上传合成验收证据和构建元数据，不上传可下载的安装器。详见 [Windows NSIS 测试说明](WINDOWS_NSIS_TESTING.md)。macOS 发布工作流继续由 macOS runner 构建 Universal DMG 和校验文件。当前无 Windows 发布步骤。MSI、ARM64、自动更新、签名及跨版本升级另行验证。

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

检查覆盖 npm/Cargo/Tauri 元数据及锁文件，同时校验应用标识 `io.github.milo.editor`、最低 macOS 13.0 和 ad-hoc 签名配置。打包脚本读取 `package.json`，不要另加硬编码版本或修改第三方版本。macOS 的标准关于面板使用应用包元数据。Windows 核对包内应用、安装器的版本资源和安装后的注册版本，关于框的限制见[已知问题](KNOWN_ISSUES.md)。普通 master push／PR 的 CI 也执行该检查，但不会创建标签或 Release。独立 NSIS 工作流不触发发布。

获准构建后，在 macOS 上使用开发指南所列工具及 ripgrep 执行以下命令。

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
