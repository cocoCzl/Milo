# Windows 保存验证（0.4.1 未发布开发版本）

## 实际调用链

普通保存／Control-S：`saveDocument → saveToPath → performSaveToPath`。自动保存使用同一个 `saveToPath`，另带预期编辑 revision，过时调度不写；每个文档的前端写入连同预读按序执行。另存为先取用户选择的路径，再进入同一保存流程。退出保护也复用保存与稳定快照检查。

`performSaveToPath` 先刷新当前稳定编辑内容，在已有文档上预读磁盘，比较文本、BOM 和换行标记；出现变化先进入冲突流程。它区分编辑器逻辑文本与实际磁盘 CRLF 文本，防止自己的保存被误认成外部修改。写入后若有新编辑，标签仍保持未保存状态。

- **Windows／Linux 普通写入**：`writeMarkdownFile → write_markdown_document → disk_job::Lane::Documents → write_markdown_document_impl → encode_markdown → write_atomically`。同目录唯一 `create_new` 临时文件，写入、`sync_all`、关闭句柄、复制原权限、`fs::rename`；失败尝试删除自己创建的临时文件，成功后返回规范路径。Milo 的同一 Documents lane 串行不等于锁住其他进程。
- **macOS 产品写入**：`writeMarkdownFileSafely → write_markdown_document_safe_v2`，传预期磁盘文本／BOM／换行。已有目标执行 Safe Save V2 的原位保存、校验与恢复机制，不回退为重命名替换。只有明确的新建路径使用普通临时文件写入。此轮不重写该机制。
- **HTML**：`write_document_export → Documents lane → document_export::write_html` 是独立临时文件／重命名实现，打印缓存也调用它；不与 Markdown 合并实现。仅补实际 writer 的覆盖和失败回归。
- **其他共享者**：恢复副本调用 `write_atomically`，已有回归需保留。设置文件有独立写入函数，本轮不扩大为设置机制重构。

本阶段初始普通 Markdown payload 没有预期磁盘版本，Windows 前端预读与 Rust 真正写入之间有竞态窗口，不能把前端检查叫作原子 compare-and-swap。初始验证先调用产品实现记录该窗口的实际结果，再依据证据决定修改。

## 原生测试与证据边界

`file_system::save_contract_tests` 调用产品 Documents lane、路径校验、普通 Markdown worker、编码和底层替换；没有复制另一套写入实现。核对新建／多次长短覆盖、返回与重开路径、中文／空格／#／%、BOM 与 LF／CRLF 的精确字节。Windows 专项使用真实只读属性及不授予 FILE_SHARE_DELETE 的实际打开句柄，检查错误、原文完整性和临时文件。外部变化案例以真实产品预读后写入另一个磁盘版本，再调用实际 worker；不是 GUI 交互证明。

初始只读案例记录临时文件实际清单，不能因函数返回错误就算清理通过。初始竞态案例是明确标注的行为刻画：若外部版本被覆盖，记录为缺口，而不是“冲突保护通过”。后续修复必须有严格回归，不通过删除目标、自动重试或放宽结果处理失败。

HTML 测试直接调用独立产品 `write_html`，覆盖连续替换、特殊路径、只读／占用失败；不因此修改 HTML 结构、打印 UI 或关联实现。

Windows runner 设置 `MILO_SAVE_TEST_ARTIFACTS`，保留合成文件及逐项 `verification.json`，上传 `windows-save-native` artifact。本机 macOS 同类 Rust 文件操作与前端模拟测试分开报告；前端模拟不能代替 Windows 原生 I/O。实际结论以对应 SHA 的 CI、原始字节与 JSON 为准。

普通文件操作不能证明断电安全、目录持久化或全外部进程串行。真实 UNC／权限策略、提权、断电故障及完整 Windows GUI 验收不在自动化结论之内，不要求维护者重复原有人工清单。版本和公开下载策略维持不变，不生成标签、Release 或公开安装包，也不恢复 IME／内存／大纲调查。

证据入口：`~/Documents/Milo-verification/2026-12-10/windows-save/ARCHIVE_README.md`。初始观察与后续变更分开保留，最终 SHA 及双平台 CI 在该入口记录。

## Windows 初始实测与证据驱动修改

产品写入行为未改动的 `7797ad8` 在 [CI 48463120280](https://github.com/cocoCzl/Milo/actions/runs/48463120280) 的 Windows runner 上记录：20 次 Markdown 新建／长短连续覆盖逐字节通过；只读目标和未授予 FILE_SHARE_DELETE 的实际占用均返回 `Access is denied. (os error 5)`，原文件完整且临时文件为零；HTML 独立写入连续覆盖与失败清理通过。**没有复现 fs::rename 不能覆盖普通已有文件，也没有复现临时文件泄漏**，因此不增加替换 API、不修改复制权限和清理算法。

同一次原生实测确认：真实预读 `before\r\n` 后，外部写入 `external edit after frontend preflight\r\n`，旧普通 worker 仍成功写成 `local edit\r\n`。`preflight-gap/verification.json` 将 `externalEditOverwritten` 记录为 true；这是缺口证据，不能被 CI 整体通过掩盖。原 ZIP 的 SHA-256 为 `ce6032a8accab9213ce5e553464a0ba9b815a78db7a0d7cad51c8c1f163be71d`。

针对该缺口，Windows 载入文档的普通／自动保存现在传递预期原始磁盘文本和 BOM 标记；Rust 在临时写入／同步／权限复制完成后、重命名前比较实际字节，不对基线做换行规范化。冲突或预期文件被移除时返回明确冲突标识，保留外部状态和本地未保存内容；用户明确选择覆盖时重新读取当前磁盘基线。macOS Safe Save V2 路径和 Linux 普通 IPC 均保持原策略。

回归包括 UI 预读到写入间隔、临时文件同步后的真实跨线程外部修改（仅测试构建有确定性间隙钩子）、BOM-only／换行-only／删除冲突、混合换行基线不误报，以及实际 Windows 失败信息仍显示保留内容、重试／另存为和退出保护。前端模拟和 Rust 原生测试不混记为完整 GUI 验收。

**剩余竞态明确保留**：原生最后一次字节比较与 `fs::rename` 仍是两个系统调用，不是文件系统 CAS；不能阻止不合作的外部进程在这两者之间再次修改。新的／不同另存为目标没有已载入的会话基线，沿用既有显式目标覆盖语义，也未新增“目标必须不存在”的原子声明。这次只堵住已复现的前端／IPC／排队及临时写入间隔，不宣称全面解决外部竞争或断电安全。
