# DSH 记忆插件存储/检索/注入机制调研（02）

## 调研范围与方法

本报告调研 7 个 DSH 记忆插件的存储、召回、注入与可解释性设计。方法：在 `/tmp/research/engines/pkg/` 对每个包 `npm pack` 解包，读 README、`package.json`、`cordis.patch.yml` 与主要源码；7 个包均成功，无需 git clone。版本取 2026-12-05 的 npm `latest`：`dsh-mnemon@0.5.60`、`@modusensus/dsh-mneme@0.18.0`、`meow-memory@0.33.6`（任务给 0.33.4）、`sage-mem@2.33.4`（任务给 2.28.0）、`@tr1v3r/dsh-ltm@0.3.6`、`dsh-memory-tiers@1.3.1`、`dsh-memory-layers@1.2.1`。`dsh-mnemon` 主包只是编排框架，运行时/文档/记忆空间/默认策略分属独立子包；按主包锁定的版本，我额外下载了 `dsh-mnemon-source-runtime@0.5.28`、`source-documents@0.6.8`、`source-memory-spaces@0.5.37`、`provider-mnemon-native@0.5.12`、`strategy-default-three-tier@0.5.17`。无法从源码确认的，下文标“未确认”。

## 总览

| 序号 | 插件 | 调研版本 | 仓库 | 存储介质 | 召回方式 | 注入方式 | 工具体量 | UI |
|---|---|---|---|---|---|---|---|---|
| 1 | dsh-mnemon | 0.5.60 | omdsh-dev/dsh-mnemon | JSON/Markdown 文件 + Provider（默认本地 Mnemon CLI；另 8 家） | Runtime 常驻；Documents 词法搜索；Memory Spaces Provider 召回 + 分数分层准入 | 系统提示 View：Runtime 每轮常驻，Documents/Spaces 按需工具读取，固定配额 | 16 个记忆工具 | 完整 Memory System、回合记忆条、保存按钮、图谱、设置页 |
| 2 | @modusensus/dsh-mneme | 0.18.0 | slow-stack/mneme | SQLite + Markdown 镜像 | FTS5/LIKE 关键词 + BM25 + 向量 + 实体图四路融合，自适应阈值，可选重排 | `systemPrompt.context` 记忆块 + 画像/规则块 + 热记忆 | 12 个（organize 开启后 13） | Web 记忆面板（浏览/图谱/设置）、DSH-Go 面板 |
| 3 | meow-memory | 0.33.6 | Phant0Meow/dsh-meow-memory | SQLite（七层表）+ 会话 JSON | 条目关键词 BM25 × 新近 × 重要性 × 标题命中，每消息 top-2 | 首轮独立快照消息 + 第二条起逐消息命中块 | 8 个 | 设置页、注入折叠条、反思/dream 卡片、会话 dream 图标 |
| 4 | sage-mem | 2.33.4 | gezi-wen/sage-mem | Markdown 文件 + 状态 JSON | 两段式：摘要/别名词面打分 → 正文段落 BM25（中文双字） | `system-prompt/assemble` 注入命中段落（带行号），baseline 无条件 | 3 个 | 六页签记忆管理页、侧栏/设置入口 |
| 5 | @tr1v3r/dsh-ltm | 0.3.6 | tr1v3r/dsh-ltm | SQLite FTS5 | CJK 单字+双字 FTS5，BM25 0.6 + 字符 n-gram 余弦 0.4 | 系统提示段：pinned + 最近 10 条，2000 字符预算 | 7 个 | 无（CLI） |
| 6 | dsh-memory-tiers | 1.3.1 | 1129742588/dsh-memory-tiers | 分层 JSON 文件 + 向量 JSON | 关键词覆盖 + 向量余弦 + 时间/重要性/层加权，可选 LLM 重排 | 每轮注入 L3+L2+L1 块；可替代对话历史 | 5 个 | 设置页、记忆星图、会话模式标记 |
| 7 | dsh-memory-layers | 1.2.1 | mllun/dsh-memory-layers | Markdown + `usage.json` | 子串匹配 + CJK 二元组，按命中/权重/新近排序 | **不自动注入**，模型主动调 `mem_hot_get` | 9 个 | 无 |

## 1. dsh-mnemon 0.5.60

