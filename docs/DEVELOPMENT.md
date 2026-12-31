# 开发指南

Milo 使用 React、TypeScript、Milkdown/ProseMirror 和 Tauri/Rust。领域术语、文件语义、隐私及安全保存契约见根目录 [CONTEXT.md](../CONTEXT.md)；当前用户限制见[已知问题](KNOWN_ISSUES.md)。

## 工作分支约束

本项目由维护者本人独立开发，所有工作必须在 `master` 分支完成。禁止创建或使用其他开发分支，也不得通过 worktree 另开开发分支。保留已有修改与提交历史；推送和发布仍须维护者明确授权。

## 环境与启动

推荐使用 Git、Node.js 24 LTS（随附 npm 11）和 rustup 管理的最新稳定版 Rust，安装 rustfmt、Clippy。按锁文件安装，不在无关任务中升级依赖。

- `package.json` 的 engines 沿用当前两平台锁定依赖的范围。Node.js 受 Milkdown 间接依赖 nanoid 的 `^22 || ^24 || >=26` 约束，Rollup 声明 npm ≥ 8。该范围只描述引擎约束，完整 CI 使用 Node.js 24 及其随附 npm，未逐一验证所有组合。请用推荐版本维护 v3 锁文件。
- 当前锁定依赖要求 Rust **1.88.0** 起，包含 time、darling、serde_with 等。普通双平台 CI 记录实际版本，用 stable 执行格式、Clippy、测试和构建，再按 `Cargo.toml` 声明用最低版本执行 `cargo check --locked --all-targets`。最低版本检查覆盖默认功能、构建依赖与测试目标，不保证所有可选功能或旧工具链上的打包。
- macOS 需要 Xcode Command Line Tools。Windows x64 需要 Visual Studio Build Tools 的“使用 C++ 的桌面开发”、Windows SDK、MSVC Rust 工具链（`x86_64-pc-windows-msvc`）及 WebView2 Runtime。

```sh
npm ci
npm run tauri -- dev
```

`npm ci` 的安装脚本会校验并应用锁定 Milkdown 7.22.1 的局部 matcher 补丁，
不升级依赖。直接克隆即可，保留自己的 Git 配置。仓库文本、补丁、Markdown fixture 和快照按 LF 检出。该规则只影响仓库文件，Milo 打开和保存用户文档的 BOM、LF、CRLF 规则不变。补丁范围、schema 生命周期、失效及撤回步骤见
[依赖补丁说明](../patches/README.md)。使用 `--ignore-scripts` 安装后须显式运行
`node scripts/apply-dependency-patches.mjs`；遇到版本或文件哈希不一致应停止检查
原因，不能跳过补丁继续构建。

只运行前端时使用 `npm run dev -- --host 127.0.0.1`。浏览器没有原生文件系统 IPC，相关验证必须使用现有模拟 harness，不能作为桌面应用的保存验收。

## 检查

项目首页以 [README.md](../README.md) 的中文内容为默认，英文版为 [README.en.md](../README.en.md)；[旧中文入口](../README.zh-CN.md) 只用于历史链接跳转。两版的功能介绍、分发状态、版本和限制须同步。

在仓库根目录运行。以下示例采用 Bash（Windows 可用 Git Bash）。CI 定义以 [.github/workflows/ci.yml](../.github/workflows/ci.yml) 为准。

