# 架构（0.2.5）

## 1. 总览

```text
┌──────────────────────────── DSH Host ────────────────────────────┐
│ agent/pre-step                                                   │
│   ├─ resolve scope (git remote → build marker → cwd)             │
│   ├─ build/load frozen session snapshot                          │
│   ├─ inject snapshot as one user message (source.kind)           │
│   ├─ precompute per-turn recall block                            │
│   └─ buffer human messages for turn-end capture                  │
│ session/event(turn/end)                                          │
│   ├─ handoff (last meaningful assistant/user text)                │
│   └─ heuristic or LLM candidate capture (inbox only)              │
│ systemPrompt.context                                             │
│   ├─ normal-memory:core   — core/pin projection, ≤900B           │
│   └─ normal-memory:recall — trigger-gated recall, ≤600B          │
│ ctx.tools                — 9 memory_* tools                      │
│ ctx.commands             — /memory ...                           │
└───────────────────────────────┬──────────────────────────────────┘
                                │
                    ~/.dsh/memory (Markdown first)
        global/  projects/<name>/  index/  state/  audit/  backups/
```

## 2. 模块

| 文件 | 职责 |
|---|---|
| `src/index.js` | 插件入口、Config、事件接线、快照注入、核心/召回 context、turn-end |
| `src/config.js` | 默认值、范围收敛、运行时开关 |
| `src/paths.js` | home/scope 解析、项目键、目录布局、迁移辅助 |
| `src/frontmatter.js` | frontmatter 解析/序列化、v2 数据模型、过期/陈旧 |
| `src/tokenizer.js` | NFKC/全半角、CJK 词+二元、Latin/标识符、查询语法、触发词 |
| `src/indexer.js` | BM25F、精确/标签/前缀/字符二元、重排、`MEMORY.md` 渲染 |
| `src/store.js` | 加载、CRUD、记忆管理、历史、审计、搜索、统计、健康、迁移 |
| `src/snapshot.js` | 冻结快照、核心投影、召回块、快照持久化 |
| `src/capture.js` | 启发式/LLM 记忆抽取、去重、限流、直接写入 |
| `src/maintenance.js` | 只读维护、提案、报告、DASHBOARD |
| `src/importer.js` | JSON/Markdown/Claude Code 导入导出 |
| `src/tools.js` | 9 个 agent 工具 |
| `src/commands.js` | `/memory` 命令 |
| `src/api.js` | Web 记忆管理 API（owner-only、JSON、软删除二次确认） |
| `client.js` | Web 命令结果面板：记忆列表/旧候选、搜索、编辑、归档 |
| `src/usage.js` | 读取热度、最近分数、原子落盘 |

## 3. 数据模型

条目是 `entries/<id>.md`，YAML frontmatter + 正文：

```yaml
schemaVersion: 2
title: Use pkexec not sudo
type: constraint          # user|feedback|project|reference|decision|constraint|procedure|episode
status: verified          # candidate|verified|disputed|superseded|archived
summary: 需要 root 时用 pkexec
tags: [linux]
aliases: [sudo]
entities: []
importance: 0.9
confidence: 0.95
core: true
pin: false
created: ...
updated: ...
lastUsed: ...
useCount: 3
validFrom: null
validUntil: null
evidence: "用户原话"
source: { kind: user, sessionId: ..., turn: 3 }
trust: user
supersedes: []
supersededBy: null
related: []
```

派生数据：

- `index/*.json`：BM25F 索引，可重建。
- `MEMORY.md`：人读索引，核心/索引两段。
- `state/snapshots/<session>.json`：会话快照。
- `state/handoff/<scope>.json`：上一回合进度。
- `state/usage.json`：读取热度，不写回条目。
- `audit/YYYY-MM.jsonl`：追加审计。
- `DASHBOARD.md`：人类入口。
- `backups/v1-*`：迁移前备份。

## 4. 注入

### 4.1 核心投影（每轮，历史外）

`systemPrompt.context` name `normal-memory:core`，order 945。内容来自 `core`/`pin` 的 verified 条目，按 pin/core/importance/使用度排序，`coreProjectionBytes` 硬预算。空库返回空串，因此新项目零字节。它不写历史，设计上避开压缩改写；但没有对所有宿主版本做端到端压缩回归。核心投影在同一记忆状态、同一使用度下字节稳定；写入、读取或动态召回会改变系统提示尾部，因此不是完整的前缀缓存保证。

### 4.2 会话快照（每会话一次）

`agent/pre-step` 在首个 step 生成/加载快照，包在 `<normal-memory>` 里，作为一条 `user/message` 注入，`source.kind='normal-memory'`，`digest` 用于去重。快照包含 handoff、项目/全局索引、候选提示。新写入本会话不进快照，但工具可立即读；下次会话才更新。这样避免每轮改动历史、保护 KV 前缀。