**定位/架构**：不是单一记忆库，而是“Source × Strategy → per-turn 不可变 View”的记忆编排框架。Source 拥有记忆与操作（Runtime、Project Documents、Memory Spaces、Skills），Strategy 决定本轮哪些 Source 参与、多少预算、给模型哪些工具，Core 校验后交给 Host 固定到该轮。默认装配是 Layered（three-tier）策略：Runtime 常驻，Documents/Spaces 按需取。

**数据布局与存储**：默认根 `~/.mnemon`，作用域分 global/workspace/custom/workspaces（workspace 模式落到 `<cwd>/.mnemon`）。Runtime：`runtime/memories.json` + 派生的 `USER.md`（默认 4096 B）与 `MEMORY.md`（默认 10240 B），带 `.memories.lock` 与 `archived/`；文档：`documents/`（`active/`、`archived/` 的 Markdown + `index.json` + `.index.lock`）；Memory Spaces 由 Provider 承载，默认 Mnemon Native 需另装 `mnemon` CLI，另有 OpenViking、Honcho、Mem0、Hindsight、Holographic、RetainDB、ByteRover、Supermemory。内置单条 Runtime 上限 8192 B，pinned 投影上限 1536 字符。

**召回**：Documents 每轮至多 1 次查询、4 条/6000 字符；分词为 NFKC 小写 + 中文二元组 + 拉丁词，标题/描述/正文子串权重 12/7/4，逐 token 再加 4/2/1，并按 token 数要求至少 1–2 个命中。Memory Spaces 每轮最多 2 次不同查询、共享 6 条/4800 字符，单条正文 1200 字符；`strict-v1` 召回质量策略把分数分三档：<0.25 丢弃，0.25–0.6 中档最多 4 条，≥0.6 高档优先，候选先按 3 倍扩召回；首轮再收缩到 4 条/3600 字符。Runtime/Documents 可选 BM25 Recall 与 BM25 Index Push（默认关），embedding 也默认关（可接 Ollama）。Memory Spaces 的底层检索由 Provider 实现，具体算法不在包内，**未确认**。

**注入与预算**：Host 把 View 固定到本轮；Runtime 以 `USER.md`/`MEMORY.md` 形式每轮常驻，Documents/Spaces 只有被工具读取才进上下文，且各 Source 共享本轮一个投影预算。模型看到的条目会省略默认 importance 与 0 天年龄，必要时才加 `[importance=critical; created=14d]` 之类注记。回合结束后 UI 的 turn memory bar 列出本轮读写过的文档/记忆，可点开核对。

**工具与配置**：16 个记忆相关工具：`mnemon_view_route`、`mnemon_view_action`、`mnemon_recall`、`mnemon_related`、`mnemon_memory_bodies`、`mnemon_status`、`mnemon_document_search/create/manage`、`mnemon_runtime_memory`、`mnemon_remember/link/forget`、`mnemon_memory_body_create/update/merge`。默认 guided 召回/写回、`defaultRecallLimit: 10`、strict-v1 质量策略；可换 General/Light/Scoped 策略与自动捕获等增强。

**UI/命令**：完整 Memory System（状态、Runtime、Project Documents、Memory Spaces 图谱、Ask Agent），插件页有各组件设置；回复下方有回合记忆条与“保存到记忆”的 brain 标记。

**独特设计**：① Source/Strategy/Core 三层契约把“存什么”和“本轮怎么用”彻底分开，外部可写 Source/Strategy；② 配额与 View 按轮冻结，子代理各自独立配额；③ turn memory bar 把“本轮用了哪条证据”变成可点击审计面。

**局限/风险**：体量大、依赖多（主包 tgz 约 630 KB，组件另计），Provider 差异导致召回/图谱/删除能力不一致；默认增强大多关闭，实际体验取决于装配；Spaces 检索透明性受 Provider 限制。

**可借鉴**：按来源固定配额（文档 vs 长期证据）、pinned 独立预算、View 按轮冻结、回合级“用了什么”审计条。

证据文件：`README.md`、`package.json`、`cordis.patch.yml`、`lib/types/src/host/memory-tools.d.ts`、`lib/types/src/host/protocol/config.d.ts`、`lib/index.js`；子包 `dsh-mnemon-strategy-default-three-tier/README.md` 与 `lib/index.js`、`dsh-mnemon-source-runtime/lib/contracts-C3uoaLSZ.js`、`dsh-mnemon-source-documents/lib/index.js`、`dsh-mnemon-provider-mnemon-native/README.md`。

## 2. @modusensus/dsh-mneme 0.18.0

