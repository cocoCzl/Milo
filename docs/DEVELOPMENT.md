# 开发指南

Milo 使用 React、TypeScript、Milkdown/ProseMirror 和 Tauri/Rust。领域术语、文件语义、隐私及安全保存契约见根目录 [CONTEXT.md](../CONTEXT.md)；当前用户限制见[已知问题](KNOWN_ISSUES.md)。

## 环境与启动

需要 macOS、Node.js 24、稳定版 Rust、Xcode Command Line Tools；发布构建另需两个 macOS Rust target。按锁文件安装，不在无关任务中升级依赖。

```sh
npm ci
npm run tauri -- dev
```

`npm ci` 的安装脚本会校验并应用锁定 Milkdown 7.22.1 的局部 matcher 补丁，
不升级依赖。补丁范围、schema 生命周期、失效及撤回步骤见
[依赖补丁说明](../patches/README.md)。使用 `--ignore-scripts` 安装后须显式运行
`node scripts/apply-dependency-patches.mjs`；遇到版本或文件哈希不一致应停止检查
原因，不能跳过补丁继续构建。

只运行前端时使用 `npm run dev -- --host 127.0.0.1`。浏览器没有原生文件系统 IPC，相关验证必须使用现有模拟 harness，不能作为桌面应用的保存验收。

## 检查

