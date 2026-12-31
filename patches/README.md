# Milkdown matcher 候选列表补丁

只针对锁定的 `@milkdown/transformer@7.22.1`，不升级依赖。`npm ci` 的
`postinstall` 自动运行 `scripts/apply-dependency-patches.mjs`，使用系统 Git
应用同目录补丁，并核对原始／已补丁文件的 SHA-256。重复安装可重入；版本、
混合状态或未知文件内容会直接失败，不猜测如何合并。使用 `--ignore-scripts`
安装后必须显式运行该脚本，不能将未打补丁的构建作为本项目候选结果。

仓库通过 `.gitattributes` 将补丁、源码、Markdown fixture 和快照检出为 LF。
检查与应用补丁两次 Git 调用各自设置 `-c core.autocrlf=false`，避免 Git 把
npm 解包的文件写成 CRLF。无需更改全局 Git 配置。校验始终针对原始字节；
编辑器的尾空格和换行设置不作用于 Milo 用户打开的文档。

Windows 安装回归在 `true`、`false`、`input` 三种配置下分别干净检出，
各跑两次 `npm ci` 并重复运行补丁脚本。首次安装后可在对应检出根目录运行
`node scripts/test-dependency-patches.mjs true`（参数换成实际配置值），
在临时副本验证未知版本、部分应用和异常内容均被拒绝。

补丁同时维护发布入口 `lib/index.js` 和对应 `src/serializer/state.ts`，不改变
公开类型、parser、runner、marks、AST 合并或 remark 输出。包自带 source map
保持上游文件；重新构建的应用 source map 应与实际运行入口一起用于采样归因。

## 生命周期与失效

Milkdown 在 `SchemaReady` 后取得 schema 并创建 `SerializerState`。ProseMirror
的 schema 类型表条目是只读契约；Milo 在配置阶段安装 schema 扩展，没有在同步
序列化遍历期间注册、删除、重排或替换类型表条目的路径。

一次最外层公开 `next()` 入口用原表达式
`Object.values({ ...schema.nodes, ...schema.marks })` 建立候选列表，嵌套的
`next()` 共享它；最外层返回或抛错时在 `finally` 清除。`run()` 沿用原来的
`next()` 调用。下次公开遍历重新构建，因此两次调用之间的类型表替换、顺序、
新增和删除不会沿用旧列表；新 schema 仍须创建属于该 schema 的 serializer。

仅保存类型引用，不保存匹配结果或谓词函数。每个节点／mark 仍按原顺序执行
当前 `spec.toMarkdown.match`，其属性和函数替换实时可见；不按 `node.type`
复用命中。列表大小为 schema 类型数量，不随文档长度增长，遍历后即释放。

同步遍历中改写 schema 类型表违反上述只读生命周期，不在该补丁的支持范围；
上游逐次枚举对这种非标准用法可能有不同表现。引入动态注册插件前，必须重审
该约束，不能把此列表扩展为无失效的永久缓存。回归覆盖两次遍历之间的变化，
以及每节点自定义谓词、同名覆盖、数字键枚举顺序和异常后的释放。

## 维护与撤回

更新 Milkdown 或重新构建依赖时，先重新检查真实实现、schema 生命周期和完整
输出；更新 diff 与哈希，不能仅改版本断言。回归快照由未打补丁的 7.22.1
生成，候选测试不得用更新快照来消除差异。

撤回时删除 `postinstall`、本目录及应用脚本，恢复锁文件根包的
`hasInstallScript`，再执行干净 `npm ci`。单独编辑 `node_modules` 不构成撤回。