**定位/架构**：单机优先的跨会话记忆系统：SQLite 主库 + 人类可编辑 Markdown 镜像 + 12 个模型工具 + 自动注入/会话摘要 + autoDream/Sleep 巩固 + Web 面板，另带 HTTP API、MCP、CLI。

**数据布局与存储**：`~/.mneme/memory/memory.db`（有旧 `~/.dsh/memory/memory.db` 则沿用），`node:sqlite`，WAL；镜像按 10 类写成 `preferences.md`、`projects.md`、`decisions.md`、`history.md`、`summary.md`、`patterns.md`、`pitfalls.md`、`constraints.md`、`rejected-solutions.md`、`documents.md`，带 YAML frontmatter；镜像用 `generation/applied_generation` 处理同步债务，人工编辑优先合并。表包括 `memories`、`entities/entity_attrs/entity_relations`、`user_settings`、`dream_runs`、`failure_memories`、`llm_audit_logs`、`recall_runs`、`distill_records/memory_provenance`。

**召回**：四路——FTS5/LIKE 关键词、向量（可选）、BM25、实体图（默认关）。BM25 用 ASCII 词 + 中文 bigram、IDF 归一化，未被其他路召回的行按 0.3×BM25 回填；融合配方支持 `blend`（加权）、`rrf`、`minmax`。自适应阈值：`entity:`/`attr:` 0.5、<5 字符查询 0.7、>50 字符 0.6、Top1/Top5 分差 >0.3 放宽到 0.5、否则 0.65；可选 `bge-reranker-base` 重排与 0.95 语义去重。写入前有 0–100 质量分：≥60 正常，30–60 落 `quality_score` 并按 `importance × quality/100` 降权，<30 归档且永不自动注入（importance≥4 只降权）。实体记忆支持 `entity:阿尔托` 前缀（精确属性 1.0 排在关键词提及 0.7 前）和 `attr:国籍=芬兰`。

**注入与预算**：`systemPrompt.context` 注入记忆块，summary 优先 + 少量高重要性条目；默认 `maxInjectedItems=5`、`importanceThreshold=3`、单条正文 300 字符（超限带原长与 `memory_get` 指引）、整块至少 1500 字符；pin 条目前置且单条硬顶 2000。另有最近 5 轮/2000 token 的会话热记忆（从事件日志无状态重建）、每轮注入的画像/规则块、可选时间前缀。scope 默认软加权（命中 ×1.25、他 scope ×0.5 保留可见），`strictScope` 可硬隔离。

**工具与配置**：默认 12 个：`memory_save/search/list/get/update/delete/forget/archive/pin`、`set_scope_state`、`memory_register_document`、`memory_runtime`；`memory_organize` 需开关打开。关键配置：autoInject/autoSummarize/autoDream（>10 条或 >5000 字符触发）、maxInjectedItems、injectContentMaxChars、hotMemoryMaxTokens、embedProvider、recallFusion、adaptiveThreshold、scopeEnabled、memoryQualityFilter、conflictFreezeEnabled。

**UI/命令**：Web 全宽“记忆”tab（分类树/时间树/详情、语义搜索、实体图谱、设置），设置面板内嵌，另有 `dsh-mneme` CLI、`/mo-run` 工作流命令和 HTTP/MCP 出口。

**独特设计**：① autoDream 用 LLM 输出 keep/merge/archive/conflict/update 决策清单，服务端逐条校验、失败只跳过非法项，`dream_runs` 存输入 sha256 与完整决策，可离线回放；② 四路融合 + 自适应阈值 + `signalTransparency` 逐条给出 keyword/vector/bm25/final 信号；③ Markdown 镜像可手改，人工修改优先回灌，双向同步有 generation 状态机兜底。

**局限/风险**：非常重（tgz 约 4 MB，表多、后台 LLM 调用多，本地语义运行时约 393 MB）；`dreamMaxTokens` 在思考模型上可能被推理吃光，官方文档承认空体失败与 +54% token 的实测；配置面巨大；默认无向量时召回仍偏词法；依赖 Node 24。

**可借鉴**：巩固决策的“校验后应用 + 审计可回放 + 失败降级”；写入质量闸门；截断必带全文获取指引；scope 软/硬两层；后台 LLM 成本审计。

证据文件：`README.md`（记忆存储/模型工具/autoDream/四路召回/配置各节）、`package.json`、`cordis.patch.yml`、`lib/search/bm25.js`、`lib/search/adaptive.js`、`lib/inject.js`、`docs/STORAGE.md`。