```sh
node scripts/check-release-version.mjs "v$(node -p 'require("./package.json").version')"
npm run format:check
npm run typecheck
npm run lint -- --max-warnings=0
npm test
npm run build
cargo fmt --manifest-path src-tauri/Cargo.toml --all -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

桌面构建按宿主选择一条命令。

```sh
# macOS
npm run tauri -- build --debug
# Windows x64
npm run tauri -- build --debug --no-bundle
```

Markdown 被全仓 Prettier 配置排除，修改文档时显式检查，例如 `npx prettier --check --ignore-path /dev/null README.md README.en.md README.zh-CN.md CONTEXT.md 'docs/*.md'`。测试 fixture 的精确文本仍应保持不变。默认测试并发失败与低并发重跑须分别记录，不放宽断言或随意延长超时来掩盖问题。

浏览器回归需先安装锁定版本的 Playwright 浏览器，再在另一终端保持开发服务器运行：

```sh
npx playwright install --with-deps chromium webkit
npm run dev -- --host 127.0.0.1
```

在 macOS 的测试终端运行以下命令。Windows 上将输出路径换为仓库外的可写临时目录。

```sh
MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-browser-check npm run test:browser
MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-browser-check-webkit MILO_BROWSER=webkit npm run test:browser
```

其余交互脚本按受影响功能选择，名称与 CI 保持一致。 `test-navigation-ui-browser.mjs` 覆盖菜单图标／分组、长标签、侧栏 Quick Open、独立大纲滚动与指针／键盘调宽，在三主题、90%/120%/140% 界面缩放及 1600/1150/720px 窗口下运行；另检查未保存内容、视图身份、撤销／重做、保存及同名文件提示。`test-presentation-browser.mjs` 检查 Edit→Source 不请求 Mermaid、后台 Read 忽略主题变化、阅读恢复及后台块控件监听数量，并在窄窗、普通窗口、不同缩放和专注模式下比较六类块的按钮与文字范围，验证菜单键盘操作。两个浏览器引擎均纳入 CI，截图和 JSON 写入 `MILO_OUTLINE_ARTIFACTS` 指定的仓库外目录。`test-ui-residuals-browser.mjs` 另覆盖专注控件与正文滚动视口隔离、顶部／滚动标题、缩放、键盘退出、选区／历史／完整保存，以及分数打印宽度下表格外框余量。专注控件占用正文视口外的顶部空间；打印表格宽度预留 2px，避免 WKWebView 舍入后的裁剪边界吞掉折叠边框。浏览器检查不能代替实际系统 PDF 的绘制／渲染与分页对照。`tests/fixtures/outline-long.md` 和源码内 fixtures 是合成回归材料，应保留。`npm run test:performance` 提供浏览器开发样本，不是原生性能预算签核。

呈现监听的开发构建检查以已访问标签重新激活为边界。WebKit 开发 StrictMode 首次异步挂载曾出现句柄仍显示、resize 监听已被清理的差异；生产前端同一路径未复现，本轮未改动该开发生命周期问题。对普通生产前端额外设置 `MILO_PRESENTATION_FIRST_MOUNT=1` 运行 `test-presentation-browser.mjs`，直接检查首次挂载的订阅，而不先执行标签重新激活。

### 构建宿主与当前产物

当前 `master` 为 **0.4.2 未发布开发版**，暂不提供公开安装包。v0.3.0 和 v0.4.0 的预发布包已下架，Git 标签保留。0.4.1 未对外发布。计划在 0.5.0 正式支持 macOS 和 Windows。开发期间不创建新的 0.4.x 发布标签或正式安装包，详见[发布指南](RELEASE.md#windows-开发与-050-版本策略)。

`npm run build` 只生成前端 `dist/`。本机执行 `npm run tauri -- build` 默认构建宿主架构的 Release，macOS 使用基础配置生成 DMG，Windows 合并 `tauri.windows.conf.json` 生成 NSIS。未指定 target 时看 `src-tauri/target/release/bundle/` 下的 `dmg/` 或 `nsis/`。指定 Windows x64 target 的命令和输出位置见 [NSIS 测试说明](WINDOWS_NSIS_TESTING.md)。本机单架构构建不能当作 macOS Universal 发行包。

| 作业             | 宿主与产物                                                           | 验证范围                                                                                           |
| ---------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| macOS CI         | macos-latest，本机架构 Debug 应用和 DMG                              | 前端、Chromium／WebKit、Rust 与原生构建                                                            |
| Windows 安装依赖 | 三个 windows-latest 作业                                             | 首次检出前分别设置作业内的 autocrlf 为 true、false、input，验证两次 npm ci、重复补丁与拒绝异常输入 |
| Windows CI       | windows-latest，Debug 应用，无安装包                                 | 前端、Rust、原生文件操作和独立双进程探针                                                           |
| Windows x64 NSIS | full、save 各用独立 windows-latest，各自构建并安装普通未签名 Release | 两者均执行 14 项保存回归，full 还验证快捷键、退出、导出和同版本重装等。只上传证据与构建元数据      |
| macOS 发布工作流 | macos-latest，Universal DMG 和 SHA-256                               | 仅授权发布时构建两个 Apple target，检查 ad-hoc 签名和包体                                          |

日常验收优先记录提交 SHA、运行链接、结论和必要哈希。保留关键失败现场和会过期且无法重建的证据，避免重复下载和长期保存整套成功产物。

普通 CI 在 master 推送、PR 或手动运行时执行，发布工作流传入 `source_ref` 时仍复用原有 macOS 门禁。独立 NSIS 工作流只在 master 推送或手动运行时执行。两种 runner 上的证据、[单实例探针](WINDOWS_SINGLE_INSTANCE.md)、[快捷键回归](WINDOWS_SHORTCUTS.md)与[真人 GUI 验收](WINDOWS_GUI_ACCEPTANCE.md)分开记录。

### 第一阶段 CI 的首次失败与重跑

源码 `0916243079ffffaf13c64bb1f4fd2c50c5934f4d` 的[CI 运行 48250831053](https://github.com/cocoCzl/Milo/actions/runs/48250831053)必须保留两次结果：第一次 macOS 作业在 `test-outline-browser.mjs:289` 的 `outline did not return to its top` 断言失败，[首次日志与截图](https://github.com/cocoCzl/Milo/actions/runs/48250831053/attempts/1)不能被重跑成功替代。只重跑失败的 macOS 作业，未修改源码或放宽断言；同 SHA 的[第二次尝试](https://github.com/cocoCzl/Milo/actions/runs/48250831053/attempts/2)通过 Chromium／WebKit、720 个前端测试、50 个 Rust 测试及原生构建。Windows 作业通过 720 个前端测试、31 个 Rust 测试、格式／类型／lint／Clippy 与无安装包构建。大纲门禁仍有一次未归因的失败，后续通过不等于其根因已修复。

### 已接受的有限 macOS 冒烟证据入口

反复出现的大纲返回顶部失败另见[有界调查记录](OUTLINE_SCROLL_INVESTIGATION.md)。历史两次首次失败是否同因仍未确认；新增失败现场采集与单场景入口不代表滚动或同步问题已经修复。

2026-12-09，维护者接受了应用源码 `0916243`（与文档提交 `7be3223` 的应用源码一致）的有限 macOS 27.2.1／arm64 冒烟。原生界面由维护者手动操作，另以实际磁盘内容和 PDF 渲染核对；自动保存等中间状态的证据等级与限制分别记录，不记成自动原生控制通过。本次结论不自动覆盖后续路径实现的变更，也不要求重复已经完成的人工清单。

持久归档位于仓库外的 `~/Documents/Milo-verification/2026-12-09/macos-smoke-0916243/`，入口为 `ARCHIVE_README.md`，结论见 `MACOS_SMOKE_REPORT.md`，结构化证据见 `report.json`。归档包含合成文件、HTML／PDF、PDF 页面渲染、用户截图、首次大纲失败及重跑成功的 CI 日志，并有 `SHA256_MANIFEST.json`；复制时已逐文件校验。原 `/private/tmp/milo-macos-smoke-0916243-20261209/` 及旧 CI 日志保留。测试 `.app` 不作为公开发布包，归档保留其配置、构建日志及二进制哈希，不依赖临时 `.app` 永久存在。

### 跨平台路径与 URI 边界

`src/file-system/filePath.ts` 统一父目录、文件名、目录内相对显示路径、路径标识键及本地 URI 转换。传入的文件系统路径中 `#`、`%` 和空格均是字面字符；Markdown URI 中则用 `%23`、`%25`、`%20` 表示这些文件名字符，`#` 分隔锚点，只在 URL 解析后解码一次。不能先把整个字符串解码或简单替换斜杠再拼 `file://`。Windows 盘符、UNC 共享根和 `\\?\`／`\\?\UNC\` 前缀保持其路径语义；POSIX 绝对路径中的反斜杠仍是文件名字符。UNC 相对引用中的 `..` 不跨出共享根；无法表达的设备路径、非法编码和编码分隔符保持拒绝。

