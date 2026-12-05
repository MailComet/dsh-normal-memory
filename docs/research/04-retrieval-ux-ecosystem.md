# 04 · 记忆插件：检索、图谱、隔离与可视化生态调研

> 调研日期 2026-12-05。对象为 7 个与 DSH 记忆相关的 npm 插件；安装、profile、仓库均未改动。

## 一、范围、方法与版本口径

- 在 `/tmp/research/retrieval/` 下对 7 个固定版本执行 `npm pack`，**7 个全部成功**。解包后逐个读 `README.md`、`package.json`、`cordis.patch.yml`，以及至少 3 个关键源文件（入口/检索/UI）。
- **版本口径**：npm registry 上指定版本的 tarball，不是 GitHub HEAD；仓库地址取自包内 `package.json.repository`。
- **事实口径**：算法常量、工具数量、路由、slot 均来自解包源码。README 中的性能数字（如 nebula 的 2 万条建图 2.53s）标注“自报，未复测”。memsearch 的 Milvus 内核不在 tarball 内，相关检索实现标“未确认”。
- **两处文档与代码不一致**：recall-rebuild 正文写 17 种源、英文写 18，`dist/sources/registry.js` 实为 **18** 项；memory-hub README 列 12 个工具，源码注册 **20** 个（含远端同步/scenario）。

## 二、总览

| # | 插件 | 版本 | 仓库 | 检索方式 | 多源 / 迁移 | UI | 特色 |
|---|---|---|---|---|---|---|---|
| 1 | dsh-memory-nebula | 1.11.76 | hanhan9999999999999999999/dsh-memory-nebula | IDF 覆盖度文本种子 + 图扩散（2 跳） | 4 类只读适配器 + JSONL ingest | 侧栏星图：2D/3D/时间螺旋、证据链 | 跨工作区证据链、单文件快照 |
| 2 | dsh-recall-rebuild | 0.1.33 | linkpain/dsh-recall-rebuild | FTS5 五路 + RRF(k=60) + 字符 n-gram 精排 | 18 个只读记忆源、auto 多库 RRF | 侧栏识海 2D/3D + 设置页 | LLM 重建回忆、睡眠巩固 |
| 3 | dsh-memory-hub | 0.8.1 | zhiwuli0228/dsh-memory-hub | BM25（CJK 单字+二元组）、FTS5 候选 | 多 core 金字塔、scope、MCP/CLI | 侧栏 6 标签面板 + 独立面板 | 人工审批写入、引用、时效 |
| 4 | @zilliz/memsearch-dsh | 0.1.12 | zilliztech/memsearch | 插件不实现，委托 memsearch CLI/Milvus | 跨 agent 共享 `.memsearch` Markdown | 输入框 dock 技能审核条 | 跨 Claude Code/Codex 同库 |
| 5 | @flowingspring/dsh-workspace-memory | 0.3.2 | lgquan/dsh-workspace-memory | 无 BM25/向量：短语+词+CJK 二元组 | global + workspace（cwd 哈希） | 设置页“记忆”完整管理 | 结构化条目 + 主题式摘要 |
| 6 | dsh-engramory | 2.1.1 | tinqiao-oss/engramory | 不检索：注入 MEMORY.md 索引 | 全局库 + 项目库 | 只读记忆页 + 设置页 | 索引即回忆、写入上限守卫 |
| 7 | dsh-memory-cloud | 1.3.5 | faruzanCN/dsh-memory-cloud | 无记忆检索：会话日志 TF-IDF 关联 | 读全部会话日志、按工作区分组 | 全屏 3D 星云 + SSE 实时流 | 把会话日志当记忆、LOD |

## 三、逐个插件

### 1. dsh-memory-nebula 1.11.76

**架构**：`lib/index.js` 注册 9 个工具（`nebula_recall/inspect/link/path/stats/hygiene/bridge/sources/ingest`）、一段每轮邻域提示和 `/api/memory-nebula` 路由；`lib/host/` 负责适配器扫描、建图、扩散检索、体检与注入账本；页面是侧栏 iframe，前端零构建。