## 3. meow-memory 0.33.6

**定位/架构**：七层项目记忆：`soul`/`user`/`project`/`fact`/`lesson`/`topic`/`rules`，每层一张 SQLite 表；不做向量，靠“首轮快照 + 每消息关键词命中 + 空闲 dream”，强调低延迟与缓存友好。

**数据布局与存储**：工作区 `.dsh-meow/memory.db`（可配 `homeDir` 全局目录）；七张表共有 id/title/content/importance/keywords/status/source_session/hit_count/created_at/updated_at/last_accessed_at 等列，另有 `dream_log`、`windows`、`dream_meta`、`dream_skip`；会话状态在 `.dsh-meow/sessions/<sid>.json`，记录已注入/已搜/已读/已写 id、查过的项目、当前项目与待重注入标记。`node:sqlite`，WAL，无原生模块。

**召回**：核心是“条目关键词而非全文”的 BM25：CJK 连续段切二元组、拉丁词整体（NFKC 小写），k1=1.5、b=0.75；对 importance<3 且非头部 85% 的条目乘以新近权重（1 天 1.0、7 天 0.65、30 天 0.35、180 天 0.15、更久 0.08）；最终分再乘 `1+(importance-1)×0.25` 与标题命中 ×1.2。每消息只取 top-2；命中门槛为关键词命中 ≥2 或存在 ≥3 字符长 token；已注入 id 先排除；只搜 fact/lesson/rules/topic，范围为全局 + 当前 project 锚定。

**注入与预算**：第一条用户消息前插入独立 plugin snapshot 消息（soul + user + 全局 rules importance≥2 + 记忆导引），`profileMax=0` 即默认全量、无字符预算；第二条起每条真实用户消息附一个 top-2 命中块；静态 `meow-memory:guide` 常驻 system prompt 保持文本恒定以保护 KV 缓存。上下文压缩后下一轮重注入快照 + 本会话查过的项目全景 + 本会话写入过的记忆原文。另有反思（连续 ≥7 个工具 step 后询问是否有值得记的）与 dream。

**工具与配置**：8 个：`memory_remember/search/project/find_similar/read/update/dream/home`（README 文案写“七个”，实际注册 8 个）。默认 `hitTopK=2`、`titleMax=40`、`reflectTurns=7`、`dream.idleMinutes=180`、峰时抑制 09:00–12:00 与 14:00–18:00（Asia/Shanghai），`reinject=true`；`/dream` 可手动整理。

**UI/命令**：设置页“喵记忆”标签；注入文本折叠为横条；反思/dream 折叠卡片；会话列表显示 dream 状态图标；`/dream` 命令。

**独特设计**：① 首轮稳定快照与逐消息增量命中分离，检索成本极低且不改写用户 prompt；② 峰时抑制 + 按窗口 dream，把整理挪到便宜时段；③ 外部记忆库信任门：工作区 `.dsh-meow` 非本机创建时默认暂停注入/检索/整理，`/meow-trust` 一键放行。

**局限/风险**：首轮快照无预算，soul/user 条目多时会持续膨胀；纯词法，关键词抽取质量直接决定召回；逐消息注入有噪声与缓存成本；每工作区一个库，跨项目检索弱；dream 是 LLM 三轮整理，失败/成本需自行观察。

**可借鉴**：首轮稳定块与逐消息增量块的分离；命中只补 top-2 的克制；压缩后重注入；外部工作区信任门。

证据文件：`README.md`、`package.json`、`lib/index.js`（`SCHEMAS` 约 441 行、`tokenize` 1436、BM25 1768、`keywordHitScore` 1826、`buildInjectionBody` 2090、默认配置 1051/1069）。

## 4. sage-mem 2.33.4

**定位/架构**：纯 Markdown 文件式记忆：一条记忆一个 `.md`，无数据库、无 worker、无端口；检索与注入由插件在每轮问题前完成，模型也可用 3 个工具主动翻库。

**数据布局与存储**：`~/.sage-mem/memory`（`SAGE_MEM_DIR`），四类 `user/feedback/project/reference`；frontmatter 字段包括 `name`、`description`、`type`、`tags`、`aliases`、`baseline`、`baselinePriority`、`valid_at`、`invalid_at`、`superseded_by`；状态目录 `<记忆目录>/.sage-mem` 存 `settings.json`、`access.json`、`conflicts/`、`tasks/<id>/WORKING.md`、`autodream/`、锁与回滚点。单文件硬顶 512 KB，读写两侧校验。

