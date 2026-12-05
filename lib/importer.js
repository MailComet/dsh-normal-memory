import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { parseEntry, normalizeEntry, entryToData } from './frontmatter.js'
import { scanSecrets, sha256, truncateChars, safeJsonParse } from './guard.js'
import { tokenOverlap } from './tokenizer.js'
import { PLUGIN_VERSION, SCHEMA_VERSION } from './version.js'

const MAX_IMPORT = 500

function safeRelative(base, target) {
  const root = resolve(base)
  const full = resolve(root, target)
  if (full !== root && !full.startsWith(root + sep)) return null
  return full
}

async function listMarkdownFiles(dir) {
  const out = []
  async function walk(current, depth) {
    if (depth > 4 || out.length >= MAX_IMPORT) return
    let items = []
    try { items = await readdir(current, { withFileTypes: true }) } catch { return }
    for (const item of items) {
      if (out.length >= MAX_IMPORT) break
      if (item.name.startsWith('.') || item.name === 'node_modules') continue
      const path = join(current, item.name)
      if (item.isDirectory()) await walk(path, depth + 1)
      else if (item.isFile() && item.name.endsWith('.md')) out.push(path)
    }
  }
  await walk(resolve(dir), 0)
  return out
}

export async function exportMemory(store, { format = 'json', scope = 'all', includeArchived = true, outPath = null } = {}) {
  let entries = await store.allEntries({ includeArchived })
  if (scope && scope !== 'all') {
    entries = entries.filter(entry => entry.scope === scope || entry.scope.startsWith(`${scope}-`))
  }
  const payload = {
    format: 'normal-memory',
    schemaVersion: SCHEMA_VERSION,
    pluginVersion: PLUGIN_VERSION,
    exportedAt: new Date().toISOString(),
    scopes: store.scopes.map(item => ({ name: item.name, title: item.title, root: item.root, remote: item.remote })),
    entries: entries.map(entry => ({
      ...entryToData(entry),
      id: entry.id,
      scope: entry.scope,
      body: entry.body,
      archivedAt: entry.archivedAt ?? null,
      archiveReason: entry.archiveReason ?? null,
    })),
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const dir = join(store.home, 'exports')
  await mkdir(dir, { recursive: true })
  const target = outPath || join(dir, `normal-memory-${stamp}.${format === 'md' || format === 'markdown' ? 'md' : 'json'}`)
  await mkdir(dirname(target), { recursive: true })
  if (format === 'md' || format === 'markdown') {
    await writeFile(target, renderMarkdownExport(payload), 'utf8')
  } else {
    await writeFile(target, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  }
  return { ok: true, path: target, count: entries.length, format, bytes: (await stat(target)).size }
}

export function renderMarkdownExport(payload) {
  const lines = [
    '# Normal Memory export',
    '',
    `- 导出时间：${payload.exportedAt}`,
    `- 条目数：${payload.entries.length}`,
    `- schema：${payload.schemaVersion}`,
    '',
  ]
  const byScope = new Map()
  for (const entry of payload.entries) {
    const group = byScope.get(entry.scope) ?? []
    group.push(entry)
    byScope.set(entry.scope, group)
  }
  for (const [scope, entries] of byScope) {
    lines.push(`## ${scope}`, '')
    for (const entry of entries) {
      lines.push(`### ${entry.title}`)
      lines.push('')
      lines.push(`- id: \`${entry.id}\``)
      lines.push(`- type: ${entry.type}`)
      lines.push(`- status: ${entry.status}`)
      lines.push(`- tags: ${(entry.tags ?? []).join(', ')}`)
      lines.push(`- importance: ${entry.importance}`)
      if (entry.validUntil) lines.push(`- validUntil: ${entry.validUntil}`)
      if (entry.evidence) lines.push(`- evidence: ${entry.evidence}`)
      lines.push('')
      lines.push(entry.body)
      lines.push('')
    }
  }
  return `${lines.join('\n')}\n`
}

function jsonEntries(raw) {
  if (!raw || typeof raw !== 'object') return []
  if (Array.isArray(raw.entries)) return raw.entries
  if (Array.isArray(raw)) return raw
  return []
}

function markdownEntries(text) {
  const source = String(text ?? '')
  const blocks = source.split(/^###\s+/m).slice(1)
  const out = []
  for (const block of blocks) {
    const [firstLine, ...rest] = block.split(/\r?\n/)
    const title = firstLine.trim()
    const bodyLines = []
    let meta = {}
    for (const line of rest) {
      const match = /^[-*]\s+([a-zA-Z]+):\s*(.*)$/.exec(line.trim())
      if (match) {
        meta[match[1]] = match[2]
      } else {
        bodyLines.push(line)
      }
    }
    const body = bodyLines.join('\n').trim()
    if (title && body) out.push({ title, body, ...meta })
  }
  return out
}

function claudeEntries(text) {
  const out = []
  const source = String(text ?? '')
  for (const match of source.matchAll(/^\s*[-*]\s*\[([^\]]{1,120})\]\(([^)]+)\)(?:\s*[—–-]\s*(.*))?$/gm)) {
    const title = match[1].trim()
    const target = match[2].trim()
    const summary = (match[3] ?? '').trim()
    if (!title || !target) continue
    out.push({ title, body: summary || title, path: target })
  }
  return out
}

async function readImportInput(source) {
  const full = resolve(source)
  const info = await stat(full)
  if (info.isDirectory()) {
    const files = await listMarkdownFiles(full)
    const entries = []
    for (const path of files) {
      try {
        const text = await readFile(path, 'utf8')
        const { data, body } = parseEntry(text)
        const title = data.title || basename(path, '.md')
        entries.push({ title, body, tags: data.tags, type: data.type, sourcePath: path })
      } catch { /* skip */ }
    }
    return { kind: 'directory', baseDir: full, entries }
  }
  const text = await readFile(full, 'utf8')
  const ext = full.toLowerCase().split('.').pop()
  if (ext === 'json') {
    const raw = safeJsonParse(text, null)
    const entries = jsonEntries(raw)
    return { kind: 'json', baseDir: dirname(full), entries, raw }
  }
  if (basename(full).toLowerCase() === 'memory.md' || /\[[^\]]+\]\([^)]+\.md\)/.test(text)) {
    const entries = claudeEntries(text)
    if (entries.length > 0) return { kind: 'claude', baseDir: dirname(full), entries }
  }
  const entries = markdownEntries(text)
  if (entries.length > 0) return { kind: 'markdown', baseDir: dirname(full), entries }
  // A plain Markdown file becomes one entry.
  const { data, body } = parseEntry(text)
  return { kind: 'markdown', baseDir: dirname(full), entries: [{ title: data.title || basename(full, '.md'), body, tags: data.tags, type: data.type }] }
}

