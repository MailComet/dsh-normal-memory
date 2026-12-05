# Normal Memory 0.2.0 审核材料（0.2.1 文档更正说明）

> 生成时间：2026-12-05
> 状态：本地 commit 已完成；发布步骤见第 6 节，执行结果以远端仓库和线上 URL 为准。
> 基线：`f03a8f4`（0.1.0）；升级 commit：以仓库最新提交为准（本文件与升级在同一提交里）。
> 0.2.1 说明：本文件记录 0.2.0 审核时状态；其中 fixture 数字不作为质量指标。0.2.1 修正 README/CHANGELOG 的过度断言，并补上提示注入标记与编辑脱敏。

## 1. 变更概览

- 版本：`0.1.0` → `0.2.0`
- 变更规模：66 个文件，`+10776 / -1252`（含本审核文档；以 `git show --stat HEAD` 为准）
- 代码：17 个 `src` 模块 + 同步构建的 `lib`；9 个工具；17 个 `/memory` 子命令。
- 文档：`README` 重写、`CHANGELOG`、`docs/UPGRADE-PLAN.md`、`docs/RESEARCH.md`、`docs/ARCHITECTURE.md`、`docs/DETAIL.md`、4 份分调研报告。
- 资源：`locale/zh.json`、`locale/en.json`、`icon.svg`。

## 2. 调研

- 共调研 **24 个** DSH 记忆插件：3 个指定参考（dsh-soul 1.5.0、dsh-rofm 1.3.0、SurfCore 0.8.6）+ 21 个目录插件。
- 总表与差距矩阵：`docs/RESEARCH.md`。
- 分报告：`docs/research/01-04`。
- 版本/commit 不一致已如实记录：dsh-rofm 的 `a51ed67607a4` 在仓库不存在，按 v1.3.0 tag `f50bc510` 调研；dsh-soul README/CHANGELOG 版本号自相矛盾。

## 3. 测试与评测

```text
npm test        82 passed, 0 failed
npm run eval    输出 30 条人工 fixture 的 hit@1/MRR/P50
```

- 测试覆盖：分词、frontmatter、安全扫描、索引、快照、store、捕获、导入导出、命令、9 工具、冒烟、迁移、检索评测。
- 评测只用于排序回归；fixture 查询与条目高度对应，不列具体分数、不当作质量指标。

## 4. 本机安装验证

- desktop profile 已从 0.1.0 切换到 0.2.0（当前为本地目录 link，便于开发；上传后可换回稳定 URL）。
- live 验证：
  - 会话快照已注入；每轮核心投影已出现（3 条 core）；
  - 9 个 `memory_*` 工具可见；
  - `memory_stats`、`memory_search("pkexec")`、`memory_context("pkexec")` 实测成功；
  - Config schema 已加载，字段默认值正确。
- 真实数据迁移：
  - `~/.dsh/memory/state/version.json` → `schemaVersion: 2`；
  - 备份：`~/.dsh/memory/backups/v1-2026-12-05T02-29-22-403Z`；
  - 旧条目未重写，读取时规范化。
- 真实库健康快照（266 条 verified）：核心 20、候选 27、陈旧 6、同标题 1 组、缺少证据 1、超 8KB 25 条；维护只生成提案，不自动处理。

## 5. 产物

- 0.2.0 tarball（历史）：`packages/dsh-normal-memory/dsh-normal-memory-0.2.0.tgz`（123,755 bytes）
- 0.2.0 SHA-256（历史）：`f4b6782f0e4b145359cfc53a222ae64cdeb657d1a8e4513105617533cc69e103`
- 0.2.1 文档更正版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.1.tgz`（约 122 KB）
- 0.2.1 SHA-256：`4b4820a60f020ae808af5f23a96ed627585d200c0dcb5c6a494419b88c26b783`
- 0.2.2 兼容性声明修正版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.2.tgz`
- 0.2.2 SHA-256：`2dcb6a564fe23145fe01a1599c8659d3b81c4f5457559c877d50b0ef51206c68`
- 0.2.3 官方版本口径修正版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.3.tgz`
- 0.2.3 SHA-256：`e58daa56943be650da258b53164b4e7ce865b6f3454987e7b71962359c645ade`
- 0.2.4 发布渠道口径修正版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.4.tgz`
- 0.2.4 SHA-256：`3220e63d357fef9fe36569e6ba0441ce0413ee3c56aa94c2c1caf01bdd086f5e`
- 0.2.5 公众版 README + 精确 DSH 版本版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.5.tgz`
- 0.2.5 SHA-256：`0b85e30888d49c0fcf00306d28c8a106971354cff361611533ac4aaadb3c1a67`
- 0.2.6 可视化候选箱版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.6.tgz`
- 0.2.6 SHA-256：`966140298fb444b94b9df7a842b60348dafce7cfbde674b703b3f224b6f4e1aa`
- 0.2.7 自主记忆 + 可视化管理版：`packages/dsh-normal-memory/dsh-normal-memory-0.2.7.tgz`
- 0.2.7 SHA-256：`51fc72fa91deb1052a77c314c04364d7e66fce237d2954166be35f2d89d7db24`
- 包内容包含：`lib/`、`cordis.patch.yml`、`locale/`、`icon.svg`、`docs/`、`README.md`、`CHANGELOG.md`、`LICENSE`。

