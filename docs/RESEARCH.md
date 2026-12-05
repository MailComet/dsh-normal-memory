# DSH 记忆插件调研（2026-12-05）

本次调研覆盖 **24 个** DSH 记忆插件：用户指定的 3 个参考实现 + 插件目录 `memory` 分类中 21 个有代表性的实现。所有事实来自 npm tarball / GitHub 仓库的实际代码与 README；每份分报告列了证据文件。完整分报告：

- [`01-reference-plugins.md`](research/01-reference-plugins.md)
- [`02-memory-engines.md`](research/02-memory-engines.md)
- [`03-injection-governance.md`](research/03-injection-governance.md)
- [`04-retrieval-ux-ecosystem.md`](research/04-retrieval-ux-ecosystem.md)

## 1. 总览

| # | 插件 | 调研版本 | 作者/仓库 | 存储 | 召回/注入 | 最值得看的设计 |
|---|---|---|---|---|---|---|
| 1 | dsh-soul | 1.5.0 | 糖霜Official / icyaaaww/dsh-soul | SQLite 节点图 + 原文 span | 每轮 600B 图投影（历史外）+ `soul_recall` | 投影不进历史，按设计不受压缩改写；确定性抽取；pin 独立预算 |
| 2 | dsh-rofm | 1.3.0 | 鄙人乃路人甲 / wall1234567/dsh-rofm | `memory/` 回忆文件夹 | pre-step 压力归档 + 关键词/α 概率召回 | 归档不调模型；评分由当前模型提交；零依赖 engine |
| 3 | SurfCore | 0.8.6 | 玛露Marrow / Mieksido/surfcore | JSON 记忆卡 + Markdown 渲染 | 平台提示词注入（QQ/B站） | 清晰度阶梯、复习效应、永久锚点、隐私闸门 |
| 4 | dsh-mnemon | 0.5.60 | omdsh-dev/dsh-mnemon | JSON/Markdown + Provider | Source×Strategy 每轮 View；16 工具 | Source/Strategy 分层、按轮冻结配额、回合记忆条 |
| 5 | @modusensus/dsh-mneme | 0.18.0 | slow-stack/mneme | SQLite + Markdown 镜像 | FTS5/BM25/向量/实体图四路融合 | autoDream 决策清单、校验后应用、可回放审计 |
| 6 | meow-memory | 0.33.6 | Phant0Meow/dsh-meow-memory | SQLite 七层 + 会话 JSON | BM25×新近×重要性，每消息 top-2 | 首轮快照 + 逐消息命中块 |
| 7 | sage-mem | 2.33.4 | gezi-wen/sage-mem | Markdown + 状态 JSON | 摘要粗排 → 正文段落 BM25 | 段落级注入带行号，预算感知 |
| 8 | @tr1v3r/dsh-ltm | 0.3.6 | tr1v3r/dsh-ltm | SQLite FTS5 | CJK 单字+双字 + 字符 n-gram 余弦 | BM25 0.6 / 余弦 0.4 的轻量混合 |
| 9 | dsh-memory-tiers | 1.3.1 | 1129742588/dsh-memory-tiers | 分层 JSON + 向量 | 关键词 + 向量 + 时间/重要性 | 分层预算 + 可选 LLM 重排 |
| 10 | dsh-memory-layers | 1.2.1 | mllun/dsh-memory-layers | Markdown + usage.json | 子串 + CJK 二元组，不自动注入 | 命中/权重/新近；使用度衰减 |
| 11 | dsh-hermes-memory | 2.1.0 | isheng-eqi/dsh-hermes-memory | DSH JSON KvUnit 双库 | pre-step 首步快照，每会话一次 | 双库硬上限、审批队列、行版本、40 条内容扫描 |
| 12 | dsh-memory-delta | 1.3.4 | lpf20200901/dsh-memory-delta | Markdown 目录 | pre-step 差分消息，无变化零注入 | baseline/added/changed/removed + 侧车基线 |
| 13 | dsh-native-memory | 0.2.0 | highland0971/dsh-native-memory | storage-domain JSON | `systemPrompt.section` 工作区档案 | 原生接缝 + `(sessionId,seq)` 引证 + 审批门 |
| 14 | dsh-codex-memory | 1.1.0 | rocco623/dsh-codex-memory | SQLite + `memory_summary.md` | section 注入摘要 | 两阶段抽取 + Git baseline diff + 事务租约 |
| 15 | dsh-waystone | 0.1.3 | lujfsd/dsh-waystone | 纯文件 | 稳定前缀 section + 动态尾部 context | 契约逐字节固定；交接 55% 预算；压缩后恢复 |
| 16 | dsh-puppet-memory | 0.57.0 | xingyueDanYang/dsh-puppet-memory | 纯文本文件 | pre-step 合并一条消息，三卡预算 | 压缩检测后强补；写入守卫 |
| 17 | dsh-memory-snapshot | 0.3.0 | yzx4036/dsh-memory-snapshot | 只读 Markdown 路径清单 | section 全文注入 | 零写入通道、UTF-8 字节预算、frontmatter 剥离 |
| 18 | dsh-memory-nebula | 1.11.76 | hanhan9999999999999999999/dsh-memory-nebula | 只读适配 + 自建图 | IDF 覆盖种子 + 2 跳扩散 | `why` + `chain` 证据链、跨工作区显式标注 |
| 19 | dsh-recall-rebuild | 0.1.33 | linkpain/dsh-recall-rebuild | 读 18 种既有记忆源 | 五路 FTS + RRF(k=60) + n-gram 精排 | 只读增强层、30 天半衰期、回忆重建 |
| 20 | dsh-memory-hub | 0.8.1 | zhiwuli0228/dsh-memory-hub | Markdown + FTS5 | BM25 + FTS5 候选 | 审批写入、引用、时效、Web 面板 |
| 21 | @zilliz/memsearch-dsh | 0.1.12 | zilliztech/memsearch | `.memsearch` Markdown + Milvus（外部） | 委托 CLI/Milvus | 跨 Claude Code/Codex 同库；memory-to-skill |
| 22 | @flowingspring/dsh-workspace-memory | 0.3.2 | lgquan/dsh-workspace-memory | 工作区 JSON/Markdown | 短语+词+CJK 二元组 | 工作区隔离 + 结构化条目 + 主题摘要 |
| 23 | dsh-engramory | 2.1.1 | tinqiao-oss/engramory | 普通 Markdown | 只注入 MEMORY.md 索引 | 200 行/25 KB 索引守卫；无检索工具 |
| 24 | dsh-memory-cloud | 1.3.5 | faruzanCN/dsh-memory-cloud | 只读会话日志 | 无记忆检索；会话日志 TF-IDF | 3D 星云、SSE 活动流、LOD |

