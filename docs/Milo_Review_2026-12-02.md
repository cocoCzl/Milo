# Milo 功能、UI 与性能评审

评审日期：2026-12-02。基线：[master / ea5be86](https://github.com/cocoCzl/Milo/commit/ea5be86b560c1d2233569f3b14ca35aebbab870d)，开发版本 0.3.8（未发布）。结合用户提供的三张 macOS 截图。

## 1. 结论与证据边界

Milo 已有比较完整的本地 Markdown 编辑基础：三种模式、自动保存、外部修改检测、未命名文档恢复、快速打开、文档内查找替换、大纲、主题和独立缩放。下一阶段应优先提高“放心写、容易找、长文档持续编辑”的体验，再补技术文档预览与交付能力。

界面应保留当前清爽的文档中心设计。最有价值的调整是长文件名辨识、菜单图标语义、正文与两侧栏的空间分配，以及让已有能力更容易被发现。

本次实际完成：

- 通过 GitHub 核对仓库、默认分支、近期提交及 README；本地检出的提交与上述基线相同。
- 阅读会话、保存、编辑器、源码模式、查找、大纲、目录树、快速打开、图片、语法高亮、主题布局、Rust 文件操作及相关测试和设计记录。
- 运行前端测试：71 个测试文件、653 项测试通过；使用 `npm test -- --maxWorkers=2`。
- 运行 `npm run build`：TypeScript 检查和 Vite 生产构建通过。
- 未修改项目源文件；工作树保持干净。
- 未完成浏览器交互回归：锁定版本 Chromium 下载失败，系统 Chromium 启动器所指向的实际二进制也不存在。未取得本轮浏览器性能数字。
- 当前环境不是 macOS；未运行原生 Rust/macOS 构建、真实磁盘保存或真人输入法验收。报告中的历史性能数字明确来自仓库已有记录，不能作为本次实测。

证据类型：**已确认**指截图、代码或本次检查直接支持；**历史问题**指仓库记录且本轮未复现；**待测方向**指代码存在相应代价，但尚未确认用户可感知的瓶颈；**功能建议**不代表已有实现出错。

## 2. 已有能力应保留，不要重复建设

| 能力 | 当前实现 | 后续关注 |
| --- | --- | --- |
| 编辑／阅读／源码 | Edit/Read 共用视图；Source 按需加载 | 补齐 Source 查找能力和模式切换解释 |
| 文档内查找替换 | 可视化编辑支持大小写选项、单次／全部替换 | 查找输入框和正文的撤销焦点需清楚；Source 功能不对齐 |
| 快速打开 | Cmd+P、当前文件夹内递归发现、流式结果、取消与数量预算 | 可见入口、重复打开扫描成本 |
| 目录性能 | 已有分页、快照验证、缓存及混合树窗口化 | 不再把“增加文件树虚拟列表”作为新任务 |
| 高亮 | 单块 16,384 UTF-16 单元、单行 1,000 单元预算；局部编辑快速路径 | 全文有很多中小代码块时的累计代价 |
| 大纲 | 子树身份缓存、标题 DOM 缓存、滚动二分定位 | 大纲列表本身的重建与大量标题的渲染 |
| 图片 | 本地图片 `loading=lazy`、异步解码；远程图片需手动加载 | 图片工具、资源导出、加载后布局稳定 |
| 全文转换 | 防抖发布、单条结果复用、重做复用、自动保存预检 | 剩余单次转换长任务 |
| 排版 | 字体风格、720/860/960px 阅读宽度、行距、文档／界面缩放、三主题 | 改善默认组合和设置可发现性 |
| 文件安全 | 原文保存复用、Front Matter 保留、BOM/CRLF、冲突保护、Safe Save | 中文退出路径和可恢复历史 |

代码依据：[DocumentPanel](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/app/DocumentPanel.tsx)、[混合目录窗口化](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/docs/DIRECTORY_WINDOWING.md)、[headingNavigation](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/milkdown/headingNavigation.ts)、[imageNodeView](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/milkdown/imageNodeView.ts)。

## 3. 功能：优先处理什么

### F1 — P0：完成中文输入退出保存问题的闭环

**历史问题。** 已知问题明确保留：代码块中简体拼音候选尚未确认时按 Cmd+Q，曾把原始拼音写入磁盘。当前的组合输入稳定保护不等于历史根因已经修复。查找替换与撤销的历史异常也未确认根因，后续通过场景不能覆盖这项结论。

建议把退出请求、composition/input、编辑模型版本、最终保存快照和退出批准关联起来，在隔离合成文件上定位。验收至少区分正文／代码块／表格／Source，已确认／未确认候选，以及 Cmd+Q、关窗、关标签。成功标准是逐阶段检查真实磁盘文件，并关闭重开核对；不是只看“已保存”文字。

这是会影响用户信任的工作，应优先于新增装饰性功能。依据：[KNOWN_ISSUES](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/docs/KNOWN_ISSUES.md)。

### F2 — P1：让源码模式具备完整的日常编辑能力

**已确认的功能差异。** Source 使用原生 textarea，查找基于 `indexOf/lastIndexOf`，精确区分大小写；当前没有可视化模式的替换控件、匹配数量和 Aa 开关。对技术文档工具，源码不应成为“需要精确修改时功能反而减少”的入口。

建议按顺序补充：匹配数量与无结果提示 → 大小写选项 → 单次／全部替换 → 可选行号与行定位。保留原生撤销分组、IME 边界和 Front Matter 全文编辑语义。

若这些能力在 textarea 上逐渐变得复杂，再评估按需加载专业源码编辑组件；不能因为要加行号就直接替换编辑内核。新增组件也会带来体积、内存和输入法验收成本。

依据：[SourceEditor.tsx:154](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/source/SourceEditor.tsx#L154)。

### F3 — P1：增加有界本地历史和外部修改对比

**功能建议。** 当前有未命名文档恢复、磁盘写入恢复以及冲突操作，但这些不等于用户可以浏览和恢复过去版本。Source 切回可视化后的检查点只在当前会话中可复制，也不是持久备份。

建议为已保存文档提供有数量／总容量上限的本地版本历史，明确“保存时间、修改来源、恢复为副本”。外部修改提示增加“查看差异”，再让用户选择重载、保留或另存为。先支持行级对比与安全恢复，再考虑自动合并。

快照安排在稳定保存后或明确的模式边界；不要每按一个键就复制全文。历史放应用数据目录，提供关闭和清除入口。

依据：[DocumentPanel 冲突操作](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/app/DocumentPanel.tsx#L267)、[Source 检查点](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/hooks/useDocumentSession.ts#L332)。

### F4 — P1：给技术文档补 Mermaid 预览与导出

**已确认 + 功能建议。** 代码块语言选项中有 Mermaid，但当前依赖和渲染实现未提供图表预览。选择 `mermaid` 只设置语言，不等于能看到流程图。

对截图里的 JDBC 设计文档，调用链、系统结构、时序图的价值很高。建议先提供代码／预览切换：仅遇到相关代码块时加载渲染器；不可编辑的预览与稳定代码 DOM 分离；错误就地提示，代码始终可复制和编辑；多图文档按需处理。

同时规划打印／PDF 和独立 HTML 导出。先确保标题分页、表格宽度、代码折行、中文字体和本地图片正确，导出内容不包含侧栏、块按钮与编辑控件。公式、脚注按真实使用需求再排期。

依据：[Mermaid 语言项](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/milkdown/codeBlockNodeView.ts#L20)、[package.json](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/package.json)。

### F5 — P1/P2：改善“找到文档、找到内容”

Cmd+P 已实现，建议在侧栏文件夹标题附近放一个轻量搜索入口并显示快捷键；没有当前文件夹时，仍可优先搜索已打开／最近文档。避免为了提高可发现性再增加一整排工具栏。

第二步才做当前文件夹全文搜索：结果显示文件名、上下文和命中位置，支持取消、忽略目录与结果上限。先做只读搜索；跨文件替换需要额外设计预览、确认和恢复，应单独立项。

### F6 — P2：多标签与资源工具

建议依次提供重新打开刚关闭标签、关闭其他／右侧标签、标签排序和可选固定。关闭操作复用既有稳定保存与关闭协调，不能绕开未保存内容处理。

图片工具可增加查看原图、编辑 alt、复制相对路径和打开资源位置。导出文档时可选择连同引用资源打包。不要自动删除未引用图片，因为其他文档可能引用同一资源。

树内重命名、新建目录很方便，但当前明确把文件管理交给 Finder。若新增，必须同时处理打开标签身份、监测、相对图片及跨文档链接，不宜混入一轮纯 UI 打磨。

## 4. UI：保留风格，改善辨识和布局

### U1 — P1：修复更多菜单的图标与分组

**截图与代码均确认。** “在 Finder 中显示、复制文件路径、隐藏侧栏、关闭大纲、进入专注模式”等操作通过同一 `fileActions` 映射赋予 `FolderOpen` 图标。这使不同动作在视觉上难以区分。

建议由每项操作提供自己的图标，按“文件操作／显示布局／设置”分组。复制路径用复制图标，侧栏和大纲用对应面板图标，专注模式沿用顶部图标。可保持顶部快捷按钮和菜单入口同时存在，它们服务于不同的发现方式。

依据：[ApplicationMoreMenu.tsx:68](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/components/ApplicationMoreMenu.tsx#L68)。

### U2 — P1：长文件名不要只留下相同前缀

截图中两个标签都以 `AJDBC_...` 开头，被截断后不容易立即识别。当前标签内容最大宽度为 190px，已有完整路径 tooltip，并对同名文件显示父目录，不能把 tooltip 当成缺失功能。

建议活动标签可适度加宽；采用保留关键后缀或中间省略；增加标签列表入口。文件树保留完整路径提示，可选隐藏 `.md` 后缀以节省空间。以 `AJDBC_INTERVIEW_GUIDE.md` 和 `AJDBC_TECHNICAL_DESIGN.md` 这组真实形态验收，而不是只用短标题。

依据：[global.css:500](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/styles/global.css#L500)、[App 标签实现](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/app/App.tsx#L950)。

### U3 — P1：协调正文、侧栏和大纲的空间

**截图观察与设计建议。** 第二张截图中正文左侧留白明显，右侧大纲又使长章节名截断。截图间可能存在缩放差异，因此不从截图反推实际字体或像素缺陷。

当前已经支持侧栏拖宽、三档阅读宽度及响应式大纲；正文区域宽度不足 1150px 时切换抽屉。建议进一步按剩余空间、界面缩放和文字可读宽度协调布局，让用户能单独调整大纲宽度，避免只改正文宽度却不能解决导航截断。

建议保留宽屏居中阅读，同时为技术文档提供“紧凑布局”组合：较小的正文外侧留白、清晰的导航列、仍有足够长度的正文行。不要把所有空白都填满，也不要把字号缩小作为腾空间的主要手段。

依据：[布局变量](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/styles/global.css#L145)、[响应断点](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/app/App.tsx#L400)。

### U4 — P2：大纲更适合长技术文档

已有深度选择、折叠、活动标题及完整标题 tooltip。可以增加：大纲内标题搜索、全部折叠／展开、可选隐藏唯一文档总标题、当前项允许两行显示。保留滚动时活动章节定位和手动浏览位置，避免大纲频繁抢回视口。

### U5 — P2：降低代码块与重复装饰的视觉重量

截图里短代码块的标题条占比偏大；可压缩标题条垂直空间，把“代码块”泛化标签弱化，让语言和复制操作更直接。代码折行开关通常比持续显示更多装饰更实用。

侧栏的 Milo 品牌行在原生标题栏已经显示名称时存在重复，可缩紧；不要改动原生标题栏拖动和系统窗口按钮行为。现有灰白与蓝色强调色足够统一，无需为了“高级感”增加渐变、玻璃效果或更重阴影。

### U6 — P2：把已有排版能力变得容易找到

正文／界面缩放、阅读宽度、字体与行距已经存在。建议提供轻量“排版”入口或预览，让用户知道自己调的是正文还是整个界面。若加字数、选中字符数和阅读时长，放按需显示的小面板，遵守当前无永久状态栏的设计方向。

## 5. 性能：明确剩余代价，不重复旧优化

### P1 — 单次全文序列化仍是优先调查项

**已确认实现 + 历史测量。** 真正内容变化仍通过主线程 `serializerCtx(doc)` 转换全文。已有优化减少重复转换，但不降低每次不同文档转换的全部成本。

仓库《持续编辑响应》记录：结构约 1MB 样本的普通生产浏览器最长任务仍约 70–76ms；输入到帧机会 P95、立即保存等指标没有稳定改善。这里是历史浏览器／模拟 IPC 数据，不是本次测得的 macOS 延迟。

建议先拆开模型到 AST、AST 到 Markdown、等值检查、React 发布、布局与保存等待的耗时。只有热点明确后，再做 Worker 原型或增量转换评估。Worker 的全文快照生成和传输本身也有主线程成本；必须验证版本过期、取消、IME、退出等待与输出一致性。按块拼接需要考虑跨块引用定义，不能默认安全。

依据：[MilkdownEditor.tsx:329](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/milkdown/MilkdownEditor.tsx#L329)、[EDITING_RESPONSE](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/docs/EDITING_RESPONSE.md)。

### P2 — 已访问标签保留完整视图，内存治理要先处理生命周期

**已确认的设计取舍。** 未访问标签延迟加载，但访问过的可视化编辑器继续挂载，只是隐藏。访问过 Source 后，其 textarea 也会保留；这保护了历史与选区，也增加多标签驻留对象。

建议明确区分“文档会话与撤销状态”和“DOM 视图生命周期”，先建立可替换视图所有者，再评估后台视图释放。当前 Milkdown 上下文、销毁闭包和 NodeView 所有权存在已记录约束，不能简单加一个 LRU 然后 destroy，否则可能丢撤销历史或保留错误上下文。

验收按 1/5/20 标签分别测未访问、全访问、编辑、关标签后 30/60/120 秒，并保留撤销、重做、滚动和未保存内容检查。200MB 是目标，当前没有达标证据；内存偏高也不能直接认定泄漏。

依据：[DocumentPanel.tsx:77](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/app/DocumentPanel.tsx#L77)、[开发指南的视图生命周期约束](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/docs/DEVELOPMENT.md)。

### P3 — Source 普通输入逐次发布全文，值得单独测量

**代码确认，影响待测。** 普通非组合输入会读取 textarea 的完整 value 并发布；会话拆分 Front Matter、比较保存基线、更新 revision。这条路径不同于可视化模式的延迟发布。

先用 1MB 普通／结构文本测逐键输入的主线程成本。若确认为热点，可保留立即标脏，把较重的会话全文发布合并，手动保存和退出仍强制读取稳定最新值。不得再次通过每次 React 回写 textarea.value 破坏最近修复的原生撤销分组。

依据：[SourceEditor](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/source/SourceEditor.tsx)、[useDocumentSession.ts:270](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/hooks/useDocumentSession.ts#L270)。

### P4 — Quick Open 重新打开会重新扫描候选

**代码确认，影响待测。** 对话框关闭后卸载，再打开重新执行 `collectFolderFiles`。后端续页有快照缓存，但 offset=0 的读取会新扫描目录；不能因此把重复扫描说成已经完全缓存。

建议先测连续两次 Cmd+P 的首批结果时间和扫描请求数。必要时保留有界的当前文件夹候选缓存，先展示可用结果再校验；文件夹切换、过滤变化、目录变更及错误必须失效。不要为加速一个入口引入无界长期索引。

候选过滤当前每次查询遍历已发现文件，但只保留前 100 项，已经避免全量排序；仍需按 1,000/10,000 文件测量后决定是否继续优化。

依据：[QuickOpen.tsx:98](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/components/QuickOpen.tsx#L98)、[folderSearch](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/file-system/folderSearch.ts)、[后端目录读取](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src-tauri/src/file_system.rs#L521)。

### P5 — 高亮从单块预算进一步考虑整篇累计预算

**代码确认，影响待测。** 单块限额和单块编辑快速路径已有；首次构建仍遍历全文代码块，某些结构性变化会重新构建全文装饰。很多小代码块即使各自没有超限，总成本仍可能较高。

建议区分普通字符输入、代码语言修改、跨块粘贴和全文替换分别采样。只有全量路径成为热点时，再评估按不可变节点缓存 token、映射装饰并重算受影响块，或可见块优先处理。涉及输入法时保留稳定 contentDOM，不能频繁替换正在输入的代码 DOM。

依据：[miloPrism.ts](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/milkdown/miloPrism.ts)。

### P6 — 大纲列表可以先减少重复计算，再决定窗口化

已有标题子树缓存和滚动二分查找，不应笼统说“每次滚动都遍历整篇文档”。不过 `EditorOutline` 每次渲染仍构建层级 Map／Set、过滤可见标题并渲染全部可见行；正文变更也会更新位置索引。

建议先把只依赖 headings 和折叠状态的计算记忆化，再测 500/1,000 标题。若仍有明显 DOM 或提交成本，才引入大纲窗口化，并保留键盘焦点、折叠语义和活动项可见性。

依据：[EditorOutline.tsx:49](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src/editor/milkdown/EditorOutline.tsx#L49)。

### P7 — 文件 I/O 全局串行是正确性设计，先测排队

文档读写、图片写入和恢复事务走同一个 Documents lane；设置和草稿另有 lane，目录扫描也独立。大图片写入或慢文件事务可能让无关文档等待，但当前没有本轮排队耗时证据。

建议记录等待时间与实际执行时间，先合并可取消的旧工作或研究任务优先级。按文档拆锁必须处理符号链接、别名和恢复事务范围，不能直接用路径字符串做互斥键；不要以并行化为由削弱 Safe Save。

依据：[disk_job.rs](https://github.com/cocoCzl/Milo/blob/ea5be86b560c1d2233569f3b14ca35aebbab870d/src-tauri/src/disk_job.rs)。

## 6. 建议的实施顺序

| 顺序 | 工作包 | 成本判断 | 完成标准 |
| --- | --- | --- | --- |
| 1 | 中文退出保存与替换撤销历史定位 | 高、不确定性高 | 根因、针对性回归、普通原生构建真人复验 |
| 2 | 菜单图标、长标题辨识、可见快速打开入口 | 低至中 | 长名称、三主题、窄窗和键盘操作正常 |
| 3 | Source 查找对齐与模式边界提示 | 中 | 查找／替换／撤销／保存／重开一致，IME 不回退 |
| 4 | 结构长文档性能定向测量 | 中 | 分离序列化、布局、Source 发布、Quick Open 扫描，保留全部结果 |
| 5 | 外部变更差异查看、有界本地历史 | 中至高 | 可恢复、空间受控、磁盘失败不丢当前文档 |
| 6 | Mermaid 预览和 PDF/HTML 导出 | 中至高 | 按需加载、预览失败不损源码、导出复杂文档正确 |
| 7 | 已访问视图生命周期改造 | 高 | 内存收益与历史／选区／组合输入正确性同时满足 |

成本是相对工程复杂度，不是承诺工期。P0 是发布可靠性优先级，不表示所有低风险 UI 改进必须等到全部疑难问题解决后才能开展。

## 7. 验收样本与工程维护

固定小日常文档、约 1MB 普通文档、约 1MB 标题／表格／代码密集文档、多图片文档及大目录；每次对比使用相同文件与构建类型。记录打开到可输入、输入响应 P50/P95、最长任务、主动保存、切标签、Quick Open 首批结果和原生内存，不能把自动化往返等同于用户输入延迟。

建议给 UI 改动保留浅色／深色／暖色、窄窗、界面 90%/120%/140% 的回归矩阵；保留不同正文缩放。静态截图只能证明某一帧布局，不能证明连续滚动和输入法正确。

工程上，`App.tsx` 约 1,522 行、`MilkdownEditor.tsx` 约 1,715 行、`useDocumentSession.ts` 约 1,655 行、`global.css` 约 4,621 行。可以随着实际功能改动逐步拆分命令、会话生命周期与样式层，降低回归风险；文件长本身不是运行慢的证据。

另有文档漂移：`CONTEXT.md` 和历史 `REVIEW_SUMMARY.md` 仍包含“混合目录维持递归呈现”等早期描述，而当前代码及 `DIRECTORY_WINDOWING.md` 已说明统一窗口化。历史记录保留其基线语义即可；当前契约应更新或加清楚的版本标记，避免下一轮重复实施已完成优化。

短期不建议把主线投入账号体系、自动云同步、大型插件平台或整套编辑器重写。当前用户场景最直接的价值是：文件安全、技术文档阅读与编辑、快速定位，以及可预测的长文档体验。