## 6. 发布步骤（审核后执行）

### 6.1 push GitHub

```bash
cd packages/dsh-normal-memory
git push origin main
```

远程：`git@github.com:MailComet/dsh-normal-memory.git`。
push 后可在 GitHub 建 `v0.2.0` tag / Release，并把 tarball 挂到 Release。

### 6.2 上传服务器

`sxyz.dev` 的 DSH 插件目录在部署机上没有写在本仓库（属于部署密钥/环境变量）。审核后按现有部署方式，把 tarball 放到 `https://sxyz.dev/dl/dsh/` 对应目录：

```bash
# 占位：沿用你现有的 sxyz.dev 部署别名/路径；用户偏好 rsync + 已有 ssh
rsync -av dsh-normal-memory-0.2.0.tgz <SSH_ALIAS>:<DEPLOY_DSH_PATH>/
ssh <DEPLOY_USER>@<DEPLOY_HOST> "cd '<DEPLOY_DSH_PATH>' && cp -f dsh-normal-memory-0.2.0.tgz dsh-normal-memory.tgz && { for f in *.tgz; do [ -f \"\$f\" ] && sha256sum \"\$f\"; done; } > SHA256SUMS"
```

上传后验证：

```bash
curl -fsSI https://sxyz.dev/dl/dsh/dsh-normal-memory.tgz
curl -fsS  https://sxyz.dev/dl/dsh/SHA256SUMS | grep normal-memory
```

不要把私钥、服务器密码或部署 token 写进仓库。

### 6.3 上传后把 profile 从本地 link 换回稳定 URL

```bash
# 在 DSH 插件页或用 plugin_manager：
# 1) remove_bundle dsh-normal-memory
# 2) install_bundle https://sxyz.dev/dl/dsh/dsh-normal-memory.tgz
```

当前 profile 是 `link:<本地 checkout>/packages/dsh-normal-memory`，仅用于本机验收。

## 7. 审核清单

- [ ] 版本号 `0.2.0`、`CHANGELOG`、`README` 与实现一致。
- [ ] `docs/RESEARCH.md` 的 24 个插件与 4 份分报告可核对。
- [ ] 9 个工具与 17 个 `/memory` 子命令符合预期。
- [ ] 核心投影 / 快照 / 动态召回策略可接受（尤其 prompt cache 取舍）。
- [ ] 自动捕获默认 `heuristic` 可接受；是否要默认 `off` 或 `llm`。
- [ ] 审批只认 `allowed-once`、命令审批为人类显式操作，符合安全预期。
- [ ] 真实库迁移备份与 0.1.0 兼容策略可接受。
- [ ] 本机 profile 暂用本地 link 可接受；上传后换稳定 URL。
- [ ] push/上传命令无误后，再执行 6.1/6.2。

## 8. 已知限制（非阻塞）

1. 0.2.0 没有 Client 面板，人类入口是 `/memory` 与 `DASHBOARD.md`；面板列为 0.3 候选。
2. 动态召回放 `systemPrompt.context`，查询变化会改变系统提示尾部；核心投影稳定，但整体前缀缓存不是零影响。
3. LLM 捕获需要当前会话模型路由；未配置时静默跳过。
4. 真实库有 25 条超过 8KB 的旧条目；插件只报告，不自动裁剪。
5. 自动捕获是启发式，可能产生需要驳回的候选；默认只写候选箱。

## 9. 回滚

```bash
cd packages/dsh-normal-memory
git checkout f03a8f4 -- .
# 然后在 profile 重新安装 0.1.0 tarball
```

数据回滚：迁移备份在 `~/.dsh/memory/backups/v1-*`；0.2.0 不重写旧条目，旧版本仍可读（新字段会被忽略）。
