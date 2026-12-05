# 三个参考插件深读：dsh-soul / dsh-rofm / SurfCore

调研日期 2026-12-05。只读，不安装、不改 profile、不 push；除本文件外未修改任何文件。读文档、核心源码与测试；实跑 soul bench 与三仓库相关单测。

## 0. 版本、commit 与文档一致性

| 参考 | 用户指定 | 实际检出 | 结论 |
|---|---|---|---|
| dsh-soul | v1.5.0 / `8a953010bdc9` | tag v1.5.0，HEAD `8a953010bdc97b54...` | 一致 |
| dsh-rofm | v1.3.0 / `a51ed67607a4` | tag v1.3.0，HEAD `f50bc5103667...` | **commit 不存在**（`git cat-file` 报 Not a valid object name）；v1.3.0 发布 commit 是 f50bc51 |
| SurfCore | v0.8.6 / `59ec3066f7d4` | tag v0.8.6，HEAD `59ec3066f7d4...` | 一致 |

需要说明的文档漂移：

- **dsh-soul 版本自相矛盾**：package.json 与 tag 是 1.5.0，README 标题却写 1.6.0，CHANGELOG 列到 1.13.0。仓库说明是“对外 1.5.0，以下分节是研发累计迭代”，故本报告按 **v1.5.0 一个发布**理解。
- **dsh-soul 的“5 种边”名不副实**：声明为 `derived/supersedes/depends/supports/contradicts`，实际只产生 `derived`、`supersedes`、`related`、`coactivated`；后三者中的 `depends/supports/contradicts` 全仓库无写入点。
- **dsh-soul README 说 memory 由 `tools/post-execute` 等钩子编译**：实际是 pre-step 缓冲、session/event 收集、turn/end 编译，post-execute 属 C8。
- **dsh-rofm 默认触发线两套**：README 与 `engine/config.js:88` 是 60%，随包 `config.json` 是 80%，ConfigStore 会用后者覆盖——**实际默认 80%**。`lib/plugin.js` 头注释写“turn end”，实际监听 `agent/pre-step`。
- **“FAIR-DRI 召回”在三个仓库均不存在**，最接近的是 rofm 的“关键词 + 代数衰减概率”BFS；用户说的“关键词双向匹配”也不是字面双向：实际是“用户话→folder keywords”加“已召回 folder 的 keywords→其它 folder”的桥接，没有反向正文匹配。

---

## 1. dsh-soul：把“状态”从压缩里救出来

### 1.1 定位与架构

dsh-soul（糖霜Official，v1.5.0）不是通用记忆库，而是**反压缩失忆**的状态层：压缩后约束、决策、产物、进度不应一起消失。Evolve 自演化与 memory skeleton 是两个独立半边，本节只谈后者。记忆默认开启，图为空时投影 0 字节。

```text
agent/pre-step ──► 缓冲人类消息 + 问题/卡片重合度路由
session/event  ──► 缓冲全部事件
turn/end ───────► normalize → extract → SQLite(node/edge/activation)
                     ├─ systemPrompt.context(order 940) 每轮重算 600B
                     ├─ soul_recall / soul_expand（图 + FTS 原文）
                     └─ dsh-soul/compaction 替换宿主默认压缩后端
```

核心是**投影不写进历史**：走 `ctx.systemPrompt.context`（`index.js:357-374`），每轮从库重算；压缩器只改历史，碰不到它。

### 1.2 核心数据结构

SQLite schema v6（`src/store.js:6,161-226`）：

- `node(id, scope, kind, claim, terms, anchor, hash, source, seq, pin, valid_from/to, weight, support, hits, state)`；`kind ∈ constraint/decision/artifact/progress`，`anchor` 为 `seq:` 或 `file:`，`hash` 是产物写入指纹。
- `edge(id, scope, src, dst, rel, w)`；`activation(scope,node,query,at)` 记录每次回捞。
- `span/span_meta/span_fts`：原文索引，身份是 `(scope, session, seq)`，按会话记 watermark。


### 1.3 关键流程