文件／目录标识不统一转小写。普通 Windows 命名空间与等价扩展前缀、分隔符可对应同一标识，但有特殊 verbatim 名称时保留命名空间；大小写不同的组件、目录和订阅始终独立。由于前端没有逐目录大小写敏感元数据，Windows 监听的大小写变体事件会保守地触发所有可能匹配订阅重读，而不合并路径；这可能增加一次未改变文件的读取。POSIX 事件仍精确区分大小写。该词法逻辑不替代 Rust 的原生规范路径或文件身份。

文档链接保留原有的相对 Markdown／页面锚点和 HTTP(S) 边界，不因此开放显式 `file:` 文档链接或网络相对 URI。图片预览及导出共用本地 URI 转换，向 Tauri 传原生路径，将文件名中的编码字符与 URI 片段分开；远程图片仍遵循显式加载与导出拒绝策略。Quick Open 的 `relativePath` 是使用 `/` 的显示值，内容未作 URI 解码；不能将其当作原生路径或 URL。

测试使用 Node 的独立路径／URL 实现校验普通 Windows 路径转换，并覆盖盘符根、UNC、扩展路径、中文、空格、`#`／`%`、图片协议输入、相对链接、大小写敏感标识与监听的订阅生命周期。真实 Windows UNC 权限、超长路径配置、大小写敏感目录及原生资源协议仍需要 Windows 实机验证。

Windows 保存的原生验证与调用链见[保存验证记录](WINDOWS_SAVE_VERIFICATION.md)：普通覆盖、BOM／换行及失败清理已在 Windows runner 实测，未复现 `fs::rename` 覆盖失败或临时泄漏；实测确认的前端预读到普通写入缺口使用 Windows 预期字节复查补强。最终复查到重命名仍非 CAS，不能宣称完整外部竞争或断电安全。macOS Safe Save V2、设置与独立 HTML 写入未被统一重构，仍禁止“先删除原文件再重命名”。

## 编辑与交互约束

