import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { globalDir } from './paths.js'
import { parseEntry, serializeEntry, isExpired, isStale, entryFingerprint } from './frontmatter.js'
import { sha256, truncateChars, MAX_BODY_BYTES } from './guard.js'

async function inboxFiles(scopeDir) {
  const dir = join(scopeDir, 'inbox')
  let files = []
  try { files = await readdir(dir) } catch { return [] }
  const result = []
  for (const file of files) {
    if (!file.endsWith('.md')) continue
    const path = join(dir, file)
    try {
      const info = await stat(path)
      result.push({ id: file.slice(0, -3), path, mtime: info.mtimeMs })
    } catch { /* skip */ }
  }
  return result
}

function allScopes(store) {
  return [{ name: 'global', dir: globalDir(store.home), title: '全局' }, ...store.scopes]
}

function scopeEntries(store, name) {
  return name === 'global' ? store.entries.global : (store.entries.projects[name] ?? [])
}

async function proposal(scopeDir, id, data, body) {
  const path = join(scopeDir, 'inbox', `${id}.md`)
  try {
    await readFile(path, 'utf8')
    return false
  } catch { /* create below */ }
  await mkdir(join(scopeDir, 'inbox'), { recursive: true })
  await writeFile(path, serializeEntry(data, body), 'utf8')
  return true
}

async function auditTail(store, limit = 8) {
  const month = new Date().toISOString().slice(0, 7)
  const path = join(store.home, 'audit', `${month}.jsonl`)
  try {
    const raw = await readFile(path, 'utf8')
    return raw.trim().split('\n').filter(Boolean).slice(-limit).map(line => {
      try { return JSON.parse(line) } catch { return null }
    }).filter(Boolean)
  } catch {
    return []
  }
}