**召回**：两段式。第一段用 `description` + 文件名 + `aliases` 做词面覆盖打分，最多 10 条候选，并用按语料 IDF 尺度归一的相关性门槛压掉“怎么/什么”这类弱命中；第二段对这些候选做正文 BM25（CJK 双字，k1=1.2、b=0.75，另加 0.2 覆盖率小项打破平局），每份候选文件只注入最相关的段落，段落标成 `### 项目_部署.md:40-52`。问题少于 4 个字符不跑正文；摘要一条没命中才用正文兜底；`aliases` 补同义说法；MMR 去重是实验性、默认关。

**注入与预算**：在 `system-prompt/assemble` 阶段把命中段落作为动态 context 段注入，段前带 `description` 说明来源；`baseline: true` 每场无条件注入，最多 8 条，按 `baselinePriority` 排序；单条正文默认 1500 字符；单场会话正文总量默认 60 KB，其中 5%（夹在 1–4 KB）预留给“缺口状态卡”；到顶后正文不注、状态卡照发，说明漏了什么、怎么查；压缩/清空上下文后账本归零。baseline 命中时不参与降级，可能超支（实测 9.6%）。

**工具与配置**：3 个：`search_memory(query, scope?, limit?, cursor?)` 返回候选、命中片段、行号与覆盖情况；`read_memory(name, startLine?, startByte?, maxBytes?, revision?)` 带 revision 守卫，内容被改过则回 `revision_changed` 且不返内容；`trim_memory(file, heading?, startLine?, endLine?, reason)` 只裁不删、写归档件。环境变量 `SAGE_MEM_MAX_SESSION_BYTES=61440`、`SAGE_MEM_MAX_RESULTS=10`、`SAGE_MEM_MAX_CHARS=1500`、`SAGE_MEM_MAX_BASELINE=8`、`SAGE_MEM_VALIDITY` 等；设置页可改五项上限。

**UI/命令**：六页签记忆管理页（文件列表、时间线/星空、自动整理、库健康/冲突、外部访问），侧栏/设置页入口三选一。

**独特设计**：① 文件即真相，frontmatter + 正文可读可改可 git；② 注入“段落”而非整文件，并带精确行号，同一文件最多贡献一段；③ 写入版本守卫 + 冲突队列 + `invalid_at/superseded_by` 失效语义，注入侧会抑制已失效与未裁决矛盾，且状态卡明说“另有 N 条未注入”。

**局限/风险**：纯词面召回，换说法必须靠 aliases 或改写摘要；摘要质量决定候选质量；baseline 可能突破软预算；多 DSH 实例同写同一目录无文件锁；单文件 512 KB 上限。

**可借鉴**：两段式“摘要召回 → 段落 BM25”；行号引用；会话总预算 + 状态卡预留 + 缺口说明；baseline/pinned；frontmatter 有效期与 supersede 链。

证据文件：`README.md`（记忆文件格式/检索与注入/配置参考/架构各节）、`package.json`、`lib/memory/bm25.js`、`lib/recall/select.js`、`lib/recall/compose.js`、`lib/memory/validity.js`。

## 5. @tr1v3r/dsh-ltm 0.3.6

**定位/架构**：结构化长期记忆：本地 SQLite + CJK 感知分词 FTS5 + 混合重排 + 去重 + 过期复核 + 从旧 `dsh-memory` 迁移；零强制联网。

**数据布局与存储**：bundle 默认 `$DSH_HOME/memory/ltm.db`；`memories` 表列 `id/text/tags/scope/pinned/created_at/updated_at/last_confirmed_at/revision`，`memories_fts` 是 FTS5 `(text, tags, scope, tokenize='unicode61')` 自内容索引；WAL + 5 秒 busy timeout；scope 自动从会话 cwd/Git canonical 目录推导，Git scope 只存 SHA-256 短摘要，不存绝对路径，子目录与 linked worktree 共享项目 scope。

**召回**：分词 = 拉丁词整体 + CJK 连续段逐字 + 双字（Hangul 排除）；查询把每个 token 加引号后用 OR 组成 FTS5 MATCH；重排把 FTS5 rank 做 min-max 归一（修复了直接 `1-rank/max` 在负 rank 上退化的问题）得 BM25 分，再与字符 2–3 gram 余弦按 0.6/0.4 混合；去重先用 token 集合 Jaccard ≥0.8，再用 n-gram 余弦 ≥0.92；`last_confirmed_at` 超过 `staleAfterDays=90` 标 stale。检索范围默认当前项目 + 全局（`scope=""`）。