**检索与排序**：先用查询词与节点的 IDF 加权覆盖度做文本种子（`coverage^1.35`，标题整串命中 +0.22，关键词命中 +0.12），按查询长度分级阈值，最多留 80 个种子；再从种子沿边扩散 2 跳（`HOP_DECAY=0.58`，前沿宽 110），种子分 + 扩散分×0.62；跨工作区结果乘 1.22，并强制至少 2 条跨工作区命中，来源节点降权防止“超级中转站”。每条命中带 `why` 和一跳 `chain`，这是它“可解释”的核心。建图侧有 6 类常规边（策展/同项目/实体/关键词/语义/共激活）+ `mentions` 来源边；边权阈值 0.3、每节点最多 16 条、关键词 df 上限 22%/70 条，加权 Jaccard 与概率式 OR 合并。

**数据源与隔离**：meow-memory 的 SQLite 以 `readOnly: true` 打开，另有 notes 目录、任意 SQLite、ingest JSONL 四类适配器；所有写入只落在 `$DSH_HOME/memory-nebula/`。它不是按工作区隔离，而是**按工作区聚合再跨区连接**：每个节点保留 `ws`，检索结果显式标 `across`，这是“检索 A 连带读出 B”的设计目标。

**UI/交互**：`sidebar.panellist` + `main` 两个 slot，同源 iframe。三种视图（星云/星系/时间螺旋）、左侧筛选、详情、证据链（Shift 选第二点）、命令面板、记忆体检、导出 PNG/可见子图 JSON/整图 MD/JSON。整图可导出为带 sha256 校验的单文件 HTML，支持按工作区/项目/节点 2 跳范围分享与隐私过滤。README 自报 2 万条建图 2.53s、5 万条分页加载。

**导入导出**：导出能力最完整；导入靠 `sources.json` 接库或 `nebula_ingest` 推 JSONL，不迁移原库。

**独特设计**：`nebula_bridge` 会把“别的插件刚注入、但没读过的强相关邻居”补进来；`ledger.js` 记录谁在何时注入过什么，避免重复补充；体检覆盖重复/超重/该更新/没人读/关系凑数/孤立六类。

**局限/风险**：关联是启发式，跨工作区“同项目名”可能误连；只读意味着只能 mute 错误边，不能改源库；5 万条需分页，3D 大库要取样；图算法与缓存复杂度高。

**可借鉴点**：结果必须能回答“凭什么相关”（why + chain）；跨项目检索应显式标注来源；导出/快照带校验和；图缓存按签名增量失效。

证据文件：`lib/index.js`、`lib/host/graph.js`、`lib/host/recall.js`、`lib/host/adapters/index.js`、`lib/host/adapters/meow.js`、`lib/host/http.js`、`lib/client.js`。

### 2. dsh-recall-rebuild 0.1.33

**架构**：定位是“增强层”，不建存储。`dist/index.js` 只声明 `llm` 硬依赖，`commands`/`webServer` 用 `ctx.inject` 可选挂载；`dist/recall.js` 在 `agent/pre-step` 检索、隔离、合并巩固层、重建/降级注入；`dist/consolidate.js` 做空闲巩固；`dist/web.js` 挂识海页面；`lib/client.js` 注册识海与设置页 iframe。

**检索与排序**：prime 源走五路——严格 FTS（权重 1）、宽松 FTS（0.8）、LIKE 覆盖度（1）、单字覆盖（0.6）、字符 n-gram 语义（0.7），按 `RRF k=60` 融合，再做“RRF 名次分 + 0.8×余弦”的头部精排。其余源统一走 `rankDocHits`：词元覆盖、单字覆盖、字符 n-gram 三路 + RRF + 精排 + 稠密邻居扩展（仅当上游带 `.vec` 且同模型）。字符向量权重为拉丁词 1、CJK 二元组 1、CJK 单字 0.4；语义通道最低相似度 0.005；最终按 `priority × max(0.5, 0.5^(天数/30))` 做 30 天半衰期衰减。