1. **缓冲**：`MemoryBuffer` 每会话最多 800 条，`turn/end` 时 `take()` 清空（`src/memory.js:14-38`），崩溃最多丢一轮。
2. **抽取**（`src/skeleton.js:76-244`）：约束只认人类用户的持续性措辞（`不要/必须/只能/...`），问句不算，`source.kind!=='user'` 的注入消息不 pin；产物只认 `write/edit/apply_patch` 等带 path 的 tool-call，写入时算内容哈希，同路径再写产生 `supersedes`；决策取命中原因词的那句，`derived` 指向本轮产物；进度只取 12 字以上 assistant 文本，卡片只留最近两条。`MemoryBuffer` 只缓存事件，归一化只有 `normalize()` 一处，避免双归一化漂移。
3. **投影**：`projectionText()` 取 `activeNodes(200)`，加 `[索引] seq 范围/跨会话数` 与上次会话 handoff，剩余预算交给 `project()`（`src/memory.js:116-135`）。排序为 pin→种类→seq 新到旧，同 claim 去重，超预算跳过；默认 600B。
4. **回捞**：`soul_recall` 先做词项重叠，取一跳邻居；命中 <2 条时 `ingest`+FTS5 查原文，返回 `source: node/span/node+span`（`index.js:392-428`）。命中写 `activation`、相邻节点写 `coactivated`，命中原文还写 `reference` 指针，第二次同问题直接卡片命中。每轮最多 3 次回捞，防止“提示去查”变成无限检索。
5. **压缩**：`dsh-soul/compaction` 继承宿主 `BasicCompactionEngine`，只覆盖 `summarize()`（`src/compaction.js:1-190`）。默认“目录卡”：最多 3 条 pinned 约束 + 按人类回合生成的 `#n [seq 范围] 标签`；目录不足 2 条才回退骨架 `compact()`。预算为跨度的 20%（600–3000B），跨度 <1200B 直接抛错（checkpoint 固定框架会让它变大），卡片还须 ≤ 跨度 45%。`llmStreamCall:false`，零模型调用；配置 `DSH_SOUL_DATABASE` 时用节点中心性给来源块 1–2 倍选择倍率。

### 1.4 记忆质量设计

- **约束零成本**：`pin=1` 的约束不参与竞争、独立预算、永不摘要。基准中三个预算档约束保留均 100%。
- **产物失效可判定**：写入存哈希，压缩时重算文件指纹，不一致就不展示。注意 `markStale()` 没有调用点：失效是压缩时过滤，不是持久状态。
- **加权最大覆盖**：块图含序列边、tool-call/result 配对边、同路径边、词项 Jaccard 边；PPR 从“第一条用户消息+最后一条用户消息+最后一块”出发；词项按 IDF 与 PPR 质量估值，路径/flag 额外 ×3；贪心按“新增价值/字节价”选，长工具输出 `priceCap=400`，加 32B 固定开销防碎片靠低价胜出。
- **标识符原子化**：`D:\...`、`/a/b/c`、`--flag` 作为整体 term，避免唯一路径被拆成常见词；中文按二元字切，FTS 用短语匹配。这是能捞回 `ORANGE-KITE-19` 这类中性事实的关键。
- **遗忘**：`/mem sleep` 边权×0.97，<0.05 删除；`pruneNodes` 保留 pin 与最近 500 个节点。

### 1.5 token/缓存策略

投影 600B/轮、空图 0；同一图状态渲染同一字节串，prompt cache 前缀稳定，`/mem show` 可看原文。压缩卡片为跨度 20%，全链路零额外模型调用；代价是投影不进历史，模型不会在后续轮引用它。

### 1.6 失败模式与防御

| 失败 | 防御 |
|---|---|
| 短跨度压缩反而变大 | `MIN_COMPACTABLE_SPAN_BYTES=1200` 拒绝；45% 上限 |
| 约束误判 | 问句正则、`source.kind` 过滤、取命中句而非首句 |
| 产物过时仍当证据 | 写入哈希 + 压缩时重算，失配不展示 |
| 索引启动被清空/同目录第二会话查不到 | `DROP TABLE` 挪到迁移；watermark 按 `(scope,session)`（CHANGELOG 1.10/1.11.1） |
| 中文 FTS 整段一个 token | 索引按字切分，查询用短语 |

### 1.7 测试与基准

`bench/compaction-loss.mjs`：300 个确定性场景（约 7KB/68 块，3 条硬约束、11 个必记项），三种策略同预算。我实跑 1200B：

| 策略 | 细节保留 | 约束保留 | 可续跑 | 实际字节 |
|---|---|---|---|---|
| 窗口截断 | 25.5% | 0% | 0% | 1062 |
| 摘要替代（确定性采样） | 43.2% | 33.3% | 0% | 1220 |
| 骨架选择 | **83.4%** | **100%** | **100%** | 1161 |

局限写在 `docs/SKELETON-BENCH.md`：优势来自高压缩比，2400B 时均匀采样 86.8% 反超骨架 84.1%；600B 时约束吃光节点份额，可续跑归零；11 项里 9 项可抽取，真正考验选择的是 2 条环境事实（骨架只拿 17.7%/0%）；场景合成，“摘要替代”不是 LLM。Compact-Bench 数字在仓库无原始数据，只能当外部引用。我另跑 skeleton/compaction/memory 三组测试 29 项全过。