export async function runMaintenance(store) {
  const scopes = allScopes(store)
  const all = []
  for (const scope of scopes) {
    for (const entry of scopeEntries(store, scope.name)) all.push(entry)
  }

  const byContent = new Map()
  const byTitle = new Map()
  for (const entry of all) {
    const fingerprint = entryFingerprint(entry)
    const group = byContent.get(fingerprint) ?? []
    group.push(entry)
    byContent.set(fingerprint, group)
    const titleKey = entry.title.toLowerCase()
    const titleGroup = byTitle.get(titleKey) ?? []
    titleGroup.push(entry)
    byTitle.set(titleKey, titleGroup)
  }
  const duplicates = [...byContent.values()].filter(group => group.length > 1)
  const titleDuplicates = [...byTitle.values()].filter(group => group.length > 1 && new Set(group.map(item => `${item.scope}:${item.id}`)).size > 1)

  const expired = all.filter(entry => isExpired(entry))
  const stale = all.filter(entry => isStale(entry, store.config.staleAfterDays ?? 90))
  const oversized = all.filter(entry => Buffer.byteLength(entry.body, 'utf8') > (store.config.maxBodyBytes ?? MAX_BODY_BYTES))
  const noEvidence = all.filter(entry => entry.status === 'verified'
    && ['user', 'decision', 'constraint'].includes(entry.type)
    && !entry.evidence && !entry.source)
  const untrusted = all.filter(entry => entry.trust === 'model' && entry.status === 'verified')

  const stalePending = []
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000
  for (const scope of scopes) {
    for (const file of await inboxFiles(scope.dir)) {
      if (file.mtime < cutoff) stalePending.push({ scope: scope.name, ...file })
    }
  }

  let proposals = 0
  const proposalIds = []

  for (const group of duplicates) {
    const fingerprint = sha256(`${group[0].title}\n${group[0].body}`).slice(0, 10)
    const id = `proposal-dup-${fingerprint}`
    const keep = [...group].sort((a, b) => {
      const ua = store.usage.get(a.scope, a.id).reads
      const ub = store.usage.get(b.scope, b.id).reads
      return ub - ua
    })[0]
    const others = group.filter(entry => entry !== keep)
    const scopeDir = keep.scope === 'global' ? globalDir(store.home) : store.scopeForName(keep.scope)?.dir
    if (!scopeDir) continue
    const body = [
      `检测到完全重复的记忆，建议保留 \`${keep.scope}/${keep.id}\`，归档其余条目：`,
      ...others.map(entry => `- ${entry.scope}/${entry.id}`),
      '',
      '本提案由只读维护生成，不会自动删除或归档。请先用 `/memory read` 查看目标条目，确认后手动 `/memory forget`。',
    ].join('\n')
    const data = {
      schemaVersion: 2,
      title: `重复记忆提案 ${fingerprint}`,
      type: 'reference',
      status: 'candidate',
      tags: ['maintenance', 'duplicate'],
      summary: '完全重复的记忆，建议归档冗余条目',
      importance: 0.3,
      confidence: 0.9,
      core: false,
      pin: false,
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
      source: { kind: 'maintenance', tool: 'runMaintenance' },
      trust: 'user',
      evidence: `sha256:${fingerprint}`,
      proposal: 'archive',
      targets: others.map(entry => ({ scope: entry.scope, id: entry.id })),
    }
    if (await proposal(scopeDir, id, data, body)) {
      proposals += 1
      proposalIds.push(`${keep.scope}/${id}`)
    }
  }

  for (const group of titleDuplicates.slice(0, 20)) {
    const id = `proposal-title-${sha256(group.map(item => item.id).sort().join('|')).slice(0, 10)}`
    const first = group[0]
    const scopeDir = first.scope === 'global' ? globalDir(store.home) : store.scopeForName(first.scope)?.dir
    if (!scopeDir) continue
    const body = [
      '检测到标题相同但正文不同的记忆，可能互相冲突或重复：',
      ...group.map(entry => `- ${entry.scope}/${entry.id} — ${truncateChars(entry.summary, 80)}`),
      '',
      '本提案只提示人工复核，不会自动合并；请用 `/memory read` 查看后手动处理。',
    ].join('\n')
    const data = {
      schemaVersion: 2,
      title: `同标题待复核 ${truncateChars(first.title, 40)}`,
      type: 'reference',
      status: 'candidate',
      tags: ['maintenance', 'conflict'],
      summary: '同标题但正文不同的记忆，建议人工复核',
      importance: 0.35,
      confidence: 0.7,
      core: false,
      pin: false,
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
      source: { kind: 'maintenance', tool: 'runMaintenance' },
      trust: 'user',
      proposal: 'review',
      targets: group.map(entry => ({ scope: entry.scope, id: entry.id })),
    }
    if (await proposal(scopeDir, id, data, body)) {
      proposals += 1
      proposalIds.push(`${first.scope}/${id}`)
    }
  }

  const date = new Date().toISOString().slice(0, 10)
  const lines = [
    `# 记忆维护报告 ${date}`,
    '',
    `- 条目总数：${all.length}`,
    `- 完全重复组：${duplicates.length}`,
    `- 同标题待复核组：${titleDuplicates.length}`,
    `- 已过期（validUntil）：${expired.length}`,
    `- 超过 ${store.config.staleAfterDays ?? 90} 天未使用的陈旧条目：${stale.length}`,
    `- 超正文上限：${oversized.length}`,
    `- 确认但缺少证据：${noEvidence.length}`,
    `- 模型来源但已确认（建议复核）：${untrusted.length}`,
    `- 超过 30 天未处理的候选：${stalePending.length}`,
    `- 本次新建提案：${proposals}`,
    '',
    '维护只读：不删除、不改写正文、不自动提交。',
  ]
  if (expired.length > 0) lines.push('', '## 已过期', ...expired.map(entry => `- ${entry.scope}/${entry.id}（${entry.validUntil}）`))
  if (stale.length > 0) lines.push('', '## 陈旧条目', ...stale.slice(0, 50).map(entry => `- ${entry.scope}/${entry.id}`))
  if (stalePending.length > 0) lines.push('', '## 陈旧候选', ...stalePending.map(file => `- ${file.scope}/${file.id}`))

  const reportDir = join(store.home, 'state', 'reports')
  await mkdir(reportDir, { recursive: true })
  const reportPath = join(reportDir, `${date}.md`)
  const report = `${lines.join('\n')}\n`
  await writeFile(reportPath, report, 'utf8')
  await writeFile(join(reportDir, 'latest.md'), report, 'utf8')

  const summary = {
    duplicates: duplicates.length,
    titleDuplicates: titleDuplicates.length,
    expired: expired.length,
    stale: stale.length,
    oversized: oversized.length,
    noEvidence: noEvidence.length,
    untrusted: untrusted.length,
    stalePending: stalePending.length,
    proposals,
    proposalIds,
    reportPath,
  }

  await writeDashboard(store, summary, { report })
  await store.appendAudit({ op: 'maintenance', ...summary, reportPath })
  return summary
}

