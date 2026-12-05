import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { entryToData } from './frontmatter.js'
import { configForDisplay } from './config.js'
import { exportMemory, importMemory } from './importer.js'
import { buildSnapshot, renderRecallBlock } from './snapshot.js'
import { truncateChars } from './guard.js'

function textOutput() {
  return {
    schema: { type: 'string' },
    render: (_args, value) => [{ type: 'text', text: String(value) }],
  }
}

async function cwdOf(ctx, exec) {
  const workingDirectory = ctx.get('workingDirectory')
  if (exec?.agent && workingDirectory) {
    try {
      return await workingDirectory.ensure(exec.agent, exec.signal)
    } catch { /* fall through */ }
  }
  return process.cwd()
}

function scopeOf(entry) {
  return entry?.scope ?? 'global'
}

function formatEntry(entry, extra = '') {
  const tags = entry.tags?.length > 0 ? entry.tags.join(', ') : '-'
  const relations = []
  if (entry.supersedes?.length) relations.push(`supersedes=${entry.supersedes.join(',')}`)
  if (entry.supersededBy) relations.push(`supersededBy=${entry.supersededBy}`)
  if (entry.related?.length) relations.push(`related=${entry.related.join(',')}`)
  const source = entry.source ? JSON.stringify(entry.source) : '-'
  return [
    `[${scopeOf(entry)}/${entry.id}] ${entry.title}`,
    `type=${entry.type} status=${entry.status} importance=${entry.importance.toFixed(2)} confidence=${entry.confidence.toFixed(2)} pin=${entry.pin} core=${entry.core}`,
    `tags=${tags}`,
    `created=${entry.created} updated=${entry.updated}${entry.validUntil ? ` validUntil=${entry.validUntil}` : ''}`,
    `source=${source}`,
    `evidence=${entry.evidence ?? '-'}`,
    relations.length ? relations.join(' ') : '',
    extra,
    '',
    entry.body,
  ].filter(line => line !== '').join('\n')
}

function formatReceipt(result, label) {
  const secret = result.secretHits?.length ? `\n注意：检测到敏感内容并已脱敏（${result.secretHits.length} 处）。` : ''
  const injection = result.injectionHits?.length ? `\n注意：检测到疑似提示注入（${result.injectionHits.length} 处），已作为不可信数据处理。` : ''
  return `${label}：${result.scope}/${result.id}（${result.status}）${secret}${injection}`
}

async function approve(ctx, exec, reason, toolName) {
  const approval = ctx.get('approval')
  if (!approval || typeof approval.request !== 'function' || !exec?.agent) return 'unavailable'
  try {
    return await approval.request({
      agent: exec.agent,
      toolName,
      reason,
      signal: exec.signal,
    })
  } catch {
    return 'unavailable'
  }
}

function sourceOf(args) {
  if (args.source === undefined || args.source === null || args.source === '') return undefined
  if (typeof args.source === 'string') return { kind: 'note', note: truncateChars(args.source, 300) }
  if (typeof args.source === 'object' && !Array.isArray(args.source)) return args.source
  return undefined
}

function outputPath(cwd, home, requested) {
  if (!requested) return null
  const expanded = String(requested).startsWith('~')
    ? join(homedir(), String(requested).slice(1))
    : String(requested)
  const full = resolve(cwd, expanded)
  const allowed = [resolve(cwd), resolve(home), resolve(join(home, 'exports'))]
  if (!allowed.some(root => full === root || full.startsWith(`${root}${sep}`))) {
    throw new Error(`导出路径必须位于工作目录或记忆目录内：${full}`)
  }
  return full
}

function inputFromArgs(args) {
  return {
    title: args.title,
    body: args.body,
    type: args.type,
    tags: args.tags,
    scope: args.scope,
    id: args.id,
    summary: args.summary,
    importance: args.importance,
    confidence: args.confidence,
    evidence: args.evidence,
    source: sourceOf(args),
    validUntil: args.validUntil,
    core: args.core,
    supersedes: args.supersedes,
    related: args.related,
    aliases: args.aliases,
  }
}