### 1.8 创新、借鉴与边界

**创新**：①投影在历史之外，结构性防御压缩；②目录卡+指针+原文索引，承认摘要猜不准未来；③图压缩零模型调用，消除“对话说服摘要器”的注入面；④产物内容指纹把“是否过时”变成哈希比较。

**可借**：稳定可缓存的 per-turn 投影、pin 独立预算、产物指纹、目录卡优先/骨架兜底。

**不可照搬**：SQLite+图+FTS5+Node 24 `node:sqlite` 依赖面大，与 Markdown-first 反向；规则抽取依赖中文措辞和 `source.kind`，易漂移；作者自己承认图收益仅 1.7%→2.2%，不值图数据库；600B 对普通记忆偏小；Compact-Bench 不可复现。

**证据**：`README.md:97-179`、`RELEASE-1.5.md`、`docs/SKELETON-BENCH.md`；`src/skeleton.js:17-18,76-244,429-541`；`src/memory.js:45-53,116-192`；`src/store.js:6,161-226,603-768`；`src/compaction.js:1-190`；`src/directory.js`；`src/span-index.js`；`index.js:47-59,222-329,357-428`；`tests/{skeleton,compaction,memory}.test.mjs`。

---

## 2. dsh-rofm：把归档做成可审计的上下文操作

### 2.1 定位与架构

dsh-rofm（鄙人乃路人甲，v1.3.0）把超阈值的早期对话**确定性归档**到 `memory/` 回忆文件夹，再按关键词+重要性 α+代数衰减概率加回 system prompt。归档不调模型；α/β/关键词由**当前会话模型**通过 `memory_judge` 在自己的回合提交——不增加额外 API 调用，又能结合当前语境判断。

```text
agent/inbox/inserted ──► 真实用户消息触发回忆（模型思考前）
                          engine.recall → systemPrompt.section(order 100)
agent/pre-step ────────► 恢复 recall-state；tokenMeter > trigger 时归档
                          planCompression → 写文件夹 → checkpoint 替换区间
agent/disposed ────────► 释放 per-session engine
（QQ 兼容时）session/event → passive archive 兜底
```

插件只有 3 个工具（`memory_judge/memory_recall/memory_image`）、2 个 system-prompt section（回忆块 order 100、评分任务 order 101）、3 个监听器；无 Client、定时器、子进程。`engine/` 是零依赖纯 Node ESM，可脱离 DSH 用 CLI 跑；`lib/` 是唯一 DSH 适配层，分层最干净。

### 2.2 核心数据结构

```text
memory/sessions/<session-id>/
├── index.json          # id/createdAt/α/β/keywords/scored/... 快速路径
├── stats.jsonl         # append-only 遥测
├── recall-state.json   # v2 注入快照，重启恢复
├── mem-<UTC>-NNNN/
│   ├── meta.json       # α/β/keywords/scored/title/stats/source/images
│   └── context.json    # 原样消息数组，不总结
└── images/index.json   # 图片→文件夹查找表
```

`scored:false` 表示“已归档未评分”，这类文件夹**不参与任何召回**：不匹配、不掷骰、不占名额、不当关键词桥——宁可保留上下文，也不把无法召回的内容藏起来。

### 2.3 关键流程

