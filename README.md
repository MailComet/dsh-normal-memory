# dsh-normal-memory

面向 DeepSeek Harness（DSH）的本地优先、文件原生长期记忆插件。

记忆以 Markdown 保存在本机，索引是可重建的派生数据；没有向量库，没有后台常驻智能体，默认不依赖外部服务。

## 支持版本

- DSH：`^0.3.0-rc.1`（在 `0.3.0-rc.1` 上验证）
- Node.js：`24+`

`engines.dsh` 按官方 `dsh-version` 规则写成以运行版本为下界的范围，预发布后缀原样保留：`0.2.3` 时写
`^0.2.3-alpha.4`，`0.3.0-rc.1` 时写 `^0.3.0-rc.1`。DSH 的 0.x 里次版本号是破坏性边界，所以每次 DSH
跨次版本升级都要随插件版本一起改这一行；`packages` 里的 peer 声明同步跟随。

## 功能

- **核心记忆**：约束、决定、用户画像等核心条目每轮放在系统提示中，不写进对话历史，空库时零字节。
- **会话快照**：会话开始时注入一份冻结的索引，包含上次进度、全局/项目索引和候选提示。
- **按需召回**：问到旧事时补一小块相关记忆；也可以随时用 `memory_search` / `memory_read` 主动检索。
- **混合检索**：字段加权 BM25F，加精确短语、标题、别名、标签、英文前缀和字符二元模糊回退；结果可带 `why`。
- **自动记忆**：插件在对话中自行判断并直接写入长期记忆，不再逐条等待确认。
- **记忆管理**：在 Web 界面输入 `/memory list` 打开可勾选面板，搜索、查看、编辑、删除（归档）已经产生的记忆；删除需要二次确认，不提供硬删除。
- **旧候选箱**：旧版本留下的候选仍可通过 `/memory inbox` 审核；导入的外部内容也先进入候选箱。
- **自动捕获**：启发式（默认，零模型调用）或 LLM（显式开启）。两者都直接写入记忆。
- **导入导出**：JSON、Markdown、Claude Code `MEMORY.md`；导入只进候选箱。
- **维护与健康检查**：重复、同标题、过期、陈旧、断链、密钥、缺少证据；维护只生成报告和提案，不改数据。

## 安装

稳定地址（始终指向最新版）：

```text
https://sxyz.dev/dl/dsh/dsh-normal-memory.tgz
```

固定 `0.2.9`：

```text
https://sxyz.dev/dl/dsh/dsh-normal-memory-0.2.9.tgz
```

校验和：

```text
https://sxyz.dev/dl/dsh/SHA256SUMS
```

在 DSH 插件页的安装入口粘贴稳定地址即可。

本地构建：

```bash
pnpm install
pnpm build
pnpm pack
```

## 工具

| 工具 | 作用 |
|---|---|
| `memory_search` | 混合检索；支持 `#tag`、`tag:`、`type:`、`status:`、`is:`、`scope:`、引号短语；`scope=inbox` 列候选，`scope=all` 搜全部项目 |
| `memory_read` | 读正文、来源、证据、关系；可按 `version` 读历史版本 |
| `memory_write` | 直接写入长期记忆；不需要审批 |
| `memory_edit` | 直接修改条目；已确认条目修改前写历史版本 |
| `memory_review` | 仅用于旧候选或用户明确要求；批量 approve / reject / archive / restore，必须宿主审批 |
| `memory_pin` | 钉住/取消 |
| `memory_stats` | 统计与只读健康检查 |
| `memory_io` | 导出 JSON/Markdown；导入 JSON/Markdown/Claude Code MEMORY.md |
| `memory_context` | 按查询返回预算内的上下文块，只读 |

## 命令

```text
/memory show [--global]          查看当前会话快照
/memory stats                    统计
/memory health                   健康检查
/memory search <关键词> [--all]   检索
/memory list                     打开记忆管理（搜索/查看/编辑/删除）
/memory inbox                    打开候选箱（Web 界面可勾选）
/memory approve <id...>          批准候选
/memory reject <id...>           驳回候选
/memory forget <id...>           归档条目
/memory restore <id...>          从归档恢复
/memory read <id>                读正文
/memory history <id>             历史版本
/memory pin|unpin <id>           钉住/取消
/memory export [路径]            导出 JSON
/memory rebuild                  重建索引和 DASHBOARD.md
/memory capture off|heuristic|llm 切换自动捕获
/memory recall off|trigger|always 切换动态召回
/memory scope                    查看当前作用域
```

## 工作方式

```text
agent/pre-step
  ├─ 解析项目作用域
  ├─ 生成/加载冻结快照，注入一次
  ├─ 预计算本轮相关记忆
  └─ 缓冲人类消息，turn/end 使用
session/event(turn/end)
  ├─ 记录 handoff
  └─ 启发式/LLM 直接写入记忆
systemPrompt.context
  ├─ normal-memory:core   核心记忆
  └─ normal-memory:recall 相关记忆
```