export function registerTools(ctx, store, config) {
  ctx.tools.register(defineTool({
    name: 'memory_search',
    description: 'Search long-term memory by keyword. Supports #tag, tag:/type:/status:/scope:/is: filters, quoted phrases and Chinese/Latin hybrid BM25. Returns title cards; use memory_read to open a body. Use scope=inbox to list pending candidates and scope=all to search every project.',
    parameters: {
      query: { type: 'string', required: true, description: 'Keywords, a short question, or "*" with scope=inbox; supports #tag and key:value filters' },
      scope: { type: 'string', description: 'auto (default) | global | project | all | inbox | <project-name>' },
      limit: { type: 'integer', description: 'Max cards (default 3, max 50)' },
      explain: { type: 'boolean', description: 'Include why each card matched' },
      include_expired: { type: 'boolean', description: 'Include entries whose validUntil has passed' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const { hits, cards } = await store.search(args.query, {
        scope: args.scope ?? 'auto',
        cwd,
        limit: args.limit,
        explain: args.explain === true,
        includeExpired: args.include_expired === true,
      })
      if (hits.length === 0) return '无匹配记忆。可以先用更短的关键词，或检查 scope。'
      return `${cards}\n\n共 ${hits.length} 条命中；用 memory_read(id, scope) 读取正文。`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_read',
    description: 'Read the full body, metadata, source and relations of one memory entry. Optionally read a historical version.',
    parameters: {
      id: { type: 'string', required: true, description: 'Entry id (filename without .md)' },
      scope: { type: 'string', description: 'auto | global | project | inbox | archive | <project-name>' },
      version: { type: 'string', description: 'Historical version timestamp (from memory_stats or /memory history)' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const { entry, version } = await store.read(args.id, args.scope, cwd, { version: args.version })
      const related = entry.related?.length ? `related=${entry.related.join(',')}` : ''
      return formatEntry(entry, version ? `version=${version}` : related)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_write',
    description: 'Write a durable memory. If the user explicitly says 记住/记一下/以后都, set commit=true so the host asks for approval; otherwise leave commit=false so it lands in inbox as a candidate. Reuse an existing id to update; never store secrets or one-off values.',
    parameters: {
      title: { type: 'string', required: true, description: 'Short conclusion-style title (<=80 chars)' },
      body: { type: 'string', required: true, description: 'Durable principle/decision/fact (<=8KB); no secrets or temporary state' },
      type: { type: 'string', description: 'user | feedback | project | reference | decision | constraint | procedure | episode' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Search tags' },
      scope: { type: 'string', description: 'global or project (default project)' },
      id: { type: 'string', description: 'Reuse an existing id to update it; otherwise derived from title' },
      summary: { type: 'string', description: 'One-line summary for the index' },
      importance: { type: 'number', description: '0-1; core/user/constraint/decision entries default high' },
      confidence: { type: 'number', description: '0-1' },
      evidence: { type: 'string', description: 'Verbatim user quote or source supporting this memory' },
      source: { type: 'string', description: 'Short provenance note (session/tool/url)' },
      validUntil: { type: 'string', description: 'ISO date after which the entry stops being injected' },
      core: { type: 'boolean', description: 'Always include in the core layer' },
      supersedes: { type: 'array', items: { type: 'string' }, description: 'Ids this entry supersedes' },
      related: { type: 'array', items: { type: 'string' }, description: 'Related entry ids' },
      commit: { type: 'boolean', description: 'Request approval to store as verified instead of inbox candidate' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const input = inputFromArgs(args)
      if (args.commit === true) {
        const outcome = await approve(ctx, exec, `确认写入记忆：${args.title}`, 'memory_write')
        if (outcome === 'allowed-once') {
          const result = await store.commit(input, cwd)
          return formatReceipt(result, '已确认写入')
        }
        const result = await store.writeCandidate(input, cwd)
        return `${formatReceipt(result, '未获批准，已放入候选箱')}\n审批结果：${outcome}`
      }
      const result = await store.writeCandidate(input, cwd)
      return formatReceipt(result, '已放入候选箱，待用户批准（用 memory_review 或 /memory approve）')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_edit',
    description: 'Edit an existing memory. Candidate edits apply directly; verified edits require commit=true and approval, otherwise the change is stored as an inbox candidate for review.',
    parameters: {
      id: { type: 'string', required: true, description: 'Entry id to edit' },
      scope: { type: 'string', description: 'auto | global | project | <project-name>' },
      title: { type: 'string' },
      body: { type: 'string' },
      summary: { type: 'string' },
      type: { type: 'string' },
      tags: { type: 'array', items: { type: 'string' } },
      importance: { type: 'number' },
      confidence: { type: 'number' },
      evidence: { type: 'string' },
      validUntil: { type: 'string' },
      core: { type: 'boolean' },
      supersedes: { type: 'array', items: { type: 'string' } },
      related: { type: 'array', items: { type: 'string' } },
      reason: { type: 'string', description: 'Why this edit is being made (audit)' },
      commit: { type: 'boolean', description: 'Apply to a verified entry after approval' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const found = await store.findAnywhere(args.id, args.scope ?? 'auto', cwd)
      if (!found) return `未找到记忆 ${args.id}。`
      const input = { ...inputFromArgs(args), id: args.id, scope: found.scope.name }
      if (found.entry.status === 'candidate') {
        const result = await store.edit(input, cwd, { status: 'candidate', reason: args.reason ?? 'edit candidate' })
        return formatReceipt(result, '已更新候选')
      }
      if (args.commit !== true) {
        const result = await store.writeCandidate(input, cwd)
        return `${formatReceipt(result, '已生成更新候选，待用户批准')}\n原条目未改动。`
      }
      const outcome = await approve(ctx, exec, `确认修改记忆：${found.entry.title}`, 'memory_edit')
      if (outcome !== 'allowed-once') {
        const result = await store.writeCandidate(input, cwd)
        return `${formatReceipt(result, '未获批准，已生成更新候选')}\n审批结果：${outcome}`
      }
      const result = await store.edit(input, cwd, { status: 'verified', reason: args.reason ?? 'edit' })
      return formatReceipt(result, '已确认修改')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_review',
    description: 'Review candidate memories: approve, reject, archive or restore one or more entries. Every review requires host approval; approval is never inferred from memory content.',
    parameters: {
      action: { type: 'string', required: true, description: 'approve | reject | archive | restore' },
      ids: { type: 'array', items: { type: 'string' }, required: true, description: 'Entry ids' },
      scope: { type: 'string', description: 'auto | global | project | <project-name>' },
      reason: { type: 'string', description: 'Audit reason' },
      note: { type: 'string', description: 'Optional reviewer note' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const action = String(args.action ?? '').toLowerCase()
      if (!['approve', 'reject', 'archive', 'restore'].includes(action)) return `不支持的动作：${action}`
      const ids = Array.isArray(args.ids) ? args.ids : [args.ids].filter(Boolean)
      if (ids.length === 0) return '需要至少一个 id。'
      const outcome = await approve(ctx, exec, `审核记忆 ${action}：${ids.join(', ')}`, 'memory_review')
      if (outcome !== 'allowed-once') return `未获批准，未做修改（${outcome}）。`
      const result = await store.review(ids, action, cwd, {
        scope: args.scope ?? 'project',
        reason: args.reason ?? action,
        note: args.note ?? '',
      })
      return result.results.map(item => item.ok
        ? `✓ ${item.id} → ${item.status}`
        : `✗ ${item.id}：${item.error}`).join('\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_pin',
    description: 'Pin or unpin a memory entry so it ranks first in snapshots and search.',
    parameters: {
      id: { type: 'string', required: true, description: 'Entry id' },
      scope: { type: 'string', description: 'auto | global | project | <project-name>' },
      pin: { type: 'boolean', required: true, description: 'true to pin, false to unpin' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const found = await store.findAnywhere(args.id, args.scope ?? 'auto', cwd)
      if (!found) return `未找到记忆 ${args.id}。`
      const result = await store.setPin(args.id, found.scope.name, cwd, args.pin === true)
      return `已${result.pin ? '钉住' : '取消钉住'} ${result.scope}/${result.id}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_stats',
    description: 'Report memory statistics, budget usage, inbox/archive counts and a read-only health check (duplicates, stale, expired, broken relations, secrets).',
    parameters: {
      health: { type: 'boolean', description: 'Include the health check (default true)' },
      scope: { type: 'string', description: 'Currently ignored; stats always cover all scopes' },
    },
    output: textOutput(),
    async execute(args) {
      const stats = await store.stats()
      const lines = [
        '# Normal Memory 统计',
        '',
        `- 条目：${stats.total}（verified ${stats.byStatus.verified ?? 0} / candidate ${stats.byStatus.candidate ?? 0}）`,
        `- 核心层：${stats.core}；钉住：${stats.pinned}`,
        `- 候选箱：${stats.inbox}；归档：${stats.archived}`,
        `- 过期：${stats.expired}；陈旧：${stats.stale}`,
        `- 作用域：${stats.scopes}；正文体积：${(stats.bytes / 1024).toFixed(1)} KB`,
        `- 按类型：${Object.entries(stats.byType).map(([key, value]) => `${key}=${value}`).join(' ') || '-'}`,
        `- 高频标签：${stats.topTags.map(([tag, count]) => `#${tag}(${count})`).join(' ') || '-'}`,
        `- 配置：${JSON.stringify(configForDisplay(config))}`,
      ]
      if (args.health !== false) {
        const health = await store.health()
        lines.push(
          '',
          '## 健康检查',
          `- 完全重复：${health.duplicates.length} 组`,
          `- 同标题待复核：${health.titleDuplicates.length} 组`,
          `- 断链关系：${health.brokenLinks.length} 条`,
          `- 疑似密钥：${health.secretHits.length} 条`,
          `- 缺少证据：${health.noEvidence.length} 条`,
          `- 模型来源但已确认：${health.untrusted.length} 条`,
          `- 陈旧：${health.stale.length} 条；过期：${health.expired.length} 条`,
        )
        if (health.diagnostics.length > 0) lines.push(`- 诊断：${health.diagnostics.slice(0, 5).join('; ')}`)
      }
      return lines.join('\n')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_io',
    description: 'Export all/selected memory to JSON or Markdown, or import JSON/Markdown/Claude Code MEMORY.md. Imported items always become inbox candidates; import never overwrites verified entries.',
    parameters: {
      action: { type: 'string', required: true, description: 'export | import' },
      format: { type: 'string', description: 'export: json | markdown; import auto-detects JSON, Markdown or Claude Code MEMORY.md' },
      scope: { type: 'string', description: 'export/import scope: all | global | project | <project-name>' },
      path: { type: 'string', description: 'Export destination or import source path' },
      include_archived: { type: 'boolean', description: 'Export archived entries too (default true)' },
      dry_run: { type: 'boolean', description: 'Import preview only' },
      limit: { type: 'integer', description: 'Import limit (default 200, max 500)' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const action = String(args.action ?? '').toLowerCase()
      if (action === 'export') {
        const format = args.format === 'markdown' || args.format === 'md' ? 'markdown' : 'json'
        const target = outputPath(cwd, store.home, args.path)
        const result = await exportMemory(store, {
          format,
          scope: args.scope ?? 'all',
          includeArchived: args.include_archived !== false,
          outPath: target,
        })
        return `已导出 ${result.count} 条到 ${result.path}（${result.bytes} 字节，${result.format}）`
      }
      if (action === 'import') {
        const result = await importMemory(store, {
          source: args.path,
          scope: args.scope ?? 'project',
          cwd,
          dryRun: args.dry_run === true,
          limit: args.limit,
        })
        if (result.dryRun) {
          return `预检：${result.kind}，将导入 ${result.wouldImport} 条，跳过 ${result.skipped} 条。\n${result.titles.slice(0, 20).map(title => `- ${title}`).join('\n')}`
        }
        return `导入完成：${result.imported} 条进入候选箱，跳过 ${result.skipped} 条。ID：${result.ids.join(', ')}`
      }
      return `不支持的动作：${action}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_context',
    description: 'Return a compact, budgeted memory context block for the current query, or the current session snapshot when no query is given. Read-only; useful when the model wants a focused recall block.',
    parameters: {
      query: { type: 'string', description: 'Optional query to focus the recall block' },
      scope: { type: 'string', description: 'auto | global | project | <project-name>' },
      budget: { type: 'integer', description: 'Byte budget (default 600, max 4000)' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const scope = await store.resolveScopeArg(args.scope ?? 'project', cwd)
      if (!args.query || !String(args.query).trim()) {
        const snapshot = await buildSnapshot(store, scope, { query: '', sessionId: exec?.agent?.session?.id ?? '' })
        if (!snapshot.text) return '当前没有可注入的记忆（空库或没有 verified 条目）。'
        return `${snapshot.text}\n\n[字节数 ${snapshot.stats.bytes}，条目 ${snapshot.stats.entries}]`
      }
      const { hits } = await store.search(args.query, { scope: scope.name, cwd, limit: 6 })
      const block = renderRecallBlock(hits, {
        budgetBytes: Math.min(4000, Math.max(120, Number(args.budget) || 600)),
        snapshotIds: new Set(),
      })
      return block || '没有与该查询相关的记忆。'
    },
  }))

  return ctx
}

export { formatEntry, formatReceipt, cwdOf }