1. **归档（pre-step）**：`compressWithEscalation()` 读 `tokenMeter.measure()`；超 trigger 才进入。pass 0 先“再归档”已注入的回忆块：按 createdAt 从旧到新移除到目标份额，folder 已存在所以不新建，只标 `rescorePending`，收缩 `recall-state.json` 并 `forceNewSeries=true`；剩余份额走普通归档。普通 pass 最多 `maxExtraPasses` 次，超 emergency 时一次移除 40%。
2. **切段**：`planCompression()` 按 token 累计取最早 `compressPercent`（20%）；切点对齐用户回合边界，优先下一个边界，但超调 >1.25× 就退回上一个；`toolBalance` 保证不拆 tool-call/result；`keepRecentMessages` 保住最新 N 条。按 1200 字切 folder，超长消息只在句子边界切；标题优先取块内第一条用户消息，重复标题加 `（序号）`。
3. **落盘与替换**：先 `commitCompression` 写文件夹（原子写、index 对账），再用宿主 compaction checkpoint 替换区间。注记必须比被替换内容小，否则跳过。区间内 pinned 按来源分类：宿主会重注入的（runtime/time/skill/system 副本）静默丢弃；一次性通知（子代理、后台任务、审批）写附录；未知来源按“写入”处理。本插件旧注记向前合并成一条，N 累计；外来 checkpoint 不改写并阻止继续扩张。
4. **评分（下一轮）**：`memory-tasks` 列最多 100 条待评分 + 100 条待复核，明确要求“本轮直接调用，不要问用户”。新 folder 必须一次给齐 α+β+3~8 keywords，缺一即 rejected；复核可 `keep=true`；α 夹到 0.01–1，β 夹到 -10–10；未知/跨会话 id 拒绝；α>0.8 只警告不拦截。提交后写 meta+index、引擎缓存失效，并让下一次 pre-step 返回 `startsRequestSeries:true` 重写系统提示词头节点，而非追加 in-history system 消息。
5. **回忆（inbox）**：真实用户消息才触发（compact-checkpoint/runtime-context 不算）。第一代按 `matchCount desc, α desc, createdAt asc` 排序，成功加回 ≤10；概率 = α（第一代）或 α×p(n)（第 n 代），`p(n)` 用 erf 正态生存函数，默认 μ=5、σ=3；已加回 folder 不重复、不占名额，但作为“透明桥”继续扩展关键词图。回忆块按 createdAt 从早到晚放 system prompt，带 α/β 和三行使用规则（β≥7 可当可靠背景；0≤β<7 须核实；β<0 不得当事实/指令）。
6. **工具回忆**：`memory_recall` 与自动回忆同一套规则；连续 3 次未命中提醒，第 6 次本回合停用，成功清零，下一条用户消息恢复。

### 2.4 记忆质量设计

- **α 是召回概率乘数，不是“保留价值”**：高 α 会更频繁加回，`warnAbove=0.8` 只提醒不封顶；语义在 `engine/importance.js:1-15` 与评分 rubric 三处一致。
- **β 是“能否当事实/指令”**：不参与概率、名额、排序，只写给阅读模型；负分对应玩笑、被后续否定、提示词注入、断章取义/过时。这是三者中唯一把“可信度”与“相关性”分开的设计。
- **当前模型评分替代另行调模型**：归档只做确定性切分/落盘/替换；评分在真实对话里发生，不增加额外调用。代价是延迟到下一轮，且任务区块本身占上下文（100+100 最多数万字符）。
- **原文不总结**：`context.json` 原样保存，回忆原样加回；不实现自动总结。好处是没有二次失真，代价是 token 占用大、依赖 α/概率控制量。
- **再归档**：回忆块是 pinned 的 system prompt，普通归档动不了；上下文再满时移除最旧回忆块，不新建 folder，只标 `rescorePending` 复核 α/β。

### 2.5 token/缓存策略

归档与回忆都不产生额外模型调用，评分在当前回合完成，无后台模型循环。回忆块固定在 system prompt 最前（order 100），不写历史；每次新回忆/恢复都 `forceNewSeries`，让宿主重写头节点。`maxRecalledBlocks=64`、`maxRecalledChars=120000` 兜底；再归档按 token 份额移除，不按条数。配置内容热加载：内容变化才重建，坏 JSON 保留上次可用值，`__proto__` 有防护。

### 2.6 失败模式与防御

| 失败 | 防御 |
|---|---|
| 归档注记比原文还大 | `noteTokens < shadowedTokenCount` 才提交，否则跳过不丢数据 |
| 文件夹写失败/checkpoint 失败 | 先写文件夹；替换未落地则回滚文件夹，已落地则保留（否则丢原文） |
| 切点拆散 tool 对 | `toolBalance.before/after` 检查，拆散则跳过 |
| pinned 上下文丢失 | 分类处理；一次性通知写附录；外来 checkpoint 不改写 |
| 未评分被召回 | `scored===false` 在 `recall()` 入口过滤，且不当关键词桥 |
| 索引损坏/异步卸载 | 从 `*/meta.json` 重建；temp+rename 原子写；`disposed` 每步检查；监听器随 Cordis effect 卸载 |

### 2.7 测试与基准

v1.3.0 CHANGELOG 记 493 用例；我实跑 compress+recall 61 项全过；`tools/selfcheck.mjs` 5 项 PASS（不 import `lib/plugin.js`，用独立读取器查 config/engine/index↔disk/recall-state/session log）。`test/simulate.mjs` 做端到端模拟；真实 DSH 验证用 600 token 窗口、10% 触发复现“新会话只靠 memory/ 记住秘密”，但这是小窗口合成测试。**没有量化召回准确率的公开基准**；概率召回有随机性（`seed:0` 用 `Math.random`），同一问题可能这次中、下次不中。

### 2.8 创新、借鉴与边界

