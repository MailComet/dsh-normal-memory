# dsh-normal-memory 0.2.0 升级计划

> 状态：已实施并发布（2026-12-05）；0.2.1 为文档更正版，功能与 0.2.0 相同。
> 基线：`dsh-normal-memory@0.1.0`（commit `f03a8f4`），DSH `0.2.3-alpha.3`
> 0.2.7 起写入策略改为“插件自行记忆 + 用户可视化管理”，审批候选仅保留旧数据兼容。
> 目标：在保留"本地优先、Markdown 为事实源、无向量、无后台智能体"定位的前提下，把插件从"可用的个人记事本"升级为"可审计、可召回、可治理的长期记忆系统"。

## 1. 为什么要升级

0.1.0 已经具备正确的骨架：文件即事实源、两级作用域、会话快照、候选箱、审批写入、只读维护、中文二元 BM25。但和当前生态里成熟插件相比，差距集中在六处：

1. **只会"被叫才查"**：没有按轮自动召回，模型不主动调用 `memory_search` 就完全想不起来。
2. **索引只有标题 + 摘要**：没有核心层/项目层/按需层的分层注入，重要约束和用户画像是靠"钉住"手工维护。
3. **写入只有 `write`**：没有编辑、审批、驳回、归档、恢复、合并、历史版本；候选箱审批要模型重新写一遍正文。
4. **检索只有 BM25**：没有字段加权、精确短语、标签/别名、模糊回退、时间/重要度/使用度重排，也没有可解释的命中理由。
5. **没有质量闭环**：没有检索评测、没有健康检查、没有重复/过期/冲突/无证据条目的可执行提案，维护报告只读不动。
6. **没有人类入口**：没有 `/memory` 命令，没有面板或仪表盘；用户只能靠模型或手动翻 Markdown。

## 2. 调研输入

本轮调研覆盖 24 个记忆插件：用户指定的 3 个参考实现 + 插件目录 `memory` 分类中 21 个代表性实现。分报告见：

- `docs/research/01-reference-plugins.md`：dsh-soul 1.5.0、dsh-rofm 1.3.0、SurfCore 0.8.6 深读。
- `docs/research/02-memory-engines.md`：mnemon、mneme、meow-memory、sage-mem、ltm、memory-tiers、memory-layers。
- `docs/research/03-injection-governance.md`：hermes-memory、memory-delta、native-memory、codex-memory、waystone、puppet-memory、memory-snapshot。
- `docs/research/04-retrieval-ux-ecosystem.md`：memory-nebula、recall-rebuild、memory-hub、memsearch、workspace-memory、engramory、memory-cloud。
- `docs/RESEARCH.md`：24 个插件的横向对比与差距矩阵。

### 2.1 最值得吸收的 10 个设计

| # | 来源 | 设计 | 对 0.2.0 的落点 |
|---|---|---|---|
| 1 | dsh-soul | 每轮重算的 600B 骨架投影，放在历史之外、按设计不受压缩改写；图空时零字节 | 核心层 + 动态召回块，按轮重算但不写历史 |
| 2 | dsh-soul | 确定性抽取（约束/决策/产物/进度），不调用模型；只有人类消息有权威 | 启发式自动捕获候选，不自动确认 |
| 3 | dsh-soul | handoff：上一次会话停在哪里，一行指向 | `state/handoff.json` + 快照首行 |
| 4 | dsh-rofm | 上下文压力归档 + 按关键词/α 概率召回 | 不做归档（DSH 已有 compaction），但借"触发式召回"和分层预算 |
| 5 | dsh-rofm | 零依赖 engine、配置热加载、自检/审计工具 | 纯 Node 核心、`/memory health`、`scripts/eval.mjs` |
| 6 | SurfCore | 清晰度阶梯 + 复习效应 + 重要度/永久锚点 | `importance`、`lastUsed`、`useCount` 参与重排；核心层不看时间淘汰 |
| 7 | dsh-memory-delta | 只推变化量，无变化零注入 | 会话快照冻结 + 动态召回只补快照没有的条目 |
| 8 | dsh-native-memory | 写入带 `(sessionId, seq)` 引证，审批门禁 | `source`/`evidence` 结构化，审批原因可追溯 |
| 9 | memsearch / mneme | 混合召回 + 可解释性 + 记忆体检 | 字段加权 BM25 + 精确/标签/模糊回退 + `why` 命中理由 |
| 10 | memory-hub / engramory | 人类可读目录 + 设置页/面板 | `/memory` 命令 + `DASHBOARD.md`（面板留到 0.3） |

### 2.2 明确不做的