## 2. 关键结论

### 2.1 注入：投影要放在历史之外

最强的两类做法：

- **dsh-soul / waystone / mneme** 把核心状态放 `systemPrompt.context`，每轮重算、不写历史，所以按设计不受压缩改写；dsh-soul 的 600B 投影在基准里把约束保留从 0% 拉到 100%（作者自报，未复测）。
- **hermes / delta / rofm** 把快照/差分作为一条合成 user 消息注入，依赖 `source.kind` 去重；优点是 KV 前缀稳定，缺点是压缩后可能丢，且新写入本会话不可见。

对本插件的结论：**核心层用 `systemPrompt.context`，索引快照仍作为一次性消息**。两层各取所长，且核心层为空时零字节。

### 2.2 检索：不要只做 BM25

24 个插件里，单路 BM25 已经不够：

- dsh-recall-rebuild：五路 FTS + RRF(k=60) + 字符 n-gram 精排；
- dsh-mneme：关键词/BM25/向量/实体图四路，自适应阈值；
- dsh-mnemon：标题/描述/正文 12/7/4 权重 + token 命中数门槛；
- sage：两段式（摘要粗排 → 正文段落 BM25），段落级注入带行号；
- dsh-ltm：BM25 0.6 + 字符 n-gram 余弦 0.4。