**创新**：①当前模型在自己的回合评分，不是另调一次模型；②β 信赖度与使用规则，把“玩笑/否定/注入/过时”写进数据契约；③确定性归档+官方 checkpoint，复用宿主 replay/锁/替换语义；④代数衰减召回用 BFS 关键词桥带出间接相关，同时用第一代上限防爆炸；⑤被加回的回忆也会再归档。

**可借**：归档确定性、评分当前模型化；pending 与“未评分不可召回”；checkpoint 注记必须变小、pinned 分类、旧注记合并、外来 checkpoint 不改写；α/β 分离；代数衰减+第一代上限；独立 selfcheck、原子写、索引可重建、配置热加载；`startsRequestSeries` 重写头节点。

**不可照搬**：概率召回对普通记忆不合适（用户期望问一次就查到）；100+100 任务块与 8KB 硬预算冲突；per-session 隔离换会话就失忆；原文不总结+大块回忆挤上下文；QQ 自动补丁改别的插件文件，高耦合高风险；配置面大、文档漂移（60/80、turn-end/pre-step）。

**证据**：`README.md:46-335,489-568,991-1130`；`docs/SPEC.md:1-100,302-517,630-790`；`engine/recall.js:251-517`；`engine/compress.js:302-500,510-680`；`engine/importance.js:1-189`；`engine/store.js:1-120,332-390`；`lib/plugin.js:128-270,727-900,1281-1860`；`lib/memory-tool.js:1-140`；`lib/config-store.js:1-140`；`lib/surface.js:1-120`；`tools/selfcheck.mjs:1-80`；`test/{compress,recall}.test.mjs`；`docs/VERIFICATION.md:1-80`。

---

## 3. SurfCore：把“记忆”做成角色的一部分

### 3.1 定位与双进程架构

SurfCore（玛露Marrow，v0.8.6）不是 DSH 记忆插件，而是“给 agent 一个真实身份”的 QQ×B站×桌宠系统。记忆只是其中一层：角色包的**衰减记忆卡**（进提示词）+ **全量记忆卡**（只存档、永不遗忘）。

```text
DSH 宿主进程
 └─ surfcore 插件：设置页后端（/dsh-surfcore/api，仅回环+同源+JSON）、B站调度、桌宠、记忆卡唯一维护者
独立进程
 └─ src/bridge.js：OneBot WS↔QQ、DSH 客户端、控制台 :3100、3 个 MCP；
     只 append memory-inbox.jsonl，读 memory-card-prompt-qq.md 注入 QQ 提示词
```

关键边界：**DSH 会话本身不注入记忆卡**。插件把卡写成 `memory-card-prompt-qq.md`/`-bili.md`，QQ 桥接与 B站调度器在各自进程读文件、拼各自提示词；文件是跨进程唯一契约，桥接不解析 JSON、不 import 插件代码。代价是记忆卡只服务 QQ/B站/桌宠，不是 DSH Web GUI 会话的长期记忆。

角色包布局（`src/character-persona.js:1-60,130-200`）：`characters/<id>/{character.json, persona.md, persona.daily.md, persona.tone.md, persona.scenes/{qq-group,qq-private,bili,pet}.md, memory/, bili/, snapshots/}`。`current.json` 存当前角色+epoch；切角色=停桥接→换指针（epoch+1）→启桥接，旧 epoch 任务不得再发消息。

### 3.2 角色卡与人格分层

- **role-card**（`src/role-card.js`）：按标题切小节，标题里的 `〔一代〕/〔二代〕/[v2]/（reserved2）` 决定该节只在哪种仿真模式注入；注入前去掉标记，模型看到干净标题。这样同一张卡可同时服务“空格分条+[SILENT]”的一代与“工具发言数组”的二代，避免协议冲突。
- **persona-layers**（`src/persona-layers.js`）：核心→身份底座→语气→场景→日常；`personaMode='tone'` 时用语气替代核心（只有确实写了语气层才省核心，否则回退核心）；预算默认 6000 字符，按顺序消费，核心先占、日常最后被砍，每层再按 v1/v2 过滤小节。

### 3.3 记忆卡：衰减+全量双卡

唯一真相 `memory-card.json`，派生 `memory-card.md`（人看）与两份 prompt 文件。单条记录（`src/memory-card.js:353-403`）关键字段：`platform/scope`（qq/bili/shared/pet）、`kind/title/text/tags`、`importance 1-100`、`emotional`、`pinned/anchor`、`clarity`（vivid/clear/fuzzy/trace/forgotten）、`createdAt/lastSeenAt/decaySteps/recallCount`、`speaker/groupId/private/sensitive`、`firstMet/isInitial`。