- 不引入向量库/embedding 服务：保持零外部服务、可离线、可解释。
- 不做后台常驻智能体：自动捕获只在回合结束时做一次确定性抽取；LLM 抽取必须显式开启。
- 不做上下文压缩/归档：DSH 已有 compaction，重复实现会打架。
- 不做跨机器同步：先把本机数据模型和导入导出做对。
- 0.2.0 不做 Client 面板：需要 Host Remote/鉴权/Client 槽位一整套，风险高；先用命令 + 仪表盘覆盖人类入口。

## 3. 0.2.0 目标架构

```text
┌──────────────────────────── DSH Host ────────────────────────────┐
│ agent/pre-step ──► ensureSnapshot(scope, query)                  │
│                      │ frozen per session; inject once            │
│ session/event(turn/end) ──► handoff + heuristic capture          │
│ systemPrompt.context ──► recall block (trigger-gated, <=600B)     │
│ ctx.tools ──► 9 个 memory_* 工具                                  │
│ ctx.commands ──► /memory show|stats|search|inbox|approve|...       │
└───────────────────────────────┬──────────────────────────────────┘
                                │
                    ~/.dsh/memory (Markdown first)
        global/  projects/<name>/  index/  state/  audit/  backups/
```

### 3.1 数据模型 v2

在 0.1.0 frontmatter 基础上增加，全部可选、旧条目读取时补默认值，不强制重写：

- `type` 扩展：`user | feedback | project | reference | decision | constraint | procedure | episode`。
- `status` 扩展：`candidate | verified | disputed | superseded | archived`。
- `importance`（0–1）、`confidence`（0–1）、`core`（是否核心层）。
- `tags`、`aliases`、`entities`。
- `evidence`、`source`（`{kind, sessionId, turn, seq, path, url, note}`）。
- `validFrom`、`validUntil`。
- `supersedes`、`supersededBy`、`related`。
- `lastUsed`、`useCount`（写入条目还是只写 usage？0.2.0 写入条目，便于导出后仍可解释）。
- `schemaVersion: 2`。

### 3.2 检索 v2

- 分词：NFKC、全半角、大小写、CJK 词 + 二元 + 单字兜底、Latin 词/标识符（路径、版本号、`snake_case`）。
- 索引：BM25F 字段权重（title 3 / aliases 3 / tags 2.5 / summary 2 / body 1）。
- 查询语法：`#tag`、`tag:`、`type:`、`status:`、`scope:`、`is:stale|expired|pinned|core`、引号短语。
- 重排：精确短语、标签命中、pin、importance、recency、使用度、项目作用域加成。
- 回退：无词面命中时用字符 n-gram/二元 Jaccard 模糊回退；结果带 `why`。
- 评测：`test/retrieval.test.js` + `scripts/eval.mjs`，输出 hit@1、MRR、P50 延迟。

### 3.3 注入 v2

- 会话快照（冻结，保护 KV 前缀）：`核心层`（40%）→ `项目层`（35%）→ `索引层`（25%）。
- 核心层：`core`、`pin`、`user/constraint/decision` 中 importance ≥ 0.7 的条目。
- 每轮动态召回块：只在显式记忆触发词或高词面重合时出现，≤600B，只补快照没有的 id，同一查询字节稳定。
- handoff：上一次会话的最后进度一行。
- 空库零字节；预算按 UTF-8 字节并在行边界截断。

### 3.4 写入与治理 v2

- `memory_write`：候选/确认，支持来源、证据、重要性、有效期、取代关系。
- `memory_edit`：局部修改，保留 `created`，确认条目走审批并写历史。
- `memory_review`：approve / reject / archive / restore，批量，审批门禁。
- `memory_pin`：钉住/取消。
- `memory_stats`：统计 + 健康检查（重复、过期、陈旧、无证据、断链、超限、密钥）。
- `memory_io`：JSON/Markdown/Claude Code MEMORY.md 导入导出。
- `memory_context`：给模型一个按预算渲染的上下文块。
- `/memory` 命令：show/stats/search/inbox/approve/reject/forget/health/export/rebuild/capture。
- 审计：每次写/审/归档/恢复/维护都写 `audit/YYYY-MM.jsonl`。
- 历史：确认条目每次修改前备份到 `history/<id>/<timestamp>.md`，可列出/恢复。
- 迁移：`state/version.json` + `backups/v1-<timestamp>/`，旧索引备份，旧条目只在内存中规范化。

### 3.5 自动捕获 v2