如果宿主支持 `systemPrompt.context`，快照不重复核心层（`includeCore=false`），核心层由投影负责；老宿主则回退为快照内含核心。

### 4.3 动态召回（每轮，≤600B）

`agent/pre-step` 根据最后一条人类消息计算 recall block：

- `autoRecall=off`：不召回；
- `trigger`（默认）：显式记忆触发词（记住/上次/之前/我说过/remember…）或问题词项大部分不在快照索引里；
- `always`：有查询信号就召回。

只补快照没有的 `scope:id`，按 `recallBudgetBytes` 截断。结果放 `systemPrompt.context` name `normal-memory:recall`，order 946。同一查询在同一会话内字节稳定。

## 5. 检索

1. `parseQuery` 拆出 `#tag`、`tag:`、`type:`、`status:`、`is:`、`scope:`、`after:`、`before:`、引号短语。
2. 分词：CJK 词（Intl.Segmenter）+ 二元 + 单字兜底；Latin 整词、路径/版本/标识符、分段。
3. BM25F：title×3、aliases×3、tags×2.5、summary×2、body×1，K1=1.2、b=0.75。
4. 加权：精确短语、标题精确/包含、别名、标签、Latin 前缀。
5. 重排：pin +0.35、core +0.12、importance×0.28、365 天线性新近、使用度 log1p、项目作用域 +0.1。
6. 无词面命中时：字符二元 containment + term cosine 回退。
7. 过滤：过期默认排除、`type/status/is/after/before`；过滤-only 查询直接列出。
8. 输出：卡片（标题、摘要、标签、`why`），总字节 ≤ `cardBudgetBytes`。

## 6. 写入与记忆管理

状态机：

```text
memory_write / auto-capture ─────► entries/verified
verified/edit ───────────────────► history/<id>/<ts>.md + entries
import / legacy candidate ───────► inbox/candidate
inbox/candidate ──user approve──► entries/verified
inbox/candidate ──user reject───► archive/archived
entries/verified ─user delete───► archive/archived   (confirm: true)
archive/archived ─user restore──► entries/verified
```

- 写入默认直接生效；`memory_write` 只在用户明确要求时调用 `memory_review`，不把确认作为写入门槛。
- `/memory list` 的可视化管理面板允许查看、编辑、删除（归档）；删除必须二次确认，没有硬删除。
- 旧候选仍可用 `/memory inbox` 审核；`/memory approve|reject|forget|restore` 是显式人类命令。
- 确认条目每次修改前写历史；支持 `memory_read version` 与 `/memory history`。
- 写入前扫描密钥/提示注入；正文超限拒绝；id 防碰撞；原子写 + 单写者锁。

## 7. 自动捕获

- `off`：不捕获。
- `heuristic`（默认）：正则抽取显式记忆、长期约定、约束、偏好、身份、决定、项目事实、经验；只读人类消息；跳过问句、确认语、密钥、注入；Jaccard/词重叠去重；每日/每回合限流；直接写 verified。
- `llm`（可选）：turn/end 用当前会话模型做结构化抽取（JSON），最少 3 回合一次、每日限流；失败静默；直接写 verified。

自动捕获会在写入前脱敏并标记不可信内容；用户可以事后编辑或归档。

## 8. 维护与质量

`runMaintenance` 每 24 小时最多一次：

- 完全重复组、同标题不同正文、过期、陈旧、超限、无证据、模型来源但已确认、30 天未处理候选；
- 生成 `proposal-*` 候选（不自动执行）；
- 写 `state/reports/<date>.md`、`latest.md`、`DASHBOARD.md`、审计。

`memory_stats` / `/memory health` 可随时跑只读健康检查。

## 9. 迁移

`init` 检查 `state/version.json`：

- 缺失或 <2：把 `index/`、`state/usage.json`、`state/settings.json`、各 `MEMORY.md` 复制到 `backups/v1-<timestamp>/`；
- 写 `schemaVersion: 2`；
- **不重写**旧条目；读取时 `normalizeEntry` 补默认值（type 别名、importance、core、trust 等）；
- 旧 `index/*.json` 由新索引覆盖；旧快照版本不匹配则重建。

## 10. 测试与基准

- `node --test test/*.test.js`：88 个测试，覆盖分词、frontmatter、安全、索引、快照、store、捕获、导入导出、命令、工具、API、客户端注册、冒烟、迁移。
- `node scripts/eval.mjs`：30 条人工 fixture，输出 hit@1/MRR/P50，仅用于排序回归；fixture 查询与条目高度对应，不能当作真实召回率或通用检索基准。