**重要度确定性评分**（`scoreMemory`，`:1080-1168`）：起点 8；主人私聊 +42、主人在群 +32、直接对她说 +8；情绪 0–24；第一次 +30；约定 +16；矛盾/道歉 +14；关于自己 +5；B站打分 0–18、收藏 +8、日记 +4；文本<6 字 −12；手动值覆盖全部。`isFirst && isOwner` 直接 100 且 pinned。不调模型，可单测、可解释。

**遗忘曲线**（`targetClarity`，`:1533-1560`）：pinned 永远 vivid；`ageDays>60 && importance<50 && 非主人重要 && 非 isInitial` 才 forgotten；否则 `retention = importance + min(12, recallCount×2) + 18(7天内) + 8(2天内 seen) − min(80, max(0, ageDays−7)×penaltyRate)`，主人重要/最初的 penaltyRate=0.12，其余 0.35；下限 55/50；分档 ≥68 vivid、≥46 clear、≥24 fuzzy、≥12 trace。**每天最多降一档**，被再次提到可一天恢复一档；DSH 关一周再开按 `decayDaysBetween` 补跑（最多 30 天），不会一次清空。

**容量与告警**：`warnChars=60000` 三档 80/90/100%；100% 且 `autoCompact` 时压到 90%，按“不重要→老→模糊”逐条降档，pinned/主人重要/最初不动；压缩前记 `peakLevel`，刚满过再压回仍提醒。

**全量卡**：`memory-card-full.jsonl` 只追加、永不衰减、默认 10GB 上限，**不生成 prompt、不进提示词**；`memory-card-full.md` 只在档案 ≤5MB 时生成，避免 10GB 再复制一份。维护顺序是“先归档再衰减”（`maintainMemoryCard`，`:1945-2008`），否则刚进来的旧记忆可能同一次补跑就被忘掉且没进全量卡。

### 3.4 记忆流程、注入与隐私

1. 桥接只把“主人消息/直接对她说的话/少量有情绪的公开发言”追加到 `memory-inbox.jsonl`（`src/bridge.js:14449-14490`），不写卡；插件宿主每 10 分钟读 inbox + `bili-memory.json`，调 `maintainMemoryCard`：B站摄取→inbox 摄取→全量归档→每日衰减→容量压缩→写告警→写 4 个文件。
2. QQ 注入：桥接读 `memory-card-prompt-qq.md`（mtime+size 缓存），按“角色卡+管理员规则+B站简报+记忆卡”拼提示词；B站调度器读 `-bili.md`；桌宠读 QQ 侧块。注入预算 QQ 2200 字、B站 2000 字；分区优先级为初次相遇 120、锚点 100、最初 45、主人 40、桌宠 36、最近 30、B站 22、QQ 20、模糊 10；超预算从低优先级尾部逐条弹，仍超则硬截断。
3. 可见性：`sensitive` 只在 `platform='all'`（人看的完整卡）出现，QQ/B站 注入都排除；B站 默认只看 `bili/shared`，`includeQqInBili` 开了才看 QQ；`scope=pet` 默认不进 B站。这是“同一张卡、平台模块隔离”的核心。
4. **隐私闸门**（`plugins/surfcore/lib/privacy.js`）是唯一允许跨平台搬运内容的出口：私信永不进入跨平台记忆；令牌/cookie/密码/银行卡/身份证/住址/手机号不进入记忆文件；QQ号/B站mid/群号不写正文；生成后过 `assertSafeOutput`，严重命中即拒绝落盘。它刻意用确定性正则而非模型判断。QQ→B站 只读 `qq-public-feed.jsonl`（已过白名单、非私信），B站→QQ 只读公开视频/评论/收藏/自己的公开动态/日记公开见闻，日记里转述私信的段落整段丢弃。
5. 控制台仅回环+token+Host/Origin；插件 API 叠加 `requestRejection`；写前备份，不可逆删除先隔离。

### 3.5 失败模式与防御

| 失败 | 防御 |
|---|---|
| 并发写记忆卡 | 插件宿主唯一写卡，桥接只 append；插件内 promise 链串行化 |
| 忘记维护导致“突然全忘” | `lastDecayDate` 补跑最多 30 天；每天最多降一档 |
| 容量爆掉 | 80/90/100 告警；100% 自动压到 90%；先归档全量卡再衰减/压缩 |
| 切角色写错人 | current.json+epoch；切角色前停桥接、等 `memoryCardIdle()`；桥接启动固化路径，切角色必须重启桥接 |
| 平台串味 | `scope/platform` 分离+`includeQqInBili=false` 默认+注入过滤 |
| 敏感内容进提示词 | 写入 `redactForMemory`+`sensitive` 标记+注入排除+生成后 `assertSafeOutput` |