export async function writeDashboard(store, summary = null, { report = '' } = {}) {
  const stats = await store.stats()
  const health = await store.health()
  const audit = await auditTail(store)
  const lines = [
    '# Normal Memory 仪表盘',
    '',
    `生成时间：${new Date().toISOString()}`,
    `记忆目录：\`${store.home}\``,
    '',
    '## 概览',
    '',
    `- 条目：${stats.total}（verified ${stats.byStatus.verified ?? 0} / candidate ${stats.byStatus.candidate ?? 0}）`,
    `- 核心层：${stats.core}；钉住：${stats.pinned}`,
    `- 候选箱：${stats.inbox}；归档：${stats.archived}`,
    `- 过期：${stats.expired}；陈旧：${stats.stale}`,
    `- 作用域：${stats.scopes}；正文体积：${(stats.bytes / 1024).toFixed(1)} KB`,
    '',
    '## 健康告警',
    '',
    health.duplicates.length ? `- 完全重复：${health.duplicates.length} 组` : '- 完全重复：无',
    health.titleDuplicates.length ? `- 同标题待复核：${health.titleDuplicates.length} 组` : '- 同标题待复核：无',
    health.brokenLinks.length ? `- 断链关系：${health.brokenLinks.length} 条` : '- 断链关系：无',
    health.secretHits.length ? `- 疑似密钥：${health.secretHits.length} 条（请人工处理）` : '- 疑似密钥：无',
    health.noEvidence.length ? `- 缺少证据：${health.noEvidence.length} 条` : '- 缺少证据：无',
    health.untrusted.length ? `- 模型来源已确认：${health.untrusted.length} 条` : '- 模型来源已确认：无',
    '',
    '## 核心条目',
    '',
    ...(await store.allEntries())
      .filter(entry => entry.status === 'verified' && (entry.core || entry.pin))
      .sort((a, b) => b.importance - a.importance)
      .slice(0, 20)
      .map(entry => `- [${entry.title}](entries/${entry.id}.md) — ${entry.summary} (${entry.scope})`),
    '',
    '## 最近审计',
    '',
    ...audit.map(item => `- ${item.time ?? ''} \`${item.op ?? '?'}\` ${item.scope ?? ''}/${item.id ?? ''}`),
  ]
  if (summary) {
    lines.push('', '## 最近维护', '', `- 重复 ${summary.duplicates}；同标题 ${summary.titleDuplicates}；过期 ${summary.expired}；陈旧 ${summary.stale}；新提案 ${summary.proposals}`)
  }
  if (report) {
    lines.push('', '<details><summary>维护报告</summary>', '', report.trim(), '', '</details>')
  }
  const path = join(store.home, 'DASHBOARD.md')
  await writeFile(path, `${lines.join('\n')}\n`, 'utf8')
  return path
}