在仓库根目录运行；CI 定义以 [.github/workflows/ci.yml](../.github/workflows/ci.yml) 为准。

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
npm run tauri -- build --debug
```

Markdown 被全仓 Prettier 配置排除，修改文档时显式检查，例如 `npx prettier --check --ignore-path /dev/null README.md README.zh-CN.md CONTEXT.md 'docs/*.md'`。测试 fixture 的精确文本仍应保持不变。默认测试并发失败与低并发重跑须分别记录，不放宽断言或随意延长超时来掩盖问题。

浏览器回归需先安装锁定版本的 Playwright 浏览器，再在另一终端保持开发服务器运行：

```sh
npx playwright install --with-deps chromium webkit
npm run dev -- --host 127.0.0.1
```

在测试终端运行：

```sh
MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-browser-check npm run test:browser
MILO_OUTLINE_ARTIFACTS=/private/tmp/milo-browser-check-webkit MILO_BROWSER=webkit npm run test:browser
```

其余交互脚本按受影响功能选择，名称与 CI 保持一致。 `test-navigation-ui-browser.mjs` 覆盖菜单图标／分组、长标签、侧栏 Quick Open、独立大纲滚动与指针／键盘调宽，在三主题、90%/120%/140% 界面缩放及 1600/1150/720px 窗口下运行；另检查未保存内容、视图身份、撤销／重做、保存及同名文件提示。两个浏览器引擎均纳入 CI，截图和 JSON 写入 `MILO_OUTLINE_ARTIFACTS` 指定的仓库外目录。`tests/fixtures/outline-long.md` 和源码内 fixtures 是合成回归材料，应保留。`npm run test:performance` 提供浏览器开发样本，不是原生性能预算签核。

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

已有工具接受显式路径，不默认扫描用户文件：

```sh
node scripts/summarize-native-profile.mjs /private/tmp/milo-profile.jsonl BUILD_ID
node scripts/sample-native-memory.mjs baseline /private/tmp/milo-memory-baseline.json
node scripts/sample-native-memory.mjs sample /private/tmp/milo-memory-baseline.json /private/tmp/Milo-validation.app /private/tmp/milo-memory-sample
```

内存 baseline 在启动隔离应用前采集；sample 只接受系统临时目录中明确指定的新进程 `.app`，进程归属有歧义时停止。比较使用相同构建配置、文件、访问顺序和静置时间，记录主进程及 WebKit 子进程，聚合 physical footprint 去重，不以进程 RSS 简单相加代替。没有完整输入终点或连续帧时，不推断首次可输入或无白屏。

截图、日志、原始采样、补丁、临时应用、内部报告和真实用户文件放在仓库外；现有 `.tmp/` 仅作为被忽略的临时输出。有效脚本、合成 fixture、产品资产与许可证保持在仓库中；忽略规则不能自动移除已跟踪内容。

正式打包、签名和发布授权见[发布指南](RELEASE.md)。

## 本次审查测量入口

本阶段已收口：内存矩阵、AX、图片对照及内存策略变更均暂停，下列脚本仅供显式手动复现，不是待继续队列或普通发布入口。当前交付状态、场景收益和未验证项见[审查摘要](REVIEW_SUMMARY.md)。普通构建不启用 `VITE_MILO_PROFILE`、`VITE_MILO_TECH_PROFILE`、`VITE_MILO_OPEN_PROBE`、`VITE_MILO_INPUT_TRACE`，Rust 默认 features 为空；`diagnostics` 和 `native-test` 仅供明确选择的隔离构建。浏览器回归通过测试 harness 显式注入 IPC，不在应用构建中导入该 harness 或原生采样脚本。

本轮全文序列化的触发链、有限结果复用、代价与验证边界见[序列化复用](SERIALIZATION_REUSE.md)。`measure-serialization-reuse.mjs LABEL ordinary|profile` 固定比较小文档与结构密集文档，要求显式仓库外输出和匹配的构建类型；`test-serialization-reuse-browser.mjs` 覆盖缓存结果经会话保存的竞态、失败、源码和冲突路径，纳入两引擎 CI。它们不会进入普通应用运行路径，也不恢复上述已收口实验。

持续输入中的自动保存预检、阶段拆分、普通构建结果及保留的长任务限制见[持续编辑响应](EDITING_RESPONSE.md)。`measure-editing-response.mjs LABEL ordinary|profile` 使用固定文档、80 ms 外部按键计划及模拟 IPC；可用 `MILO_EDITING_DOCUMENT` 固定起点文档，`MILO_EDITING_PHASES=1` 另取单轮结构样本的布局归因。该入口仅显式运行，不代表原生或真人验收。

该测量入口在诊断组的每轮操作中记录 CDP Layout／Style／Script 差值，并保留原始 `.cpuprofile`；`markdown-remark-stringify` 是全文转换内部的 remark 输出阶段，不能与包含它的 `markdown-serialize` 相加，两者差值也不是独立测得的纯模型遍历耗时。普通组不启用这些诊断探针。两组均保留每轮最终完整 Markdown 与哈希，便于逐字节比较和全文语义核验。固定输入应与 JSON 一起保存；自定义小样本沿用入口内部的 `development` 名称，报告应写实际字节数与哈希。不同构建／阶段归因实验使用不同 LABEL，避免覆盖原始 CPU 文件。性能采样期间不得并行编译或运行测试。

`measure-audit-browser.mjs` 用普通生产前端比较 1/5/20 标签、1 MB 普通与结构密集文档及超长代码块，记录读取数、DOM、JS 堆和输入到连续帧的耗时。输入必须命中正文字符，并由保存后的 Markdown 核验已进入模型；点到编辑器外层的 DOM 输入不是有效样本。通过 `MILO_TEST_URL` 指定普通生产预览地址；JS 堆不是原生 physical footprint。`measure-sidebar-renders-browser.mjs` 是开发版组件更新和大目录诊断。目录控制器仍持有页、错误、展开和请求代次；文件、目录、加载、错误与续页行由统一窗口层呈现。滚出视口不卸载目录控制器；折叠、侧栏隐藏和缓存恢复仍沿用原规则。详见[目录窗口化](DIRECTORY_WINDOWING.md)。原生内存以独立进程的已采样快照为准，未连续采样时不得把所见最大值写成真实峰值；关闭标签后的回收需单独记录。`measure-editor-phases-browser.mjs` 只用于显式 `VITE_MILO_PROFILE=1` 的辅助诊断，分开观察高亮和全文序列化。`test-audit-browser.mjs` 覆盖三主题窄窗抽屉、标签、查找替换与撤销；原有浏览器回归仍需运行。这些脚本支持已有的 `MILO_OUTLINE_ARTIFACTS`，原始输出放在仓库外。

目录续页的路径 Set 仅在单次合并内存在：保留旧页对象和顺序，只排除旧页已有的路径，不额外删除新页内部重复项。快照校验和请求代次检查仍在合并之前执行，不以独立路径缓存绕过现有预算。`measure-directory-merge.mjs baseline|optimized OUTPUT.json` 测量 Node/V8 中原表达式／实际生产合并函数的纯计算；`MILO_TEST_URL=生产预览地址 MILO_OUTLINE_ARTIFACTS=仓库外目录 node scripts/measure-directory-navigation.mjs LABEL` 测量 1,000／10,000 纯文件、混合目录和 110 个分支展开的三轮模拟 IPC 交互，记录累计加载、DOM、五段滚动到两帧及键盘定位。可用 `MILO_DIRECTORY_SCENARIOS=files-1000,files-10000,mixed,nested` 选择既定场景。累计耗时包含自动化、React 和布局，不能当作文件系统或磁盘耗时。旧入口现转发到支持窗口化的测量器，输出改为 `tree-LABEL.json`；当前对照使用 `measure-windowed-tree.mjs LABEL`，同样要求显式指定生产预览地址和仓库外输出目录。`test-directory-tree-browser.mjs` 验证混合树、辅助行、嵌套键盘导航、焦点保留、滚动锚点、三主题、90%/140% 和抽屉；两个浏览器引擎均纳入 CI。

当前机器的 Rust 1.94.1 与 macOS 链接工具在剥离过程宏符号时曾生成 dyld 拒绝加载的 LINKEDIT。若遇到 `can't find crate` 且直接加载对应 dylib 报 `mis-aligned LINKEDIT string pool`，本地验证可显式设 `CARGO_PROFILE_RELEASE_STRIP=none`（测试／开发配置对应 `CARGO_PROFILE_DEV_STRIP=none CARGO_PROFILE_TEST_STRIP=none`），使用临时 `CARGO_TARGET_DIR`。这是测量环境记录，不修改项目发布配置，也不豁免任何质量门禁。

