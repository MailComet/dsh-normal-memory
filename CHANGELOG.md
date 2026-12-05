# Changelog

## 0.2.0 — 2026-12-05

一次以"可召回、可审计、可治理"为目标的升级。0.1.0 的数据目录可以直接读取，不重写旧条目。

### 新增

- **核心投影**：通过 `systemPrompt.context` 每轮注入 ≤900B 的 core/pin 条目，不写历史，压缩后仍在；空库零字节。
- **动态召回**：`autoRecall=trigger` 时按最后一条用户消息补 ≤600B 相关记忆，只补快照没有的条目，同一查询字节稳定。
- **混合检索**：字段加权 BM25F + 精确短语/标题/别名 + 标签 + Latin 前缀 + 字符二元模糊回退；重排加入 pin/core/importance/新近/使用度；结果带 `why`。
- **查询语法**：`#tag`、`tag:`、`type:`、`status:`、`scope:`、`is:`、`after:`/`before:`、引号短语。
- **9 个工具**：`memory_search`、`memory_read`、`memory_write`、`memory_edit`、`memory_review`、`memory_pin`、`memory_stats`、`memory_io`、`memory_context`。
- **`/memory` 命令**：show/stats/health/search/inbox/approve/reject/forget/restore/read/history/pin/export/rebuild/capture/recall/scope。
- **自动捕获**：启发式（默认）从人类消息抽取显式记忆、长期约定、约束、偏好、身份、决定、项目事实、经验；LLM 捕获（`autoCapture=llm`）用当前会话模型结构化抽取。两者都只写候选、去重、限流、脱敏。
- **审核与历史**：批量 approve/reject/archive/restore；确认条目每次修改前写 `history/<id>/<ts>.md`，可列出/恢复。
- **健康与仪表盘**：重复、同标题、过期、陈旧、超限、断链、密钥、缺少证据、模型来源已确认；只读提案、维护报告、`DASHBOARD.md`。
- **导入导出**：JSON / Markdown / Claude Code `MEMORY.md`；导入只写候选箱，dry-run 预检。
- **数据模型 v2**：`type` 扩展、`status` 扩展、`importance`、`confidence`、`core`、`aliases`、`entities`、`validFrom/validUntil`、`source`、`evidence`、`trust`、`supersedes`/`related`、`lastUsed`/`useCount`。
- **迁移**：`state/version.json` + `backups/v1-*`；旧条目读取时补默认值，不重写。
- **资源**：`locale/zh.json`、`locale/en.json`、`icon.svg`、`docs/DETAIL.md`。
- **评测**：`test/eval.test.js` + `scripts/eval.mjs`，30 条人工 fixture，hit@1/MRR/P50。

### 改变

- 快照默认不再重复核心层（宿主支持 `systemPrompt.context` 时），避免核心内容双写。
- `memory_write` 的 `commit` 只认宿主 `allowed-once`；其他结果一律回退到候选箱，失败关闭。
- 正文默认上限从 4096B 提到 8192B；id 仍为 ASCII slug/hash。
- `MEMORY.md` 改为"核心/索引"两段，预算 64KB。

### 兼容

- 旧 0.1.0 数据目录可直接读；旧 frontmatter 的 `fact/preference` 等类型会映射到 v2 类型。
- 旧 `store.buildSnapshot(scope, query)` 与 `store.archive(id, scope, cwd, reason)` 保留为 wrapper。
- 旧 4 个工具名保留；新增 5 个工具。
- 不 push、不上传服务器：本版本只做本地 commit，发布动作等用户审核。

### 测试

- 80 个测试全绿（`node --test`）。
- 检索评测：curated 30 queries hit@1=1.00、MRR=1.00、P50≈0.1ms；308 条合成库 hit@1=1.00、P50≈0.5ms（本机 Node 24，受控 fixture，不是通用基准）。

## 0.1.0 — 2026-11-20

- 初始版本：Markdown 事实源、global/project 两级作用域、BM25、会话快照、候选箱、审批写入、只读维护。