**注入与预算**：系统提示中注入一段“pinned + 最近 10 条”，`promptMaxChars=2000`（另有可选 `promptMaxTokens` + 本地 tokenizer）。pinned 优先且绝不因省略提示被挤掉；放不下时末尾给 `(N more memories not shown; use memory_search)`；预算按 UTF-16 字符计，行内含 `#id, rev N, pinned/stale` 元数据，便于模型回传版本。

**工具与配置**：7 个：`memory_write`（先查重，近似重复返回候选除非 `force`）、`memory_search`、`memory_forget`、`memory_update`、`memory_confirm`、`memory_list`、`memory_merge`；改/确认/删/合并支持 `expectedRevision` 乐观并发，冲突返回 `MEMORY_REVISION_CONFLICT` 且不写。CLI 覆盖 `list/search/edit/merge/confirm/export/import/doctor` 等。

**UI/命令**：无 UI；CLI + 工具。

**独特设计**：① revision CAS 把“读后写”的丢更新变成显式冲突；② min-max 归一 FTS rank，避免 BM25 项在负分下整体失效；③ 项目 scope 用 Git canonical 目录 + SHA-256 短摘要，隔离且不泄露路径。

**局限/风险**：每次非 force 写入都扫描同 scope 全部记忆做近似去重，写成本随库增长；无 UI；单机单写、无跨机同步；仍是词法 + 字符相似，不是真语义。

**可借鉴**：revision CAS；pinned 优先的预算算法与省略提示；项目 scope 隔离；只读 `doctor` 体检；FTS rank 归一化。

证据文件：`README.zh.md`、`package.json`、`cordis.patch.yml`、`dist/index.js`、`dist/scope-BuxNy74y.js`（tokenize 约 174 行、search/rerank 约 230–300 行、schema 约 384 行、`renderPromptResult` 约 1745 行）。

## 6. dsh-memory-tiers 1.3.1

**定位/架构**：六层本地记忆（L1 即时、L2 巩固、L3 长期、DL1 遗忘中、DL2 原文库、DL3 摘要库），靠 LLM 做“分流/摘要/融合”，并可选“用记忆替代对话历史”，目标是聊再久上下文也不涨。

**数据布局与存储**：`<DSH_HOME>/storages/memory`（可配 `storage.dir`）：`L1.json`…`L3.json`、`DL1.json`…`DL3.json`，`L1.tmp/<writer>.jsonl` 只追加、`signals/<writer>.jsonl` 排队 attend/pin/forget，`vectors/deep-part-*.json` 与 `deep-meta.json` 存向量，`archive/`、`graveyard/forgotten.jsonl` 存归档与遗忘台账，`organize.lock/state.json` 管理整理者；配置在 `<DSH_HOME>/memory-tiers/config.json`。

**召回**：L3 从 DL3 按 `importance × heat` 排序后按 `longChars`（默认 3000）截取；L2 装箱 `consolidateChars`（2500）；L1 全量。检索工具支持 `summary/detail/full` 三档深度，按关键词覆盖（中文 bigram + 英文词）+ 向量余弦（可选，bge-m3）+ 时间分 + importance + 层加成加权：有向量时 `0.42×sem + 0.22×coverage + 0.20×time + 0.10×imp + 0.06×layer`，无向量时 `0.55/0.25/0.12/0.08`；时间词（今天/昨天/最近等）只在 ≤30 字的短查询里识别；候选 2 倍扩召回后可选用 LLM 重排（`0.55×rel + 0.45×原分`，`minRel=0.02`，失败保留原分）。热度用半衰期衰减（默认 10 天）并按被提及次数延长半衰期。

**注入与预算**：`systemPrompt.context` 注入 L3+L2+L1 块；默认 `inject.maxChars=0` 即无总预算，但各层有字符上限（约 3000+2500+3000）。L1 按时间**升序**渲染、新内容只追加到段尾；插件还把 runtime-context 快照与 skill-catalog 前置到用户消息之前，使记忆块处于可复用前缀，实测普通轮未命中从 611 token 降到 161。人格 order 90，记忆块 order 通常 205。`compaction.enabled` 默认开、`keepTurns=0`，可用占位句替换历史（写成功才丢）。