**数据源与隔离**：代码注册 **18** 个源（prime、loci、living、ltm、nebula、dsh-memory-sqlite、lingshu、mnemon、palace、jipika、hub、longterm、dsh-memory、memory-engine、tiers、memory-vector、gate、auto-memory），全部只读打开；`auto` 探测到几个就 RRF 融合几个，非 prime 源默认 60s 重读。隔离只做 **IM 用户级 namespace**（解析 `<dsh_im_source>` 的 senderId/chatId，auto/strict/off），不是工作区隔离；桌面会话不过滤。自己的巩固层、归属索引、日志都写在 `~/.dsh/recall-rebuild/`。

**UI/交互**：侧栏“记忆识海”，2D/3D 双视角，原始/巩固双数据源，时间轴、搜索高亮、悬停卡片；数据来自 `/recall-rebuild/sea/data`，页面同源 iframe 且带信任 fence。设置页 14 个白名单开关 + 运行统计，写 `override.json` 覆盖层，重启生效，越界值拒绝。

**导入导出**：没有导出/导入；迁移只体现在跨源只读读取、`/recall-rebuild normalize` 重算置信度（旧版会先备份 `memories.json`）。

**独特设计**：LLM 把检索碎片重建成“带语境的回忆”，并在下一轮预取；失败/超时降级为原文碎片而不是空白；默认追加在批次末尾保护前缀缓存；睡眠巩固产出 stable-fact/pattern/preference/relationship/mood 五类，支持 dormant 可逆遗忘、supersede 改口覆盖、重复观察强化；每轮 JSONL 审计日志可对比“原始碎片 vs 重建片段”。

**局限/风险**：重建要花 LLM 调用，延迟与成本实打实；18 个非 prime 源是内存线性打分，语料大时延迟线性涨；IM 隔离是“谁命中过就归谁”的观察式启发式，不是强隐私隔离；字符 n-gram 不是真语义；README 的 17/18 与工具数不一致，说明文档滞后于快速迭代。

**可借鉴点**：RRF 融合 + 语义精排是零模型依赖下最划算的召回提升；检索查询前先剔除自家注入，防“自我强化回路”；把注入放在批次末尾保护前缀缓存；用审计日志让检索质量可回归。

证据文件：`dist/index.js`、`dist/store.js`、`dist/recall.js`、`dist/sources/registry.js`、`dist/consolidate.js`、`dist/consolidated.js`、`dist/web.js`、`lib/client.js`。

### 3. dsh-memory-hub 0.8.1

**架构**：core（store/search/lock/ledger/frontmatter）→ transport（MCP/HTTP/CLI）→ host-glue（DSH 插件）三层；`dist/index.js` 是打好的单文件，`client.js` 是面板。知识是 `knowledge/<type>/<ID>.md`，候选在 `pending/`，提交经 DSH 原生审批。

**检索与排序**：`tokenize` 对 CJK 同时产单字与二元组，英文按词；自建倒排 + BM25（K1=1.2、B=0.75），类型加成（constraint 1.2、decision 1.15 等）、`exp(-age/180)×0.3` 新鲜度、标题整串命中×1.25、当前项目 `localBoost`、时效状态衰减、`min_score` 过滤。知识数 ≥ `sqlite_min_entries`（默认 30000）时 `auto` 建派生 SQLite FTS5 索引：FTS5 只取候选 rowid，再回表用同一套 BM25 重排，候选上限 2000。

**数据源与隔离**：`core_workspaces[].root` 各是一个独立 Hub；会话按工作目录**最长前缀**路由，子工作区共享所属核心的 Hub；`scope` 支持 global/domain/project，检索以当前工作区为主、无命中逐层上溯父/祖父（最多 8 层，带环检测）——所谓“金字塔记忆”。每个根一个写者，租约 + fencing token，死写者自动回收。

**UI/交互**：`sidebar.panellist` + `main`，六个标签：总览、配置、知识、待审批、活动与策略、能力。面板可搜索/过滤/看全文与来源，可人工批准/拒绝候选（支持批量，`panel:human`），但知识编辑仍走 DSH 审批。另有 `memory-hub serve` 独立面板（回环 + Host 白名单 + token）供非 DSH 宿主使用。