async function materialize(item, baseDir, kind) {
  const title = truncateChars(String(item.title ?? '').trim(), 80)
  let body = String(item.body ?? '').trim()
  if (kind === 'claude' && item.path) {
    const target = safeRelative(baseDir, item.path)
    if (target) {
      try {
        const raw = await readFile(target, 'utf8')
        const parsed = parseEntry(raw)
        body = parsed.body || raw
      } catch { /* fall back to the summary */ }
    }
  }
  if (!title || !body) return null
  const secret = scanSecrets(body)
  return {
    title,
    body: secret.redacted,
    type: item.type ?? 'reference',
    tags: Array.isArray(item.tags) ? item.tags.map(String).slice(0, 12) : ['import'],
    importance: 0.45,
    confidence: 0.5,
    core: false,
    evidence: `import:${item.sourcePath ?? title}`,
    source: { kind: 'import', note: item.sourcePath ?? kind },
    secretHits: secret.hits,
  }
}

/**
 * Import JSON, Markdown or a Claude Code MEMORY.md index. Every accepted item is written
 * to the inbox as a candidate; this function never writes a verified entry directly.
 */
export async function importMemory(store, { source, scope = 'project', cwd = process.cwd(), dryRun = false, limit = 200 } = {}) {
  if (!source) throw new Error('导入需要 source 路径')
  const input = await readImportInput(source)
  const targetScope = await store.resolveScopeArg(scope, cwd)
  const max = Math.min(MAX_IMPORT, Math.max(1, Number(limit) || 200))
  const existing = []
  for (const entry of store.entries.global) existing.push(`${entry.title}\n${entry.body}`)
  if (targetScope.name !== 'global') {
    for (const entry of (store.entries.projects[targetScope.name] ?? [])) existing.push(`${entry.title}\n${entry.body}`)
  }
  const accepted = []
  const errors = []
  let skipped = 0
  for (const item of input.entries.slice(0, max)) {
    try {
      const candidate = await materialize(item, input.baseDir, input.kind)
      if (!candidate) {
        skipped += 1
        continue
      }
      if (existing.some(text => tokenOverlap(`${candidate.title}\n${candidate.body}`, text) >= 0.8)) {
        skipped += 1
        continue
      }
      accepted.push(candidate)
      existing.push(`${candidate.title}\n${candidate.body}`)
    } catch (error) {
      errors.push({ title: item?.title ?? null, error: String(error?.message ?? error) })
    }
  }
  if (dryRun) {
    return { ok: true, dryRun: true, kind: input.kind, scope: targetScope.name, wouldImport: accepted.length, skipped, errors, titles: accepted.map(item => item.title) }
  }
  const results = await store.writeCandidatesBatch(accepted.map(item => ({
    ...item,
    scope: targetScope.name,
    source: { ...item.source, note: `${input.kind}:${item.source?.note ?? ''}` },
  })), cwd)
  return {
    ok: true,
    kind: input.kind,
    scope: targetScope.name,
    imported: results.length,
    skipped,
    errors,
    ids: results.map(item => item.id),
  }
}

export { readImportInput, listMarkdownFiles }