- 每个编辑回调、保存、监测事件及延迟任务都绑定原文档和版本；切标签不得改变旧任务目标。内容、修改状态、选区、滚动及浮层按标签隔离。启动只读取活动标签的正文，未访问标签延迟恢复、检查和监听；当前已访问视图保留撤销和插件状态，不能用丢弃未保存内容、清空撤销或破坏选区来换取内存数字。
- 延迟恢复读取失败时保留不可编辑的标签，显示原路径和失败原因；重试由用户明确触发，不循环读取或创建空文档。加载中关闭后忽略迟到结果，重试仍按规范路径合并别名。
- Source 的有效查找命令每次聚焦查找框；已打开时保留并全选查询，关闭后重开清空查询。组合输入和稳定等待期间不抢焦点，稳定后仍须用户再次触发。
- 图片异步插入在模式、路径、代次、选区或正文变化后取消；写出的孤立资源遵循现有不自动删除策略。Read 复用编辑视图并禁用修改；模式、主题和布局调整不得无故重建编辑器或写入 Markdown。无文档首页不创建假标签、编辑器、监测器或自动保存任务。
- 保存快照必须属于目标文档的稳定版本；退出等待组合输入、最新发布及写入完成，失败留在应用，取消可继续编辑。真实退出选择不能被后台保存代替；旧异步操作不能批准新请求。恢复副本不包含活跃组合输入，也不等于最终文件。
- 组合稳定要求在定时器采样机会中确认两次 DOM 与不可变编辑器状态稳定且 IME 不活跃，不能单靠原生 `hasMarkedText`、动画帧或经过固定时间放行。代码块保留稳定的内容 DOM；不得过滤命令字母、猜测汉字或自动替用户选择候选。临时组合 `<br>` 的处理不能删除真实硬换行；空单元格规范化仅作用于表格，默认表格对齐只居中呈现，不写入显式 center，与明确指定的左/中/右对齐保留区别。
- 标签激活恢复其模型选区和输入焦点，后台挂载不得抢焦点。浮层关闭先解除焦点陷阱，再恢复触发处选区；迟到回调不能覆盖新操作。输入法组合中的 Enter 不执行搜索打开或查找导航。上下文菜单固定操作目标，浮层 Esc 按层级处理。
- Quick Open 取消只影响当次请求，迟到结果不得激活标签、抢焦点或弹出错误。根扫描失败、部分目录不可读和原文件打开失败保持不同恢复语义；不完整搜索不宣称没有命中。
- 文档是主要视觉区域，窄窗和界面缩放后当前文件、保存状态及恢复操作仍可辨认。保留原生标题栏行为；共享主题变量、系统字体与控件规则，覆盖浅色、深色、暖色及系统外观，尊重减少动态效果。状态不用颜色单独表达，图标有名称，键盘焦点可见，标签和大纲支持顺序遍历。
- 保存错误保持可发现、可折叠且操作可达，不抢正文焦点或持续遮住光标；重试、另存为和原始详情保持层级。错误必须对应实际操作，不能把图片或重读失败误报为保存失败；退出选择中的错误就地显示。
- 正文保持单一滚动容器，大纲滚动独立；位置更新不依赖可能停滞的动画帧。未改变当前标题时保留手动浏览位置。选区工具条不得遮住选中文字或与块控件争抢显示。

## 原生验证与诊断

用可丢弃的合成文件和独立应用标识，不操作真实用户文档、既有会话或偏好。原生界面验证使用 Tauri 生成的 `.app`，保留应用名称、原生标题栏与图标；手工包装裸可执行文件不能验证 Dock 图标。测试后仅恢复测试自己修改的设置。

正常构建、显式 `diagnostics` 构建、浏览器模拟 IPC 与真人输入法结果分别标注。诊断默认关闭；输入文本只允许记录明确限定的隔离合成文件，日志可能改变竞态时序。失败定位需把退出请求、composition/input、文档/EditorState、快照版本、写入及批准退出关联起来；合成事件或单次诊断成功不能证明真人问题已修复，必要的原始失败证据保留在仓库外，不被后续成功覆盖。

## 当前架构与维护边界

### 目录树

`DirectoryListing`／`TreeBranch` 持有分页、快照、请求代次、错误、展开和刷新状态；`DirectoryRows` 按挂载控制器的状态生成展开行。`WindowedDirectoryTree` 只限制行 DOM，滚出视口不卸载目录控制器或重新读取目录。文件、目录、加载、错误及续页行共用窗口层；辅助行自然测高，不截断详情。逻辑行和已展开控制器仍随已加载数据增长，不能据 DOM 数量推断内存已达标。

侧栏缓存保留 8 个文件夹、4,000 项／4 MiB 页及 512 条展开记录预算；折叠、隐藏与切回按原规则恢复，淘汰后从第一页读取。续页只在当次合并内用路径 Set 排除旧页已有项，不删除新页内部重复项，不绕过快照、排序、过滤、重试和迟到请求校验。行更新保留可见锚点及相对偏移；折叠时焦点返回父目录，离屏焦点行仍保留。方向键、Home/End、PageUp/PageDown 遍历完整已加载序列。

### 发布、序列化与保存

全文转换入口是 `MilkdownEditor` 的 `serializerCtx(doc)`（模型 → remark AST → Markdown）；会话层 `composeMarkdownDocument` 仅拼接 Front Matter 与正文。文档事务立即标脏，350 ms 空闲或持续编辑约 2 s 发布，选区／查找装饰不触发全文转换。`publishedDoc` 防止相同模型重复发布。

每个编辑器只保留最近一次编辑模型／字符串，`Node.eq` 相等才复用；回到原始模型时返回原始 Markdown，不覆盖最近编辑结果，供重做复用。内容、结构、marks 或属性变化使缓存失效。缓存属于编辑器创建 effect，不跨标签或所有者共享；Edit／Read、未改动 Source 往返和 Save As 路径变化不重建所有者，实际 Source 修改、外部重载或重开则建立新边界。等值根仍须正常发布脏状态；不能拿可能滞后的会话 revision 作缓存键。等值检查最坏为 O(n)，未据此保证原生内存改善。