**导入导出**：无通用导入导出；跨宿主靠 MCP/CLI 共用同一份文件；0.8.1 代码内置远端 provider（feed/mirror/authority/index）与腾讯 L1/L2 拉取、推送、outbox 重放，且远端拉取只生成 pending 候选，不自动入库。

**独特设计**：人工审批 + 引用账本（区分“检索命中”与“实际使用”）+ 时效字段（valid_from/expires_at/last_verified）+ 近重复合并 + `memory_reflect` 回顾 + 夜间维护报告 + 每工作区定时蒸馏（走 DSH schedule，生成候选不提交）+ 系统级 skill。

**局限/风险**：审批“通过”路径依赖交互式审批，作者只验证了失败关闭；单根单写者，多进程共享未验证；夜间维护依赖 Host 运行；README 与 20 个工具的实际面不一致。

**可借鉴点**：scope 金字塔（项目→父核心→global）比单一“全局/项目”两级更贴近真实工程；把“候选”和“权威知识”分离并由人批准；引用与时效字段让记忆有生命周期；派生索引设置规模阈值，不在小库上过度工程。

证据文件：`dist/index.js`、`client.js`、`docs/DESIGN.md`、`docs/KNOWLEDGE-FORMAT.md`、`docs/02-harness/harness-standard.md`、`cordis.patch.yml`。

### 4. @zilliz/memsearch-dsh 0.1.12

**架构**：Host 半监听 `session/event` 的 `turn/end`，把一轮渲染成 `[User]/[Assistant]/[Tool call]` 后摘要，追加到项目 `.memsearch/memory/YYYY-MM-DD.md`；`agent/pre-step` 第一步只加一句“可用 memory-recall”的提示；真正检索是一个 `memory-recall` skill：`memsearch search --top-k 5` → `expand <chunk_hash>` → `parse-transcript.py` 回看原对话。

**检索与排序**：**插件本身不实现检索算法**，把查询委托给外部 memsearch CLI 与 Milvus hybrid index；具体融合权重、embedding 模型与索引参数不在 tarball 内，**未确认**。插件内能看到的是 collection 派生规则 `ms_<basename>_<path sha8>`、`--provider onnx` 回退、`MEMSEARCH_DIR` 全局作用域，以及摘要两种后端（`dsh-headless` 一次性 agent / `custom-llm` 直调）。

**数据源与隔离**：记忆是 `<project>/.memsearch/memory/` 下的 Markdown，Milvus 只是派生索引；同一份库被 Claude Code、Codex、OpenClaw、OpenCode、DSH 共享，这是它最大的卖点。项目隔离靠“每个项目一个 memory 目录 + 一个 collection”；显式 `MEMSEARCH_DIR` 则切到全局。没有按用户隔离。

**UI/交互**：唯一 UI 是输入框上方的 `conversation.input.dock` 技能候选条：列出 `.memsearch/skill-candidates/`，可“让 agent 审核”（写进 `agent.inbox` 的 next-turn，不阻塞）或后台 `memsearch skills install`。没有记忆浏览器，也没有设置页。

**导入导出**：无显式导入导出；跨 agent 共用 Markdown 就是它的迁移方案。维护任务会增量生成 `PROJECT.md`、`USER.md` 和技能候选。

**独特设计**：把“回忆”做成 skill 而不是自动注入，模型按需调用，省上下文；写入带 `<!-- session:<id> turn:<N> db:<path> -->` 锚点，可从摘要逐级钻回原始对话；摘要失败写“不可用说明”并保留锚点，不写原始转储；子 agent 用 `MEMSEARCH_DSH_SUMMARIZE=1` 防止自我捕获循环。

**局限/风险**：强依赖 Python、`uv`、memsearch 与 Milvus，安装面比纯 JS 插件大；只给提示不保证模型真去搜；摘要异步，索引可能略滞后于 Markdown；无用户级隔离；本包内看不到混合检索细节，无法评估召回质量。

**可借鉴点**：分层“提示 → 技能检索 → expand → 原文钻取”的渐进披露；摘要带可回溯锚点；跨 agent 共用明文 Markdown；候选技能由人确认安装。