### 已访问视图与关闭回收

Milkdown 7.22.1 的 `MILKDOWN_STATE_TRACKER` 插件闭包更新原始上下文；内部 editor-view 清理闭包销毁最初创建的 EditorView。仅保存 EditorState 后直接移植到另一个视图，会使上下文仍指向旧视图，且 Milkdown 销毁不能释放新视图。`tests/probes/viewLifecycle.ownership.test.ts` 保留这两个生命周期约束。安全的后续方案需要先建立同一会话内可替换的视图所有者，统一上下文、销毁、NodeView 工厂、插件视图及 DOM 容器，再验证同一 EditorState 的历史、选区、滚动、异步任务和组合输入；不能直接增加卸载数量限制。

`scripts/prepare-native-memory-run.mjs REVIEW_DIRECTORY BUILD-SCENARIO-COUNT-rN` 只准备独立的 `io.github.milo.audit.stage2` 设置和临时合成文件，拒绝覆盖已有试次；运行前关闭上一个测试进程。`native-memory-runner.mjs TEMP_APP.app RUN_DIRECTORY` 记录四类进程的 physical footprint，每个样本保留实际间隔和采样开销。默认目标间隔为 1 秒，包含采样耗时；最大值仅为采样最大值。`native-memory-matrix.mjs REVIEW_DIRECTORY` 顺序准备与启动 1/5/20 标签、四场景、三重复的普通构建，实际操作仍须通过原生界面完成并独立保存动作记录。关闭后的设置变化可启动 121 秒观察，但必须另外核验无文档界面，不能把进程终止当成保存或关闭验收。`summarize-memory-runs.mjs REVIEW_DIRECTORY` 从原始数据整理采样最大值及关闭后 30/60/120 秒快照；缺失、失败及部分核验试次须单独报告。

`test-reclamation-browser.mjs` 必须使用显式 `VITE_MILO_PROFILE=1` 前端。它在模拟 IPC 下重复访问、编辑、关闭，核对资源销毁与监听，并观察自然 FinalizationRegistry 回调；不请求 GC。已销毁不等于已回收，未收到 finalizer 不等于泄漏；浏览器 JS 对象回收也不能解释原生 WebKit/GPU 缓存。普通 Release 不注册这些回收探针。