**工具与配置**：5 个：`memory_write`、`memory_search`（三档深度）、`memory_attend`（确认相关、热度 +1）、`memory_forget`、`memory_stats`；`/memory list|context [all|file]`，`/memory context` 正向构建“本轮真正注入什么”。关键配置：hotChars 3000、consolidateChars 2500、longChars 3000、dl1MaxChars 20000、inject.maxChars 0、compaction.*、model.stages.*（默认 bge-m3/bge-reranker-v2-m3 + DeepSeek-V4.1-Flash 或跟随会话）。

**UI/命令**：设置页“记忆” + 记忆星图 `/dsh-memory/star`（读 `storage.dir`，不另起端口） + 输入框旁会话模式标记（工作模式/已豁免/记忆接管/普通）。

**独特设计**：① 用记忆替代对话历史，压缩与注入联动；② 明确为前缀缓存优化渲染顺序与前置 runtime-context；③ 六层分流 + 删除前先写遗忘台账 + 星图按热度/体积/新鲜度可视化。

**局限/风险**：质量强依赖 LLM 分流/摘要，模型不可用时原文只能留层等待；摘要淘汰会连带清理独占原文（虽有台账）；无总注入预算，层上限相加不小；模型 key/费用与多进程单写者限制。

**可借鉴**：稳定前缀的排序策略；分层摘要 + 归档不删除；遗忘台账；`/memory context` 这种“正向构建注入预览”的做法。

证据文件：`README.md`、`package.json`、`cordis.patch.yml`、`memory.mjs`（六层路径约 561 行、`scoreOf` 1765、`buildBlock` 1996、`search` 2108）、`settings.mjs`、`index.mjs`。

## 7. dsh-memory-layers 1.2.1

**定位/架构**：热层约 600 字 + 按月归档的冷层全文 + 日/周/月抽取式摘要；纯 Host 插件，零依赖、无网络、无模型。

**数据布局与存储**：`<DSH_HOME>/dsh-memory-layers`（可配 `dataRoot`）：`hot.md`（正文 + `<!-- candidates -->` 候选区 + `<!-- topics -->` 主题索引区）、`cold/YYYY-MM/YYYY-MM-DD.md`、`summaries/day|week|month/`、`usage.json`。行格式统一为 `- [ISO时间] [tag] 正文 〔src:会话#序号〕`，写入用临时文件 + rename 原子替换。

**召回**：`mem_recall` 跨月扫描冷层，大小写不敏感子串匹配（内容或 tag）；单个中文关键词 ≥3 字且不含空格时切成二元组；多词默认 AND，可 `or/any`；排序 `score = matched×2 + weight/5 + 新近加成`（30 天内 +3、90 天内 +1），默认 10、最多 50；命中会写 `usage.json`（`hits+1`、`weight+6`、刷新 `lastHitAt`）。权重按半衰期 30 天衰减，读取时只对整天间隔衰减；`weight<20` 且够老才允许被腾挪，权重再低也不删除。另有 `mem_recent`、`mem_by_tag`、`mem_by_date` 窗口查询。

**注入与预算**：**没有自动注入**——插件不把热层塞进系统提示，模型必须在会话开始时主动 `mem_hot_get`；这是为避免与其他记忆插件冲突并控制体量。热层正文上限 600 字（不含候选区/主题索引），超限时 `mem_hot_set` 按空行切块，把最不活跃的块整块搬到当天冷层（`tag=hot-evict`）直到降到达标；只有 ≥20 字、非标题、非注释、90 天内未被召回、权重低于阈值的块才可被腾挪，且热层永远不会被腾空。候选超过 30 天或 12 条会在下次读取时下沉（`tag=candidate-expired`）。

**工具与配置**：9 个：`mem_hot_get`、`mem_hot_set`、`mem_write`、`mem_recall`、`mem_recent`、`mem_by_tag`、`mem_by_date`、`mem_summarize`、`mem_stats`。配置 hotLimit 600、autoEvict、candidateTtlDays 30、candidateMax 12、halfLifeDays 30、demoteThreshold 20、autoLogOnSessionEnd=false。

**UI/命令**：无 UI、无命令。

**独特设计**：① 热层自腾挪 + 候选 TTL + 使用权重衰减，形成“会自己变小”的分层；② 日/周/月摘要纯抽取（留首句、同 tag 合并、月摘要只保留重点 tag + 计数行），不调模型、不编造；③ 明确拒绝自动注入，把记忆变成模型可主动查的工具库。