证据文件：`index.js`、`client.js`、`runtime.js`、`skills/memory-recall/SKILL.md`、`scripts/derive-collection.sh`、`scripts/summarize.py`、`README.md`。

### 5. @flowingspring/dsh-workspace-memory 0.3.2

**架构**：核心是 `WorkspaceMemory` 服务（`recall`/`checkpoint` 两个接缝），按 scope 落盘：`global/` 与 `scopes/ws-<sha256前20>/`，每 scope 有 `memory_entries.json`、`state.json`、checkpoints 和 `representations/generations/<id>/`。`lib/index.js` 挂 `systemPrompt.context`、`agent/pre-step`、`agent/turn-stopping`、5 个工具和 `/workspace-memory/api/v1/*` 路由。

**检索与排序**：明确“v1 不用 BM25/向量”，纯结构化词法：精确短语 +30，查询 token 命中每个 +2/+5，覆盖率×12，标题整串 +18，标签 +8，`retrievalTerms` 每项 +5，importance×1.5，最近更新时间加成，最近已浮现条目 −8 惩罚。分词是 ASCII 词 + Unicode 词 + CJK 二元组。

**数据源与隔离**：workspace 身份是规范化绝对 `cwd` 的 sha256 前 20 位；global scope 跨项目共享，项目 scope 只召回 global + 本工作区；工作区从 DSH registry 消失后整 scope 移入 `archived/`，可在设置页恢复或永久删除。凭据形态内容拒绝持久化、召回前再次脱敏。每 scope 一个 promise 队列 + 原子 rename；召回读不可变快照，不排在写队列后。

**UI/交互**：`settings.section`“记忆”页是完整管理面：全局/各项目 scope、同步 workspace 显示名、条目编辑/删除、冲突与修订历史、归档回收区、待整理队列/下次运行/最近错误、固定整理模型选择、token 统计。所有写操作走 Host 路由回到记忆引擎，浏览器不直接改 JSON。

**导入导出**：无导入导出；提供归档、软删除、修订历史与永久删除。

**独特设计**：结构化条目是唯一权威事实源；`representations` 把条目按 7 个固定主题（用户画像/偏好/项目概览/架构/决策/规范/修复经验）生成索引与主题页，变更只失效受影响主题，模型先写候选 generation，校验源哈希后原子晋升，失败绝不发布“确定性拼接”；整理模型固定路由，不与对话模型联动，不可用时不静默回退。

**局限/风险**：无 BM25/向量，召回率上限明确；整理依赖 LLM，成本与延迟存在；单 scope 串行、全局并发默认 1；跨项目共享只有 global，没有“项目间关联”。

**可借鉴点**：结构化事实 + 生成式主题摘要的“双轨”很适合 normal-memory；原子 generation + 源哈希校验可避免半成品摘要；冲突组而不是静默覆盖；设置页直接编辑/删除并保留修订；固定整理模型避免“记忆随对话模型漂移”。

证据文件：`lib/core.js`、`lib/index.js`、`lib/representations.js`、`lib/client/index.js`、`DESIGN.md`、`docs/ARCHITECTURE.md`、`cordis.patch.yml`。

### 6. dsh-engramory 2.1.1

**架构**：`index.js` 是 Host 半，`client.js` 提供侧栏“记忆”页与插件设置页；没有记忆工具，只有：把 `MEMORY.md` 索引作为插件自己的消息在“该发”时发给模型、注册内置记忆 skill、在文件工具写/改/删前做守卫、快压缩时提醒模型存记忆。

**检索与排序**：**不做检索**。模型先看索引（只列笔记名），需要细节再自己打开文件；索引默认上限 200 行 / 25 KB，超限部分不带并提醒压缩。写入守卫会先算出 `write`/`edit`/`str_replace_editor` 等操作后的索引大小：让索引变大且超限就拒绝，压缩可以逐步放行；行数与字节分开判。索引读取上限为 `min(16 MiB, max(1 MiB, 4×maxBytes))`。