核心记忆走 `systemPrompt.context`，每轮从 Markdown 重算，不写入对话历史；会话快照仍作为一条带来源标记的 user 消息注入，用于承载目录和上次进度。核心记忆在同一状态、同一使用度下字节稳定；写入、读取或动态召回会改变系统提示尾部，因此不把它说成完整的前缀缓存保证。

## 数据布局

```text
~/.dsh/memory/
├── global/{MEMORY.md,entries,inbox,archive,history}
├── projects/<name>/{scope.json,MEMORY.md,entries,inbox,archive,history}
├── index/{manifest.json,scopes.json,global.json,projects/*.json}
├── state/{version.json,usage.json,settings.json,handoff/,snapshots/,reports/}
├── audit/<YYYY-MM>.jsonl
├── backups/v1-<timestamp>/      # 仅迁移时创建
├── exports/
├── DASHBOARD.md
└── .lock
```

条目是带 YAML frontmatter 的 Markdown：

```markdown
---
schemaVersion: 2
title: Use pkexec not sudo
type: constraint
status: verified
summary: 需要 root 时用 pkexec
tags:
  - linux
importance: 0.9
confidence: 0.95
core: true
pin: false
created: 2026-12-05T02:00:00.000Z
updated: 2026-12-05T02:00:00.000Z
source:
  kind: user
  sessionId: session-...
  turn: 3
evidence: 用户原话
trust: user
---

需要 root 时用 pkexec，不要用 sudo。
```

## 配置

在 profile 的 `cordis.patch.yml` 覆盖 `normal-memory` 行：

```yaml
- id: normal-memory
  name: dsh-normal-memory
  config:
    home: ''                  # 默认 ~/.dsh/memory
    injectBudgetBytes: 8000
    coreProjectionBytes: 900
    projectShare: 0.6
    cardBudgetBytes: 1200
    maxCards: 3
    staleAfterDays: 90
    enableMaintenance: true
    autoCapture: heuristic    # off | heuristic | llm
    autoRecall: trigger       # off | trigger | always
    recallBudgetBytes: 600
    maxBodyBytes: 8192
    maxTitleChars: 80
    handoff: true
    enableCommands: true
    autoCaptureMaxPerDay: 20
    autoCaptureMaxPerTurn: 3
    llmCaptureProvider: ''    # 空 = 使用当前会话模型
    llmCaptureModel: ''
    llmCaptureMaxPerDay: 20
    llmCaptureMinTurnGap: 3
    language: zh
```

`/memory capture` 和 `/memory recall` 写的是 `state/settings.json` 的运行时覆盖，不改 profile。

## 安全

- 写入前扫描常见密钥、令牌、私钥、Bearer、Luhn 校验的银行卡号、手机号和身份证，并脱敏。
- 提示注入命中时标记 `trust=external` 和 `untrusted`，并从核心投影排除。
- 会话快照包在 `<normal-memory>` 中并声明记忆是数据；核心投影由 guide 声明同样的规则。
- 记忆管理面板的删除是软删除，必须二次确认；没有硬删除接口，归档后可用 `/memory restore` 恢复。
- 单写者锁、原子写、修改前历史和审计日志。
- 默认不联网；只有 `autoCapture=llm` 时才会用当前会话模型做抽取，这属于模型服务调用。

## 限制

- 在 DSH `0.3.0-rc.1` 上验证；`engines.dsh` 为 `^0.3.0-rc.1`，覆盖 `0.3.x`。
- 记忆管理在 `/memory list` 的命令结果里可视化；没有独立的设置页。
- 不做上下文压缩/归档，交给 DSH 自身。
- 不做跨机器同步，用导出/导入迁移。
- 启发式捕获可能写入不需要的记忆；用 `/memory list` 删除（归档）即可。
- 检索评测是排序回归 fixture，不代表真实召回率。

## 开发

```bash
pnpm install
pnpm test     # 88 个测试
pnpm eval     # 排序回归 fixture
pnpm build    # src → lib（纯拷贝 + 语法检查）
pnpm pack     # 出 tarball
```

运行时依赖由 DSH 桌面端提供；本包 peer 声明与 DSH `0.2.3-alpha.4` 对应的版本一致。唯一自带依赖是 js-yaml，无原生模块。

## 文档

- [架构](docs/ARCHITECTURE.md)
- [调研总表](docs/RESEARCH.md)
- [插件页详情](docs/DETAIL.md)
- [变更日志](CHANGELOG.md)
- 分报告：[参考插件深读](docs/research/01-reference-plugins.md) · [存储/检索](docs/research/02-memory-engines.md) · [注入/治理](docs/research/03-injection-governance.md) · [检索/可视化](docs/research/04-retrieval-ux-ecosystem.md)

## License

MIT

界面中的加/减图标来自 [Remix Icon](https://remixicon.com/)（Apache-2.0）的 `add-line` 与 `subtract-line`。