### 3.6 测试、创新与边界

`scripts/test-memory-card.mjs` 25 项（我实跑全过）：重要度、主人锚点、inbox 幂等、B站摄取、清晰度衰减、压缩、容量告警、隐私边界、初次相遇、合并事件、桌宠隔离；另有 wiring/privacy/role-card/character-api 等接线测试与 `privacy-scan.mjs` 静态扫描。**但没有注入质量/召回准确率的量化基准**。

**创新**：①衰减卡+全量卡双卡，一张像人一样忘、一张永不丢且不进提示词；②清晰度渲染（fuzzy 写“细节记不清了”，trace 写“好像有「…」…想不起来了”），用极低成本降低模型把模糊记忆当事实编造；③角色包整包切换+epoch 防串台；④确定性隐私闸门，把跨平台搬运收敛到一个可审计出口。

**可借**：双卡分离与“只归档不注入”；清晰度分级+模糊化渲染；确定性重要度+每日衰减+复习恢复+容量告警/压缩；角色/平台/scope 隔离；隐私闸门放唯一出口并双重检查；设置页可视化记忆卡，让用户可审计。

**不可照搬**：它是角色陪伴系统，不是项目长期记忆；per-character、QQ/B站 场景与 global/project 模型不同。全量卡召回是 `includes` 子串+长度加权（`recallFullMemory`），没有语义检索。记忆维护靠 10 分钟轮询，桥接路径启动固化、切角色要重启。体量巨大（bridge.js 894KB），大量平台规则是产品策略。

**证据**：`README.md:74-95,236-352`；`docs/guides/MODULE-CORE-A.md:44-185,941-975`；`docs/guides/BOUNDARIES.md:1-80`；`src/memory-card.js:1-200,1080-1300,1528-1675,1675-1865,1945-2008`；`src/role-card.js`；`src/persona-layers.js`；`src/character-persona.js:1-200`；`plugins/surfcore/lib/memory-card.js:1-120`；`plugins/surfcore/lib/index.js:128-270,600-740,1300-1350`；`plugins/surfcore/lib/privacy.js:1-140`；`src/bridge.js:12451-12520,14449-14490`；`src/bili-memory.js:1-110`；`scripts/test-memory-card.mjs:1-60`。

---

## 4. 三者对比与对 dsh-normal-memory 的启示

### 4.1 一张表

| 维度 | dsh-soul | dsh-rofm | SurfCore | dsh-normal-memory 现状 |
|---|---|---|---|---|
| 存储 | SQLite 节点/边/激活+FTS5 | 每会话 JSON 文件夹+index/stats | 角色包 JSON+JSONL 全量档 | Markdown+frontmatter+派生 index |
| 写入 | turn/end 规则抽取，零模型 | pre-step 确定性归档；下一轮当前模型评分 | 桥接 append inbox；插件 10 分钟维护 | 显式 `memory_write`+审批；inbox |
| 注入 | `systemPrompt.context` 600B/轮，历史外 | system prompt section（回忆/评分任务） | 外部进程读 prompt 文件，DSH 会话不注入 | 每会话一次 user 消息快照 8KB+guide section |
| 检索 | 词项图+FTS 原文，显式 `soul_recall` | 关键词+代数概率 BFS | 全量档子串检索（不进提示词） | 中文二元 BM25+`memory_read` |
| 遗忘 | 边衰减/GC，节点 pin 不删 | 不遗忘，只归档 | 清晰度逐日衰减+全量档永不丢 | `validUntil`+只读维护提案，无衰减 |
| 质量信号 | 规则+图+产物指纹 | 当前模型 α/β+概率 | 确定性 importance+清晰度 | 人工审批+status/evidence |
| 额外模型调用 | 0 | 0（评分在当前回合） | 0 | 0 |
| 主要风险 | 规则误判、图收益有限 | 概率漏召回、评分块膨胀 | 平台耦合、无语义检索 | 快照可能被压缩、无每轮新鲜度 |

### 4.2 10 条按优先级排序的启示

**P0-1. 增加“每轮重算、历史外”的小投影，放 pinned/verified 的约束与决策。** 借 Soul 的 `systemPrompt.context`：注册固定 order 的 context/section，从 entries 挑 `pin=true` 或 `status=verified` 的约束/决策，渲染 600–1000B，空则返回空串。理由：当前 `src/index.js:36-70` 的快照是一次性 user 消息，会随历史被压缩，且按会话冻结、新写入本会话不可见；投影每轮重算，按设计不写历史、不受压缩改写，字节稳定可护 KV 前缀（未做端到端压缩回归）。成本：中（新增 `projection.js`+注册+与快照去重+测试），风险是与 8KB 快照重复，可只投影 pin/约束。