自动保存沿用约 1 s 定时器及文档／revision 身份校验。仅自动保存使用 `flush({ deferPending: true })`：发布任务待执行且模型领先于已发布模型时返回 false，不转换、不取消原发布任务；正常发布后再安排保存。组合输入可能消耗发布定时器，因此不能只用模型身份一直拒绝。手动保存、另存为、关闭／退出、外部重读及写入后 flush 仍立即取得稳定模型。写入使用固定快照，写完检查最新编辑，不可误标已保存。上述时间是调度边界，阻塞或组合输入可推迟实际发布／落盘，不承诺最大落盘延迟。

单次遍历内复用 matcher 候选列表的锁定依赖补丁由安装脚本校验，生命周期、失效、兼容限制及撤回步骤以[补丁说明](../patches/README.md)为准。不得改成无失效的永久缓存、按节点类型缓存命中，或绕过原匹配谓词与 marks 语义。

### Source 与历史所有权

Source 用稳定宿主持有原生 textarea；React 继续接收冒泡 input／composition，但自身内容发布不写 `value`／`defaultValue` 或重建字段，以免打断原生输入撤销分组。标签切换保留字段，模式进入同步及文档／editorVersion 所有权边界仍须校验。可视化单次／全部替换前后使用 `closeHistory`，每次替换是一项历史操作；Source 只提供查找，包含计数、无结果、大小写切换和前后循环导航，不提供替换控件；原生替换事务分组限制见[已知问题](KNOWN_ISSUES.md)。WebKit 不会自动滚动编程选区，查找导航通过只读单 Text 节点镜像与 DOM Range 复用布局，仅调整滚动，不写 textarea 值。每次校验正文、宽度和字体排版属性，按几何比例处理界面缩放；内容或排版变化使布局失效，字体加载由浏览器重新布局。只保留当前值，超过 200 万 UTF-16 单元使用临时镜像；关闭查找、离开 Source 或卸载即销毁，不保留位置历史。引用块转换使用一项映射事务及一个撤销步骤，不能靠试探性应用插件状态判断选区。

已访问编辑器保留历史和插件状态。Milkdown 7.22.1 的上下文追踪与销毁闭包绑定原始 EditorView，不能直接把 EditorState 移植到新视图后卸载旧视图。`tests/probes/viewLifecycle.ownership.test.ts` 覆盖所有权边界；任何后续回收设计都须统一上下文、销毁、NodeView、选区、滚动和异步任务，不丢弃历史来降低内存。

## 诊断与必要复现入口

普通构建不启用 `VITE_MILO_PROFILE`、`VITE_MILO_TECH_PROFILE`、`VITE_MILO_OPEN_PROBE`、`VITE_MILO_INPUT_TRACE`，Rust 默认 features 为空；`diagnostics`／`native-test` 仅用于显式隔离构建。诊断函数存在于包内不代表已启用。浏览器 harness 只模拟 IPC，不导入普通应用；实际磁盘与真人 IME 须独立验证。内存矩阵、AX、图片对照和中文退出保存调查已暂停，不自动恢复无明确触发条件的重复实验。

| 用途                 | 维护入口（均在 `scripts/`）                                                                                                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 目录窗口化           | `test-directory-tree-browser.mjs`；`measure-windowed-tree.mjs LABEL`（旧 `measure-directory-navigation.mjs` 转发至同一入口）。`MILO_DIRECTORY_SCENARIOS` 选择场景。`measure-directory-merge.mjs MODE OUTPUT.json` 的 MODE 为 baseline 或 optimized，只测纯计算。 |
| 结果复用与保存竞态   | `test-serialization-reuse-browser.mjs`；`measure-serialization-reuse.mjs LABEL MODE`。MODE 为 ordinary 或 profile；覆盖重做、保存中编辑、失败、Source 重建、冲突与重开。                                                                                         |
| 持续输入与全文转换   | `measure-editing-response.mjs LABEL MODE`，MODE 同上；`performanceSamples.mjs` 生成固定样本，`MILO_EDITING_DOCUMENT` 指定小文档。                                                                                                                                |
| 查找与 Source 历史   | `test-find-history-browser.mjs`、`test-source-find-browser.mjs`；组件回归见 `src/editor/source/`、`src/editor/milkdown/` 和 `src/hooks/useDocumentSession.test.tsx`。                                                                                            |
| 打开、资源与原生内存 | `measure-audit-browser.mjs`、`measure-editor-phases-browser.mjs`、`test-reclamation-browser.mjs`、`sample-native-memory.mjs`、`summarize-native-profile.mjs`；其余采样准备／矩阵／汇总脚本仍保留，仅手动选用。                                                   |

浏览器回归按 CI 在 Chromium／WebKit 运行。先在独立终端启动匹配的构建预览，再运行需要的入口，例如：

```sh
MILO_TEST_URL=http://127.0.0.1:1420 MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-check node scripts/test-serialization-reuse-browser.mjs
MILO_TEST_URL=http://127.0.0.1:1420 MILO_BROWSER=webkit MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-check-webkit node scripts/test-find-history-browser.mjs
```

Windows 安装版的资源和交互测量见[手动性能基线](WINDOWS_PERFORMANCE.md)。该流程独立于 CI 与 NSIS 验收。