**数据源与隔离**：全局库默认 `~/.dsh/.engramory-memory/`，项目库是项目根下 `.engramory-memory/`（只由用户用脚本创建，项目根按 `.git` 认）；有项目库时项目内的事记项目库，其余记全局。一个库只允许一个 AI 写，多读者只读。会话中途新建项目库最多约 10 秒后才出现。

**UI/交互**：侧栏“记忆”页只读，按类型分组、按名字筛选，列全局库和各项目库；每条显示类型/大小/索引状态/“偏大建议拆分”；库名旁有索引用量进度条和“打开文件夹”；体检列出索引坏链接、未入索引笔记、无类型、超 12 KB、索引超限，并可“复制整理指令”给 AI，插件本身不改文件。设置页可改伴侣模式与索引上限，写回 profile 的 `cordis.patch.yml` 并重载。

**导入导出**：没有导出/导入；有“更换存储地址”：复制到临时目录、逐文件核对、改名切换、旧库改名为 `.backup-<时间>`，出错回滚，不删任何东西。

**独特设计**：把“索引”当作回忆入口而不是检索结果；硬上限 + 写前守卫把“索引膨胀”变成可执行的约束；compaction reminder 在对话将压缩前提醒存记忆；大肥鱼模式给角色型会话加 moment/upcoming/self 三类记忆；中英双语与只读健康检查。

**局限/风险**：没有语义检索，全靠 AI 读索引和打开文件，索引质量决定回忆质量；只拦 DSH 文件工具，shell/MCP/外部编辑器可绕过上限；索引超限时只读也能用，但新记忆可能写不进索引；项目库要靠外部脚本初始化。

**可借鉴点**：给索引/注入内容设硬预算，并在写入前拒绝“变大且超限”的操作；只读健康检查指出“没进索引的笔记”非常实用；搬库的复制-核对-备份流程可作为导入/导出的安全模板。

证据文件：`index.js`、`client.js`、`cordis.patch.yml`、`locale/zh.json`、`README.md`。

### 7. dsh-memory-cloud 1.3.5

**架构**：`index.js` 冷读 `$DSH_HOME/sessions` 下的 `session.v4.jsonl.zstd`（多帧 zstd），把每个会话折叠成 `{title, workspace, fragments, topics, tools, parentSession, createdAt, updatedAt}`，再算会话间关联；`nebula.js` 用 Canvas 2D 做 3D 投影，`black-hole.js` 做体积黑洞，`client.js` 注册 `sidebar.footer.action` 按钮与 `shell.overlay` 全屏层。

**检索与排序**：没有“查记忆”入口。关联图是 TF-IDF 话题余弦 ×0.72 + 共享工具比例 ×0.18 + 同工作区 0.12 + 7 天内时间邻近 0.12 + fork 血缘 0.6；权重 <0.16 丢弃，每节点最多 4 条边、全图最多 60 条，避免“万能 hub”。

**数据源与隔离**：只读全部会话日志，按工作区聚合；没有项目级访问隔离，只有 DSH 实例所有者级认证（`connection.admit`，非 owner 返回 403）。缓存写到 `$DSH_HOME/storages/dsh-memory-cloud/cache.json`。日志是唯一事实源，插件不写回任何记忆。

**UI/交互**：全屏 3D 星云，两种皮肤（星云/神经元），四级 LOD（全景→星团→摘要→全文），拖拽旋转/缩放/悬停/点击展开/搜索/图例聚焦工作区；SSE 推送写入/读取活动（写入涟漪、读取内收），移动端适配；缓存按 `(path, mtime, size)` 失效，LOD 3 详情按需拉取并做 LRU。

**导入导出**：无导入导出；本质是只读可视化层。

**独特设计**：不依赖任何记忆插件，直接把“会话日志”当记忆源；实时流把“记忆正在被写/读”可视化；缓存 + 时间片让大历史不阻塞；LOD 按缩放钻取。

**局限/风险**：不是检索工具，不能替代 memory_search；只覆盖当前实例、默认 400 个会话上限；无项目隔离，owner 可见全部；没有导出；把“会话事件”当“记忆”会混入大量工具噪声（虽有过滤）。

