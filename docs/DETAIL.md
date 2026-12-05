# Normal Memory

本地优先、文件原生的 DSH 长期记忆。Markdown 是事实源，检索是可重建的派生索引，没有向量库、没有后台常驻智能体；默认不依赖外部服务。

## 0.2.x 能做什么

- 会话开始时注入一份冻结的记忆索引；每轮再注入一份 900B 以内的"核心记忆"投影（约束、决定、用户画像），它不写进历史，设计上避开压缩改写（未对所有宿主版本做端到端压缩回归）。
- 问到旧事时自动补一小块相关记忆（≤600B），也可以随时用 `memory_search` / `memory_read` 主动检索。
- 插件自行记忆：写入直接生效，不再逐条等待审批。支持编辑、归档/恢复、历史版本、钉住。
- 在 Web 界面输入 `/memory list` 打开记忆管理：搜索、查看、编辑、删除（归档）已经产生的记忆；删除需二次确认，没有硬删除。
- 旧候选箱仍保留：`/memory inbox` 可审核旧版本留下的候选。
- 可选自动捕获：启发式（默认，零模型调用）或 LLM（显式开启）。两者都直接写入记忆。
- `/memory` 命令提供 list/show/stats/health/search/inbox/read/history/pin/export/rebuild/capture/recall 等。
- 导入导出 JSON、Markdown、Claude Code `MEMORY.md`；导入只进候选箱。
- 健康检查覆盖重复、同标题、过期、陈旧、断链、密钥、缺少证据、模型来源已确认；维护报告与 `DASHBOARD.md` 只读生成。

## 怎么用

在对话里直接说"记住……"或"以后都……"，模型会直接调用 `memory_write` 写入；不需要审批。之后用 `/memory list` 查看、编辑或删除已经产生的记忆；删除是归档，可用 `/memory restore` 恢复。

检索例子：

```text
memory_search("端口 8080")
memory_search("#linux 权限", scope="all", explain=true)
memory_search("*", scope="inbox")
```

## 配置

在 profile 的 `cordis.patch.yml` 覆盖 `normal-memory` 行即可。常用项：`injectBudgetBytes`、`coreProjectionBytes`、`autoCapture`（off/heuristic/llm）、`autoRecall`（off/trigger/always）、`recallBudgetBytes`、`maxBodyBytes`、`staleAfterDays`。

## 数据与隐私

默认目录 `~/.dsh/memory`。记忆是带 YAML frontmatter 的 Markdown；`index/`、`MEMORY.md`、`DASHBOARD.md` 都可以重建。所有内容只在本机；默认不联网。LLM 捕获显式开启时会用当前会话模型（模型服务调用）。

## 限制

- 记忆管理在 `/memory list` 的命令结果里可视化；没有独立的设置页。
- 不做上下文压缩/归档，交给 DSH 自身。
- 不做跨机器同步；用导出/导入迁移。
- LLM 捕获需要当前会话已有模型路由；没有路由时静默跳过。
- 核心投影依赖宿主 `systemPrompt.context`；老宿主会退回"快照内含核心"。