本插件保留零向量、可离线的定位，但补上：字段加权 BM25F、精确短语/标题/别名、标签、Latin 前缀、字符二元模糊回退、时间/重要度/使用度重排、`why` 命中理由。

### 2.3 预算：pin 与核心层要有硬预算

- dsh-soul：pin 约束不参与竞争、独立预算、永不摘要；
- dsh-ltm：pinned + 最近 10 条，2000 字符，pinned 不可被省略提示挤掉；
- dsh-memory-snapshot：每文件 3000B + 总预算；
- sage：每份文件只注入最相关段落。

本插件：核心投影独立 900B；快照 8KB（可配）；核心 45% / 索引 55%；预算不足时在行边界截断并给"另有 N 条"。

### 2.4 写入：审批 + 引证 + 版本

- dsh-native-memory：宿主审批门 + `(sessionId, seq)` 引证；
- dsh-hermes-memory：破坏性修改强制待审、内容扫描、行版本防 ABA；
- dsh-mneme：写入质量分 <30 归档、30–60 降权；
- dsh-memory-delta：inbox 是模型唯一可写层，人工 promote。

本插件：0.2.7 起改为插件自行记忆，写入直接生效；用户可以 `/memory list` 可视化搜索、编辑、删除（归档）；旧候选箱保留兼容；确认条目每次修改写 `history/`；每条可带 `source`/`evidence`；密钥与提示注入扫描；审计 JSONL。

### 2.5 连续性：handoff 比"摘要"便宜

- dsh-soul：上一会话最后一条 progress 一行化；
- waystone：每轮尾部交接 + 回合末判官；
- dsh-rofm：归档 checkpoint 带累计段数；
- dsh-puppet-memory：压缩检测后清空指纹并强补。

本插件：`state/handoff/<scope>.json` 记录上一回合进度；快照首行显示；压缩后核心投影仍在。

### 2.6 人类入口：面板不是唯一答案

- dsh-memory-hub / mneme / mnemon / sage 都有 Web 面板；
- engramory 只用 `MEMORY.md` 索引 + 只读页；
- 本插件 0.2.0 用 `/memory` 命令 + `DASHBOARD.md`，把 Client 面板留到 0.3。

## 3. 与 0.1.0 的差距矩阵

| 能力 | 0.1.0 | 0.2.0 |
|---|---|---|
| 核心层抗压缩 | 无（快照是 user 消息） | `systemPrompt.context` 核心投影 |
| 按轮召回 | 无 | 触发式 recall block，≤600B |
| 检索 | CJK 二元 BM25 | BM25F + 精确/标签/别名/前缀/字符二元 + 重排 + `why` |
| 写入 | write/pin | write/edit/review/forget/restore/history |
| 自动捕获 | 无 | 启发式（默认）/ LLM（可选），只写候选 |
| 审批 | 单条 write | 批量 review + 命令审批 + 失败关闭 |
| 质量 | 只读维护报告 | 健康检查 + 提案 + 仪表盘 + 检索评测 |
| 导入导出 | 无 | JSON/Markdown/Claude Code MEMORY.md |
| 人类入口 | 无 | `/memory` 11+ 子命令 + DASHBOARD |
| 迁移 | 无版本 | `state/version.json` + 备份 + 旧条目只读规范化 |
| 测试 | 30 | 80（含 30 条检索评测） |

## 4. 调研方法与限制

- 参考实现按用户指定 commit/tag 检出；dsh-rofm 的 `a51ed67607a4` 在仓库不存在，按 v1.3.0 tag `f50bc510` 调研。
- 21 个目录插件用 `npm pack` 拉取指定版本，读 README/package/cordis 与关键源码；未逐个安装、未跑端到端。
- README 自报性能数字（如 nebula 2 万条 2.53s）标注"自报未复测"；memsearch 的 Milvus 内核不在 tarball 内，标"未确认"。
- 有文档与代码不一致处：recall-rebuild 源数量（17/18，代码 18）、memory-hub 工具数（README 12，代码 20）、dsh-soul 边类型与版本号。