**可借鉴点**：LOD 与视口裁剪、磁盘投影缓存适合大规模可视化；SSE 活动流让“记忆在工作”可感知；关联边带 kind/共享词，比只画线更有信息。

证据文件：`index.js`、`client.js`、`nebula.js`、`black-hole.js`、`cordis.patch.yml`、`README.md`。

## 四、横向结论

**检索质量**：单纯 BM25 只能解决“同词命中”。recall-rebuild 的实测（自报 recall@5 0%→70%）说明，中文场景的关键不是换分词器，而是**应用层切词 + 多路召回 + RRF + 语义精排**；hub 的 BM25 + 类型/时效/项目加权是“少而稳”的另一条路；workspace-memory 的纯词法在零依赖下够用，但明确承认上限；nebula 的图扩散解决的是“字面不重合但结构相关”，与文本检索互补而非替代。字符 n-gram 是“没有 embedding 接口”时的务实折中，但不能当语义模型宣传。

**可视化**：成熟做法有三条共同点——① 默认只读，写操作回到宿主审批或设置页；② 用 side-effect-free 的数据端点 + 同源 iframe，避免 React 版本与滚动容器干扰；③ 大库必须 LOD/分页/缓存。视觉上 3D 很抓人，但 recall-rebuild 自己承认“3D 的 z 是视觉造型，不是真实语义距离”；真正提升信任的是 nebula 的“why/证据链”和 hub 的“引用/来源”，而不是点云本身。normal-memory 若要加 UI，先做“列表 + 详情 + 体检”比 3D 更划算。

**隔离与共享**：生态里有两套正交机制——**存储隔离**（workspace-memory 的 cwd 哈希、hub 的 core/scope、memsearch 的 per-project collection、engramory 的 global+project 库）和**读取时可见性**（hub 的 scope 金字塔、recall-rebuild 的 IM namespace）。normal-memory 已有 global/projects 两级与项目 60% 注入配额，缺的是“跨项目显式共享/关联”的表达：不要求像 nebula 那样建整图，至少应在检索结果里标 scope，并允许一条记忆声明 `shared` 或链接到另一个项目。

**迁移与规模**：7 个插件里真正提供导出的是 nebula（MD/JSON/单文件 HTML + sha256），hub 提供远端同步与 pending 导入，engramory 提供搬库；其余多是把 Markdown 当事实源、靠“同库共用”代替迁移。规模上，nebula 用图缓存 + 分页 + 视口裁剪，hub 用 3 万条阈值触发 FTS5，cloud 用磁盘投影缓存，workspace-memory 用不可变快照；normal-memory 目前的“每次会话冻结索引快照 + 8KB 注入”是省上下文的好设计，但检索仍是单机全量 BM25，条目上万后需要倒排/分片。

**对 dsh-normal-memory 下一版的建议（按优先级）**：
1. **多路召回 + RRF 精排**：保留现有中文二元 BM25，补“单字覆盖 + 字符 n-gram 余弦”两路，RRF(k=60) 融合后做小池精排，再加 30 天半衰期；这是零依赖、可离线、可评测的最大收益项。
2. **“为什么命中”与邻居扩展**：卡片返回 `why`（命中词/标题/标签/关联），并支持从一条记忆读它的 `aliases`/相关条目；先把“证据链”做成文本，不必先建全图。
3. **导出/导入/快照**：Markdown bundle + JSON manifest + sha256；支持按 global/项目/选中条目导出，导入时写 `inbox/` 候选而非直接覆盖。
4. **只读管理面板**：`settings.section` 做“索引/条目/体检/待审批”四块，先列表与详情，再考虑 2D 图；所有写操作走现有 approval 流程。
5. **写入预算守卫**：借鉴 engramory，在 `memory_write` 前估算索引增量，超过注入预算时拒绝“变大且超限”的写入，并提示压缩；这比事后维护更有效。

**不建议照搬**：recall-rebuild 的 18 源适配与 LLM 重建、nebula 的全图/3D、memsearch 的 Milvus 依赖，都会把 normal-memory 从“文件原生、零后台”推向高复杂度；可借鉴其方法，不复制其体量。