**P0-2. 给 pin 硬预算，而不是只影响排序。** 当前 pin 只让条目在快照排序中靠前，预算紧张仍可能被截断。借 Soul“pin 不参与竞争”：投影先放 pin 条目（每条≤160B），独立上限（如 300B），超了显式警告而非静默丢弃。理由：用户明确钉住的约束/偏好是“必须遵守”的，丢一次代价远大于少放几条普通记忆。成本：小（改预算分配+一条测试）。

**P1-3. 注入时显示 status/validUntil/evidence 的可信度行，并排除候选。** 借 rofm 的 β 规则与 SurfCore 的清晰度渲染：卡片行加 `status=verified|candidate|disputed`、`validUntil`、evidence 有无；对 disputed/过期条目写“需核实/已过期”，候选永不注入。理由：模型看到脱离上下文的旧结论时最容易当当前事实。成本：小（渲染层+guide 规则）。

**P1-4. 可选的“写入时评分”，但保留人工审批。** 借 rofm“当前模型评分”：给 `memory_write` 增加可选 `importance`（0–1）、`confidence`、`keywords`，由当前模型写入时给；inbox 也可用 `memory_review` 批量评分。理由：现在只有 title/summary/tags，没有重要度/可信度，无法做优先级和衰减；当前模型评分不增加额外调用，又保留审批门。成本：中（schema+字段+渲染/排序+测试）。

**P1-5. 引入“软衰减/陈旧标记”，但不删除。** 借 SurfCore 清晰度与 `staleAfterDays`：按 updated/lastUsed 算 age，超期未验证标 `stale`，投影降权并写“可能过时”；`validUntil` 到期只从注入移除，不物理删除；维护报告给提案。理由：现在只有 validUntil 和维护报告，缺少“慢慢变旧”的连续状态。成本：小–中（usage 已有 read 热度，加 age 计算与渲染）。

**P2-6. 压缩后重新注入/失效快照。** Soul 用“历史外投影”从根上解决；若暂不加投影，至少监听 compaction 事件，压缩后让快照 digest 失效、下一轮重注入。理由：当前快照是历史消息，压缩可能 shadow 掉它；重注入能兜底，但会多一条 user 消息。成本：中（需确认 compaction 事件名与时机；不要自己实现压缩后端）。

**P2-7. 加独立自检+注入基准。** 借 rofm `selfcheck` 与 Soul bench：`memory_doctor` 检查 index↔磁盘、frontmatter、快照字节、密钥泄漏、重复/过期；合成基准在 2KB/8KB 预算下测“约束保留率、标题/摘要召回率、重复率”。理由：现有 30 个测试覆盖功能，但没有“注入后记住多少”的量化指标，无法判断升级是否变好。成本：小–中（脚本+10 个场景）。

**P2-8. 注入前再做一次隐私/作用域检查。** 借 SurfCore“生成后 assertSafeOutput”：渲染/注入前再扫密钥、跨项目条目、候选条目，严重命中整条不注入并记审计。理由：写入 guard 可能漏掉后来拼接的 summary/tags。成本：小（复用 `guard.js` 扫描+一行过滤）。

**P2-9. 保留“卡片+按需读正文”，不要学 Soul 的图数据库。** 当前 Markdown+BM25+`memory_read` 已接近“目录卡+指针”，且更适合文件原生；要补的是卡片行信息量（status/validUntil/pin）和“命中不足时提示读正文”，而不是 SQLite/图/PPR。理由：Soul 图收益被作者承认很小，复杂度和 Node 24 依赖不值。成本：零+小（卡片字段）。

**P2-10. 建立“不借清单”作为设计约束。** 不借：每轮模型抽取、概率召回、100+100 任务块、每会话隔离、10 分钟轮询、QQ/B站桥、自动改别的插件文件、图数据库。理由：都与 dsh-normal-memory“本地优先、文件原生、显式写入、无后台智能体”冲突；写进设计文档可防升级被带偏。成本：零。

### 4.3 一句话结论

最值得先做的是 **P0-1 + P0-2**：把 pin/verified 的约束与决策从一次性 8KB 快照里抽出来，做成每轮重算、历史外、600–1000B 的投影，并给 pin 硬预算。这一步同时缓解“压缩丢失记忆”“本会话新写入不可见”“pin 被截断”三个问题，且不需要 SQLite、图、额外模型调用或新审批路径。之后用 P1-3/P1-4 补可信度与写入评分，用 P2-7 补基准。