**局限/风险**：不自动注入意味着模型不调工具就“失忆”；纯子串 + 二元组，无同义/语义能力；热层需人工维护；多实例同目录无文件锁；没有删除工具（只能操作文件）。

**可借鉴**：usage 权重衰减 + 腾挪保护（把“常用”与“该忘”分开）；零 LLM 抽取式摘要；主题索引先定位月份再取数；拒绝自动注入的边界声明。

证据文件：`README.md`（数据布局/工具/热层/召回留痕各节）、`package.json`、`cordis.patch.yml`、`lib/hot.mjs`、`lib/cold.mjs`、`lib/usage.mjs`、`lib/summary.mjs`。

## 横向结论

**检索质量的共同最佳实践**：① 两段式/多路召回：先廉价生成候选（摘要、关键词、FTS5），再对少量候选做正文 BM25、向量、n-gram 或 cross-encoder 重排（sage、ltm、mneme、tiers、mnemon 均如此）；② 分数归一后再融合——ltm 修复了 FTS rank 负数导致 BM25 项失效的问题，mneme 提供 blend/rrf/minmax，说明原始分直接相加是常见坑；③ 用分层准入而非无脑 top-k（mnemon 的 0.25/0.6 三档、mneme 的自适应阈值、sage 的 IDF 门槛）；④ 写入前或重排前去重（ltm 的 Jaccard/余弦、mneme 的质量分、meow 的合并、layers 的同文去重）；⑤ 作用域隔离（mnemon workspace/global、mneme scope 软硬两层、ltm 项目 scope、meow project 锚定）。

**token 预算的共同最佳实践**：① 显式分级预算（mnemon 按 Source 配额、ltm 2000 字符、sage 60 KB/会话、layers 600 字热层、tiers 分层上限）；② 截断可见（mneme 带原长与 `memory_get` 指引、ltm 给 omission notice、sage 发缺口状态卡）；③ 稳定前缀优先（meow 静态 guide、tiers 升序+前置 runtime-context、mnemon 按轮冻结 View）；④ pinned/baseline 独立预算但设单条硬顶；⑤ 会话累计预算并在压缩后重置（sage 最完整）。

**可解释性的共同最佳实践**：① 注入预览/回合审计（mnemon turn bar、mneme signals、sage 调试账、tiers `/memory context`、layers topRecalled）；② 说明“为什么没注入/降级”（mneme tier 三态、sage conflict_pending/expired_source、tiers MODEL_FAIL）；③ 写入与整理审计链（mneme dream_runs 可回放、tiers graveyard、ltm revision、sage 冲突队列）。

**反模式**：① 全量/无预算快照（meow 首轮 `profileMax=0`）；② 纯词法检索却宣称“记忆”，换说法就漏（sage/meow/layers 依赖摘要、关键词、aliases 的质量）；③ 每消息注入制造“智能感”，噪声与缓存成本随轮次累积；④ LLM 巩固无 fail-safe/审计；⑤ 语义不可用却静默返回结果；⑥ 把记忆库放进 profile 目录；⑦ 依赖外部 Provider 却不说明其检索算法（mnemon Spaces）。

**对 dsh-normal-memory 最值得抄的 5 点**：1）两段式+段落级注入（sage）：title/description/aliases 选 10 候选，正文中文二元 BM25 只注最相关段落并带行号，摘要零命中再正文兜底；2）预算感知注入（ltm+sage）：pinned/已验证优先、2000 字符逐行装入、放不下给 `(N more...)`、叠加每会话 60 KB 与压缩后重置；3）使用权重与衰减（layers）：命中 +6、30 天半衰期、`weight<20` 且够老才下沉，保护 90 天内召回过的条目；4）写入质量闸门与近似去重（mneme+ltm）：过短/元记忆/重复做启发式评分，Jaccard 0.8 / n-gram 余弦 0.92 返回候选复核，配合 `validUntil`/`superseded_by`；5）注入可解释面（mnemon+mneme）：记录注入了哪些 id、为什么、被谁挤掉，并显式暴露召回降级。

**失败的包**：无，7 个均成功。版本差异仅 meow（0.33.4→0.33.6）与 sage（2.28.0→2.33.4）。**未确认**：mnemon 各 Memory Spaces Provider 的内部检索/索引实现；meow 的 dream 整理状态机细节（只读了 README 与调度源码，未逐行核对）。