性能实验先固定样本及哈希、操作计划、构建配置与运行顺序；每组至少三次，普通／诊断分别报告。采样不得与编译或测试并行，保留全部有效结果至实验收口，后续按维护需要仅保留最小交接材料，构建和重复大产物可清理。输出使用明确的仓库外路径和不同 LABEL，避免覆盖；截图、日志、临时应用及内部报告不进入源码树，源码补丁、有效脚本和合成 fixture 应纳入 Git。

持续编辑测量使用 80 ms 外部按键计划、合成纯文本粘贴；小样本在 JSON 沿用 `development` 名称，必须报告实际输入字节／哈希。诊断阶段记录 CDP Layout／Style／Script、CPU profile及完整输出；`MILO_EDITING_PHASES=1` 是单轮独立布局归因。`markdown-remark-stringify` 包含在 `markdown-serialize` 内，两者不能相加，差值也不是独立测得的纯遍历时间。rAF 仅是可渲染机会，Long Tasks 只观察 ≥50 ms，模拟 IPC 不代表原生磁盘；完整字节输出与保存状态仍须核验。输入应命中正文并由最终模型／保存全文确认。

原生内存 baseline 须在启动隔离应用前采集，按进程归属汇总 physical footprint 去重，不把 RSS 简单相加；采样最大值不是连续真实峰值。销毁计数和自然 finalizer 不保证已回收，缺少 finalizer 也不能证明泄漏，JS 堆不等于原生 footprint。不得强制 GC、重启 WebView 或丢弃历史换取数字。

Rust 1.94.1／部分 macOS 链接工具曾在剥离过程宏符号时生成无效 LINKEDIT。只有在 `can't find crate` 且直接加载 dylib 报 `mis-aligned LINKEDIT string pool` 时，可在隔离临时 `CARGO_TARGET_DIR` 显式设 `CARGO_PROFILE_RELEASE_STRIP=none`（开发／测试对应 `CARGO_PROFILE_DEV_STRIP=none CARGO_PROFILE_TEST_STRIP=none`）；不修改项目发布配置，也不豁免质量门禁。`.app`、DMG 与 Universal 验证须分别记录，不扩大为其他产物或远端 CI 已通过。正式签名与发布遵循[发布指南](RELEASE.md)。

## 阅读预览、导出与冲突对比

Mermaid 仅在活动标签真正处于 Read 或明确导出时按需加载；Edit 保留原代码 DOM。只读不等于需要预览：Source 下隐藏的可视化编辑器和后台 Read 标签均不启动预览，失去预览资格时立即取消排队任务并使迟到结果失效。全局配置与 ID 串行访问；排队预览在执行前及动态 import 返回后校验内容／活动状态／模式／主题代次，每个代码块最多保留一个最新待执行请求。取消以 null 完成，不显示错误占位、不阻塞队列；无预览 owner 的有效导出独立串行。已开始的渲染不会被中断，旧结果由预览隔离；普通文档不加载图表库。安全级别 strict，禁用文档配置指令／图表 Front Matter，限制源码与边数，预览在无脚本权限且无网络的 sandbox frame 中；错误局部显示并保留源码。不要为了主题变化重建编辑器。

导出捕获当前稳定快照（不写文件、不标已保存、不改变历史），用同一 Milkdown parser/schema 在独立临时转换器生成 HTML；本地图片内嵌并校验解码，失败应停止导出，不能静默漏图。相对链接在转换器中收集完整文字／地址清单；HTML 和打印均须先取消或明确同意转为普通文字，再输出同一份快照。未提供确认回调时拒绝降级；确认不会放开危险协议，也不推测跨文档 HTML 路径。导出补齐唯一标题 ID，重复标题沿用 Milkdown 的 `-#2` 后缀，编码片段按浏览器解码匹配。当前不自动抓取远程图片，不支持原始 HTML 文档导出。HTML 自带限制性 CSP 和打印样式；WKWebView 可能忽略标题 keep-with-next，打印时在标题盒内预留约三行正文高度并以负外边距归还流空间，避免整章禁止分页；长段落、代码和表格仍可拆页。macOS 的 PDF 通过原生系统打印对话框的“存储为 PDF”完成，取消不代表生成文件。打印窗口不参加正文关闭协调，也不获得主窗口 IPC 能力；仅允许导航至单个自包含缓存 HTML，关闭后清除，异常退出的残留下次覆盖，不保存历史列表。macOS 原始 IPC 图片响应可能是字节数组或 ArrayBuffer，须归一化成 Uint8Array，不能直接把数组作为 Blob 字符串。

冲突对比为只读编辑快照与最新磁盘版本，按逻辑行显示多个插入／删除／修改片段、双侧行号及前后导航。超过 10 行的未修改区域默认保留首尾各 3 行，可展开全文；末尾换行差异保留，LF／CRLF 比较与两侧行尾／BOM 信息分开呈现，纯格式变化有明确提示。公共首尾线性裁剪后，按行 LCS 最多分配 100 万个 Uint32 单元（约 4 MB）；先驻留行标识，避免矩阵内反复比较长字符串。超预算退回首尾之间的单范围并提示“简化展示”。复用共享 exact-file watcher，保留两秒轮询、聚焦及手动刷新；正文／路径／格式相同则复用结果与 DOM，代次阻止迟到读取，关闭时清理 watcher／计时器。读盘失败清除旧视图并反馈；不自动合并，不替代保存时的最终磁盘预检。

