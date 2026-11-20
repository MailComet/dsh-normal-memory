import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { globalDir } from './paths.js'
import { parseEntry, serializeEntry, isExpired } from './frontmatter.js'
import { sha256, MAX_BODY_BYTES } from './guard.js'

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

export async function runMaintenance(store) {
  const scopes = [{ name: 'global', dir: globalDir(store.home) }, ...store.scopes]
  const all = []
  for (const scope of scopes) {
    const entries = scope.name === 'global' ? store.entries.global : (store.entries.projects[scope.name] ?? [])
    for (const entry of entries) all.push(entry)
  }

  const byContent = new Map()
  for (const entry of all) {
    const fingerprint = sha256(`${entry.title}\n${entry.body}`)
    const group = byContent.get(fingerprint) ?? []
    group.push(entry)
    byContent.set(fingerprint, group)
  }
  const duplicates = [...byContent.values()].filter(group => group.length > 1)

  const expired = all.filter(entry => isExpired(entry))
  const oversized = all.filter(entry => Buffer.byteLength(entry.body, 'utf8') > MAX_BODY_BYTES)

  const stalePending = []
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000
  for (const scope of scopes) {
    for (const file of await inboxFiles(scope.dir)) {
      if (file.mtime < cutoff) stalePending.push({ scope: scope.name, ...file })
    }
  }

  let proposals = 0
  for (const group of duplicates) {
    const fingerprint = sha256(`${group[0].title}\n${group[0].body}`).slice(0, 10)
    const id = `dup-${fingerprint}`
    const keep = [...group].sort((a, b) => {
      const ua = store.usage.get(a.scope, a.id).reads
      const ub = store.usage.get(b.scope, b.id).reads
      return ub - ua
    })[0]
    const others = group.filter(entry => entry !== keep)
    const scopeDir = keep.scope === 'global' ? globalDir(store.home) : store.scopes.find(scope => scope.name === keep.scope)?.dir
    if (!scopeDir) continue
    const proposalPath = join(scopeDir, 'inbox', `${id}.md`)
    try {
      await readFile(proposalPath, 'utf8')
      continue
    } catch { /* create below */ }
    const body = `检测到完全重复的记忆，建议保留 \`${keep.scope}/${keep.id}\`，归档其余条目：\n${others.map(entry => `- ${entry.scope}/${entry.id}`).join('\n')}\n\n本提案由只读维护生成，不会自动删除或归档。`
    const data = {
      title: `重复记忆提案 ${fingerprint}`,
      type: 'reference',
      tags: ['maintenance', 'duplicate'],
      summary: '完全重复的记忆，建议归档冗余条目',
      status: 'candidate',
      proposal: 'archive',
      targets: others.map(entry => ({ scope: entry.scope, id: entry.id })),
      created: new Date().toISOString(),
    }
    await mkdir(join(scopeDir, 'inbox'), { recursive: true })
    await writeFile(proposalPath, serializeEntry(data, body), 'utf8')
    proposals += 1
  }

  const date = new Date().toISOString().slice(0, 10)
  const lines = [
    `# 记忆维护报告 ${date}`,
    '',
    `- 完全重复组：${duplicates.length}`,
    `- 已过期（validUntil）：${expired.length}`,
    `- 超正文上限：${oversized.length}`,
    `- 超过 30 天未处理的候选：${stalePending.length}`,
    `- 本次新建提案：${proposals}`,
    '',
    '维护只读：不删除、不改写正文、不自动提交。',
  ]
  if (expired.length > 0) {
    lines.push('', '## 已过期', ...expired.map(entry => `- ${entry.scope}/${entry.id}（${entry.validUntil}）`))
  }
  if (stalePending.length > 0) {
    lines.push('', '## 陈旧候选', ...stalePending.map(file => `- ${file.scope}/${file.id}`))
  }
  const reportDir = join(store.home, 'state', 'reports')
  await mkdir(reportDir, { recursive: true })
  const reportPath = join(reportDir, `${date}.md`)
  await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8')
  await writeFile(join(reportDir, 'latest.md'), `${lines.join('\n')}\n`, 'utf8')
  await store.appendAudit({ op: 'maintenance', duplicates: duplicates.length, expired: expired.length, proposals })

  return { duplicates: duplicates.length, expired: expired.length, oversized: oversized.length, stalePending: stalePending.length, proposals, reportPath }
}