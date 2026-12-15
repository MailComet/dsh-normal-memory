# Changelog

## 0.2.9 — 2026-12-15

- 兼容 DSH `0.3.0-rc.1`：`engines.dsh` 从 `^0.2.3-alpha.4` 改为 `^0.3.0-rc.1`（以运行版本作下界、
  原样带预发布后缀的官方规则）。`^0.2.3-alpha.4` 的上界是 `0.3.0`，升级到 `0.3.0-rc.1` 后会整包被
  loader 跳过（`incompatible-version`）。功能与数据格式不变。
- `peerDependencies` 里的 `@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-tools` 同步放宽为同一区间。
- 在 `0.3.0-rc.1` 上实测：插件正常激活，`memory_stats` / `memory_search` 正常。

## 0.2.8 — 2026-12-06

- 兼容 DSH `0.2.3-alpha.4`：`engines.dsh` 从精确的 `0.2.3-alpha.3` 改为 `^0.2.3-alpha.4`
  （官方 `dsh-version` 规则：以运行版本为下界、原样带预发布后缀）。此前每次 DSH 升 alpha 都会因
  `engines.dsh` 不满足而整包被 loader 跳过（`dsh: skipping profile bundle …`）。
- `peerDependencies` 对齐 `0.2.3-alpha.4`：cordis `~4.2.0-alpha.3`、schemastery `~3.20.0-alpha.3`、
  dsh-llm / dsh-tools `0.2.3-alpha.4`。功能与数据格式不变。
- 在 `0.2.3-alpha.4` 上实测：包正常激活，`GET /normal-memory/api/memories` 正常返回。
- 88 个测试。

## 0.2.7 — 2026-12-05

- 改为插件自行记忆：`memory_write` 和自动捕获直接写入 verified，不再逐条等待审批。
- 新增 `/memory list`：Web 命令结果中的记忆管理面板，支持搜索、勾选、查看、内联编辑、删除（归档）。
- 删除（归档）使用软删除并要求二次确认；没有硬删除接口，可用 `/memory restore` 恢复。
- 旧候选箱保留：`/memory inbox` 和 `/memory approve` 继续兼容旧数据；导入内容仍先进入候选箱。
- Host API 新增 `GET /normal-memory/api/memories`；`/edit` 支持 verified（写历史版本）；归档仍要求 `confirm: true`。
- 88 个测试。

## 0.2.6 — 2026-12-05

- 新增可视化候选箱：Web 界面输入 `/memory inbox` 后，命令结果渲染为可勾选面板。
- 支持全选、批量批准、批量归档、查看正文和直接编辑候选。
- 归档/驳回使用软删除，必须二次确认；没有硬删除接口，可用 `/memory restore` 恢复。
- Host 新增 owner-only JSON API：`/normal-memory/api/inbox|entry|review|edit`；写入只接受 JSON，归档要求 `confirm: true`。
- 87 个测试（新增 4 个 API 测试和 1 个客户端注册测试）。

## 0.2.5 — 2026-12-05

- `engines.dsh` 改为只声明实际使用的 DSH 版本：`0.2.3-alpha.3`；不再写范围或未发布的上界。
- 同步 peerDependencies 到当前使用的 DSH `0.2.3-alpha.3` 及其依赖版本。
- README 重写为面向公众的说明：移除版本演进、内部发布状态和未验证的范围声明，补全安装、工具、命令、配置、安全与限制。
- GitHub Release 发布 `v0.2.5`，附带 tarball。

## 0.2.4 — 2026-12-05

按 DSH 的实际发布渠道修正 `engines.dsh`。版本口径：

- 官方仓库 master：`0.2.3-alpha.3`
- npm `latest` / `next`：`0.2.2-rc.5`
- npm `alpha`：`0.2.3-alpha.3`
- 本机运行：`0.2.3-alpha.3`
- 本包 `peerDependencies`：`0.2.2-rc.5`

原来的 `^0.2.3-alpha.3` 只覆盖 alpha 通道，会拒绝 npm `latest` 的稳定版用户。现改为 `^0.2.2-rc.5 || ^0.2.3-alpha.3`，同时覆盖稳定版和 alpha；DSH 的兼容检查本身使用 `includePrerelease`。功能不变。

## 0.2.3 — 2026-12-05

按 DSH 官方 `dsh-version` 规则修正 `engines.dsh`：官方仓库当前版本是 `0.2.3-alpha.3`，规则要求用运行版本作为下界并原样带预发布后缀，因此改为 `^0.2.3-alpha.3`。0.2.2 的 `>=0.2.2-rc.1 <0.3.0-0 || 0.2.3-alpha.3` 把下界写低到了未验证的 0.2.2，已废弃。功能不变。

## 0.2.2 — 2026-12-05

兼容性声明修正。`engines.dsh` 原范围 `>=0.2.2-rc.1 <0.3.0-0` 按严格 semver 不包含预发布版 `0.2.3-alpha.3`；现显式加入 `|| 0.2.3-alpha.3`，README 同步。功能与 0.2.1 相同。

## 0.2.1 — 2026-12-05

文档更正 + 安全边界补强版。数据模型不变，修正 README/CHANGELOG 中与证据不符或已过期的表述：

- 不再把"核心投影不会被压缩改写"写成绝对结论；改为说明这是设计目标，未对所有宿主版本做端到端压缩回归。
- 不再把受控 fixture 的 `hit@1=1.000` 当作检索质量承诺；只说明它用于排序回归，不能外推。
- 修正数据布局：`global/` 下没有 `scope.json`。
- 更新发布状态：稳定地址与 0.2.1 版本化地址已可用。
- 把"没有外部服务/不联网"限定为默认行为；`autoCapture=llm` 会调用当前会话模型。
- 补充兼容性口径：只在 DSH 0.2.3-alpha.3 上实测，更早版本未逐一验证。
- 提示注入命中时把条目标记为 `trust=external` + `untrusted` 标签，并从核心投影排除；`memory_edit` 现在也做密钥脱敏和提示注入扫描。
- 测试数 82（新增注入标记与编辑脱敏回归测试）。

## 0.2.0 — 2026-12-05

一次以"可召回、可审计、可治理"为目标的升级。0.1.0 的数据目录可以直接读取，不重写旧条目。

### 新增

- **核心投影**：通过 `systemPrompt.context` 每轮注入 ≤900B 的 core/pin 条目，不写历史，设计上避开压缩改写；空库零字节。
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
- 0.2.0 的发布动作由用户审核后执行；具体的 push/上传记录见仓库提交与 `sxyz.dev` 产物。

### 测试

- 80 个测试全绿（`node --test`）。
- 检索评测：30 条人工 fixture 的 hit@1/MRR/P50 只用于排序回归；fixture 查询与条目高度对应，不能当作真实召回率或通用基准。

## 0.1.0 — 2026-11-20

- 初始版本：Markdown 事实源、global/project 两级作用域、BM25、会话快照、候选箱、审批写入、只读维护。