### 定向回归入口

- `test-source-reveal-browser.mjs` 用独立 span 参考核对中文、软换行、长行，以及字体／缩放／宽度变化后的可见性、选区和镜像销毁；`test-source-find-browser.mjs` 覆盖查找与原生 textarea 历史。
- `test-conflict-diff-browser.mjs` 覆盖分散差异、行号、导航、展开、自动刷新后的 DOM／滚动／焦点保留及 Source 撤销／重做。
- `test-export-links-browser.mjs` 覆盖 HTML／打印的取消、明确继续、快照隔离及普通／中文／重复／编码锚点；`test-preview-export-browser.mjs` 覆盖 Mermaid 主题、加载、错误、sandbox、源码保留、导出与冲突刷新。
- 队列单测 `src/editor/milkdown/mermaidQueue.test.ts` 覆盖请求合并、预览取消、运行中结果、错误恢复及导出独立性。上述浏览器 IPC 为模拟；实际发行包与原生验证范围见[已知问题](KNOWN_ISSUES.md#尚未覆盖的验证范围)，旧 CI 或本地检查不能作为新提交的通过证据。

### 固定样本与性能结果

入口 `scripts/measure-scoped-review-browser.mjs` 使用 Vite 开发浏览器与合成样本，测量和构建／测试分开。以下为 0.4.0 优化前后记录；保留首次与较慢结果，不代表原生按键延迟或原生提速。

| 对象              | 固定条件                                                                                                         | 前后结果与边界                                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source 定位       | UTF-8 1,000,000 B、680,000 UTF-16 单元，单字“甲”匹配 160,000 次，SHA-256 前缀 `440ae692b5a5`；交替前后定位 20 次 | Chromium／WebKit 中位数由 99.95／107 ms 降至 0.30／2 ms；首跳由 107／106 ms 增至 141.8／202 ms。复用消除重复全文镜像布局，但首次与失效后的布局仍有成本。                                                    |
| Source 扫描与分配 | 同一文本及查询，扫描和滚动定位分开计时                                                                           | 仅计数中位数约 3.6／5 ms，扫描并创建 16 万对象约 5.9／6 ms；上一个匹配仍复制／反转 16 万引用，约 0.1 ms／低于计时分辨率。查找扫描未重写，这些成本不能与布局混算。                                           |
| Mermaid 队列      | 6 图×18 边，SHA-256 前缀 `f0334fb28ed3`；主题变化、退出阅读、销毁预览各 3 次，均在队列启动前失效                 | 旧任务进入 render 从 6/6 降至 0/6。退出／关闭后的标记任务等待由 Chromium 395–477 ms、WebKit 274–284 ms 降至 9–10 ms、0–1 ms；新主题首个任务与排在新图之后的标记分别记录，不能混算。不是中断正在运行的渲染。 |

序列化 matcher 优化的生命周期与验证边界见[补丁说明](../patches/README.md)。固定浏览器大文档转换耗时降低，不意味着输入 P95 改善、所有长任务消失或原生内存改善。

Quick Open 保留单 IPC、分批扫描、取消与数量限制，不新增结果缓存。固定 80 目录×100 文件的普通浏览器模拟 IPC 三次打开，首批约 16.0／3.6／3.8 ms，完成约 21.9／9.4／7.5 ms；入口 `scripts/measure-quick-open-repeat.mjs`。这些结果不足以支持真实文件系统缓存优化结论。

### 大文档输入的固定比较

`measure-document-input.mjs LABEL ordinary|profile` 复用 `performanceSamples.mjs` 的混排 1,000,215 B、纯段落 1,001,442 B 和 10,000 行单代码块 350,010 B 样本。先记录 HEAD、含未跟踪文件的工作区补丁及 SHA-256、源码／构建产物清单和构建环境；不能把带未提交成果的工作区视为纯 HEAD。普通生产构建必须关闭所有诊断标志，显式 profile 构建用独立产物和端口，结果分开记录。测量时不并行编译或测试。

固定输入为单次 `X`、600 ms 空闲、外部每 80 ms 排定 30 个按键、600 ms 空闲、再输入 10 个按键、手动保存及 1,600 ms 观察。每场景至少三次新页面；保存每次原始 JSON／全文，保留首次和较慢结果。读取编辑器当前完整不可变模型，与原模型加固定输入逐项比较；另用独立 fixture AST 生成完整预期 Markdown，严格比较最终保存文本及 Source 文本，不能只查找标记。DOM 描述读取仅用于外部测量，不为普通应用增加模型探针或全局对象。

普通构建记录 `beforeinput` 到 DOM 观察器见到模型变化的时间、input 事件时间、长任务与 CDP 布局／样式累计。DOM 观察器包含投递成本，input 事件不代表整个输入事务完成，rAF 仅是呈现机会；自动化往返也不等于原生按键延迟。profile 另记录包含插件处理的 `editor-dispatch`、其内 `editor-view-update`、序列化及其内 remark stringify，并保留 CPU 采样／源码映射，包含关系不能相加。运行入口示例：

```sh
MILO_TEST_URL=http://127.0.0.1:1421 MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-input-before node scripts/measure-document-input.mjs before ordinary
MILO_TEST_URL=http://127.0.0.1:1422 MILO_INPUT_DIST=/private/tmp/milo-profile-dist MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-input-profile node scripts/measure-document-input.mjs before profile
```

第三轮选择的局部热点是 Prism 的变更范围检测：闭合、单步、同一文本块内的文本替换直接读取 `ReplaceStep` 范围，不再扫描长块未变尾部；结构／语言／复合事务保留原完整 diff。高亮预算、DOM、事务所有权和保存边界不变，增量结果用完整重新高亮对照。诊断中 41 次长代码输入的事务累计中位数由 97.6 ms 降至 65.7 ms；普通构建模型观察中位数仅由 33.6 ms 到 33.3 ms，P95 样本中位数从 53.2 ms 到 57.3 ms，不能宣称整体输入延迟改善。混排序列化仍是独立成本，本轮未重写；长代码主要等待还需浏览器编辑／DOM 同步及原生 WKWebView 进一步归因。`test-code-header-browser.mjs` 另检查 10,000 行完整保存／撤销／重做／Source 文本及稳定 pre。结果不验证原生性能或内存预算。

### 导出任务、取消与大小预算

HTML 和系统打印共用一个固定文档快照。检查内容时，先在模型中拒绝远程／不支持的图片与缺少相对路径基准，再创建不带可加载图片地址的临时 DOM；保留原有相对链接降级确认和后端资源授权。实际文件读取或解码错误仍可能在后续图片阶段发现，预检不是原生文件可读性保证。

进度面板按检查内容／转换图表／处理图片／输出显示真实阶段，图表和图片显示完成数／总数，不估计百分比，也不自动聚焦。准备阶段和 await 边界检查任务 AbortSignal；取消移除排队图表任务、忽略已运行图表或 IPC 的迟到结果、终止 FileReader，并释放临时解码源、转换器和任务缓存。已开始的同步库代码不能强行中断；Milkdown 创建完成后才安全销毁。取消不写正文或改变编辑历史，可以重新导出。

Windows 开发版把 PDF 文件导出与打印分开。直接导出复用同一离线 HTML 快照、资源预检和准备阶段取消。交给 `export_document_pdf` 后，可在原生保存或替换框取消。仅接受实际选择的 .pdf 路径。对已有目标按当前版本再次确认，发布前核对时间戳和 SHA-256；新目标以不覆盖方式提交。外部进程仍可能在最后核对与替换之间改动已有目标。WebView2 在临时隐藏窗口内通过 `PrintToPdfStream` 生成数据，输入与输出各自上限为 48 MiB，不会在接口不可用时自动改用打印驱动。完整 NSIS 作业用 `test-windows-pdf-export.ps1` 操作安装版，另用仅供 CI 的 `pypdf` 检查实际 PDF 的字体、正文、图片和长文次序。系统打印与独立 Chromium 对照仍分别执行。

HTML 选择位置时仍可取消任务；应用不能强行关闭已打开的原生文件选择框，但迟到的路径不再触发写入。最后一次取消检查与 `write_document_export`／`print_document_export` 调用之间不再 await；提交输出后隐藏应用取消入口，等待写入结果，打印继续／取消由系统窗口负责。交给系统打印不等于 PDF 已生成，也不会被报告成应用取消成功。

前端按最终转义后的 HTML、元数据、SVG 与 data URL 累计 UTF-8 字节，保留 48 MiB 上限。对本地图片，在 FileReader 编码前预留 `4 × ceil(原始字节数 / 3)` 加 data URL 前缀，乘以最终嵌入次数；最后使用同一分块序列化器复核预算，只有预算内内容才合并为完整 HTML。解析模型与库生成单个 SVG 仍有不可消除的临时分配，这不是整个进程的内存预算。后端每图 16 MiB、最终 HTML／打印 48 MiB 及授权检查保持不变。

读取、编码和解码结果按解码且消解 `.`／`..` 后的绝对路径在当次任务内复用，完成／失败／取消后清空，无全局图片缓存；不把不同符号链接路径假定成同一身份，后端仍独立 canonicalize 并检查授权。

`test-export-workflow-browser.mjs` 在 Chromium／WebKit 覆盖真实 Mermaid／FileReader／解码、阶段计数与焦点、重复图片、预检失败、48 MiB 预算、取消／迟到结果／重试、提交边界、快照与撤销／重做。组件／流水线与队列单测另覆盖 await 中取消、准确 UTF-8 边界和 SVG 样式文本转义。原生隔离 debug 包已检查实际 HTML 和系统“存储为 PDF”；本次应用退出后仍观察到既有单文件打印缓存残留，测试标识的残留已归档清理，本轮没有扩大修改进程退出生命周期。浏览器模拟 IPC 不代替原生取消竞态、真实输入法、实体打印或内存验收。

Windows 2026-12-12 实机报告的菜单退出、任务导出、固定自动保存前提及平台文案跟进见 [W-01–W-04 记录](WINDOWS_REPORT_FOLLOWUP.md)。报告中 Node 22 默认并发首次两项失败与低并发通过分别保留，不能改写为所有默认并发均通过。此轮 NSIS 仅留在隔离 runner 内验证，不上传新的公开安装器。
