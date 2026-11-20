import { defineTool } from '@deepseek-ai/dsh-tools'

function textOutput(render) {
  return {
    schema: { type: 'string' },
    render: (_args, value) => [{ type: 'text', text: String(value) }],
  }
}

async function cwdOf(ctx, exec) {
  const workingDirectory = ctx.get('workingDirectory')
  if (exec.agent && workingDirectory) {
    try {
      return await workingDirectory.ensure(exec.agent, exec.signal)
    } catch { /* fall through */ }
  }
  return process.cwd()
}

export function registerTools(ctx, store, config) {
  ctx.tools.register(defineTool({
    name: 'memory_search',
    description: 'Search long-term memory by keyword (Chinese bigram BM25). Returns up to a few title cards; use memory_read to open a body.',
    parameters: {
      query: { type: 'string', required: true, description: 'Search keywords or a short question; use "*" with scope=inbox to list pending candidates' },
      scope: { type: 'string', description: 'auto (global + current project), global, project, all, inbox, or a project name' },
      limit: { type: 'integer', description: 'Max cards to return' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const { hits, cards } = await store.search(args.query, { scope: args.scope ?? 'auto', cwd, limit: args.limit })
      if (hits.length === 0) return '无匹配记忆。'
      return `${cards}\n\n共 ${hits.length} 条命中；用 memory_read(id, scope) 读取正文。`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_read',
    description: 'Read the full body and metadata of one memory entry by id.',
    parameters: {
      id: { type: 'string', required: true, description: 'Entry id (filename without .md)' },
      scope: { type: 'string', description: 'global, project, inbox, or a project name; defaults to current project' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const { entry } = await store.read(args.id, args.scope, cwd)
      const tags = entry.tags.join(', ')
      return `[${entry.scope}/${entry.id}] ${entry.title}\ntype=${entry.type} status=${entry.status} pin=${entry.pin} tags=${tags}\nupdated=${entry.updated}${entry.validUntil ? ` validUntil=${entry.validUntil}` : ''}\n\n${entry.body}`
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_write',
    description: 'Write a durable memory. If the user explicitly says 记住/记一下/以后都, set commit=true so the host asks for approval; otherwise leave commit false and it lands in the inbox as a candidate. Reuse the same id when approving an existing candidate.',
    parameters: {
      title: { type: 'string', required: true, description: 'Short conclusion-style title (<=60 chars)' },
      body: { type: 'string', required: true, description: 'Durable principle/decision/fact (<=4096 bytes); no secrets or one-off values' },
      type: { type: 'string', description: 'user | feedback | project | reference' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Search tags' },
      scope: { type: 'string', description: 'global or project (default project)' },
      id: { type: 'string', description: 'Reuse an existing id to update it; otherwise derived from title' },
      summary: { type: 'string', description: 'One-line summary for the index' },
      pin: { type: 'boolean', description: 'Pin to prioritize injection' },
      validUntil: { type: 'string', description: 'ISO date after which the entry stops being injected' },
      evidence: { type: 'string', description: 'Verbatim user quote or source supporting this memory' },
      commit: { type: 'boolean', description: 'Request approval to store as confirmed instead of inbox candidate' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      if (args.commit === true) {
        const approval = ctx.get('approval')
        if (approval && exec.agent) {
          const outcome = await approval.request({
            agent: exec.agent,
            toolName: 'memory_write',
            reason: `确认写入记忆：${args.title}`,
            signal: exec.signal,
          })
          if (outcome === 'allowed-once') {
            const result = await store.commit(args, cwd)
            return formatReceipt(result, '已确认写入')
          }
          const result = await store.writeCandidate(args, cwd)
          return `${formatReceipt(result, '未获批准，已放入候选箱')}\n审批结果：${outcome}`
        }
        const result = await store.writeCandidate(args, cwd)
        return `${formatReceipt(result, '审批不可用，已放入候选箱')}`
      }
      const result = await store.writeCandidate(args, cwd)
      return formatReceipt(result, '已放入候选箱，待用户批准')
    },
  }))

  ctx.tools.register(defineTool({
    name: 'memory_pin',
    description: 'Pin or unpin a confirmed memory entry to prioritize its injection.',
    parameters: {
      id: { type: 'string', required: true, description: 'Entry id' },
      scope: { type: 'string', description: 'global, project, or a project name' },
      pin: { type: 'boolean', required: true, description: 'true to pin, false to unpin' },
    },
    output: textOutput(),
    async execute(args, exec) {
      const cwd = await cwdOf(ctx, exec)
      const result = await store.setPin(args.id, args.scope, cwd, args.pin)
      return `已${result.pin ? '钉住' : '取消钉住'} ${result.scope}/${result.id}`
    },
  }))
}

function formatReceipt(result, label) {
  const secret = result.secretHits && result.secretHits.length > 0 ? `\n注意：检测到敏感内容并已脱敏（${result.secretHits.length} 处）。` : ''
  return `${label}：${result.scope}/${result.id}（${result.status}）${secret}`
}