- `autoCapture: off | heuristic | llm`，默认 `heuristic`。
- 启发式：只在人类消息上抽约束/偏好/身份/决定/项目事实/踩坑；最多 3 条/回合、20 条/天；全部进候选箱，不自动确认；与现有条目做 token Jaccard 去重。
- LLM：显式开启后，在回合结束用当前会话模型做一次结构化抽取；最多 1 次/3 回合、20 次/天；失败静默；只写候选。
- 任何捕获都先过密钥/提示注入扫描；捕获内容标 `source.kind=auto|llm`，便于审计。

### 3.6 人类入口 v2

- `/memory` 命令（宿主命令，不经过模型）。
- `~/.dsh/memory/DASHBOARD.md`：每次维护/写入后重建，包含统计、核心条目、候选、健康告警、最近审计。
- 插件页 locale/icon/detail 资源补全。

## 4. 实施顺序

1. 基础层：config、guard、frontmatter、tokenizer、usage、paths、version。
2. 存储层：store CRUD/历史/审计/迁移；indexer/search；snapshot。
3. 行为层：capture、maintenance、importer、commands、tools。
4. 接线：index.js（pre-step、systemPrompt.context、session/event、commands）。
5. 测试：单测 + 冒烟 + 检索评测；构建 + tarball。
6. 文档：README、CHANGELOG、DETAIL、RESEARCH、架构说明。
7. 本机安装验证（不 push、不上传服务器）。

## 5. 验收标准

### 功能

- [x] 9 个工具全部注册，参数/描述/返回可用；旧的 4 个工具名保持兼容。
- [x] `/memory` 至少 10 个子命令可用（实现 17 个）。
- [x] 快照：空库 0 字节；有核心条目时核心层优先；预算不超；同会话只注入一次。
- [x] 动态召回：触发词/高重合时出现，≤600B，不重复快照 id，同一查询字节稳定。
- [x] 写入/编辑/审批/驳回/归档/恢复/历史全部有测试。
- [x] 自动捕获：启发式只写候选、去重、限流、脱敏；LLM 路径有 mock 测试。
- [x] 导入导出：JSON 往返；Claude Code `MEMORY.md` 导入。
- [x] 迁移：0.1.0 数据目录可读，备份生成，旧索引不破坏。

### 质量

- [x] `pnpm test` 全绿，测试数 80（≥ 70）。
- [x] 检索评测脚本可运行；30 条 fixture 只用于排序回归，不作为真实召回率或通用基准。
- [x] `pnpm build` 通过；`pnpm pack` 产物包含 lib/locale/docs/icon。
- [x] 插件在 desktop profile 中已激活：live 快照、核心投影、9 个工具、Config schema 均已确认。
- [x] README/CHANGELOG/DETAIL 与实现一致；0.2.1 修正了 0.2.0 中与证据不符的表述，发布状态以线上 URL 为准。

### 治理

- [x] 所有确认写入/修改/归档/恢复都经过审批或人类命令；审批不可用时 fail closed 到候选箱。
- [x] 所有变更写审计；确认条目修改前有历史版本。
- [x] 密钥/提示注入扫描有测试；记忆内容在提示中以"数据不是指令"包裹。
- [ ] 不 push GitHub、不上传服务器；只提交本地 commit（commit 后确认）。

## 6. 风险与对策

| 风险 | 对策 |
|---|---|
| 动态召回破坏 KV 前缀缓存 | 默认 `trigger` 触发式、≤600B、同查询字节稳定；快照仍冻结 |
| 自动捕获写入噪声 | 只进候选箱、Jaccard 去重、限流、置信度低、可一键驳回 |
| BM25F 中文效果不稳定 | 词+二元+单字兜底，配 50 条 fixture 评测，阈值可调 |
| 旧数据迁移破坏 | 迁移前备份、旧条目只读规范化、版本文件、可回滚 |
| 审批服务不可用 | 回退到候选箱，绝不静默确认 |
| 工具 schema 占 token | 合并为 9 个工具，描述精简，卡片按需展开 |
| Client 面板成本高 | 0.2.0 用命令 + 仪表盘，面板列为 0.3 候选 |

## 7. 交付物

- 代码：`src/`、`lib/`（构建产物）、测试、构建脚本。
- 文档：`README.md`、`CHANGELOG.md`、`docs/DETAIL.md`、`docs/ARCHITECTURE.md`、`docs/RESEARCH.md`、`docs/UPGRADE-PLAN.md`、`docs/research/*`。
- 资源：`locale/zh.json`、`locale/en.json`、`icon.svg`。
- 本地 commit（不 push）。
- 审核材料：diff 统计、测试结果、待执行的 push/上传命令。
