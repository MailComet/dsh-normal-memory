import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { resolveHome } from './paths.js'
import { MemoryStore } from './store.js'
import { registerTools } from './tools.js'
import { GUIDE } from './guide.js'

export const name = 'normal-memory'

export const inject = ['tools', 'systemPrompt']

export const Config = z.object({
  home: z.string().default(''),
  injectBudgetBytes: z.number().default(8000),
  projectShare: z.number().default(0.6),
  cardBudgetBytes: z.number().default(1200),
  maxCards: z.number().default(3),
  staleAfterDays: z.number().default(90),
  enableMaintenance: z.boolean().default(true),
})

function safeName(id) {
  return String(id).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80)
}

function lastUserText(messages) {
  if (!Array.isArray(messages)) return ''
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const content = messages[i]?.content
    if (!Array.isArray(content)) continue
    const text = content.filter(block => block.type === 'text').map(block => block.text).join('\n')
    if (text.trim()) return text
  }
  return ''
}

function hasSnapshot(session, digest) {
  try {
    const nodes = session.surface?.nodes ?? []
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const event = session.eventAt(nodes[i])
      if (event?.type === 'user/message' && event.data?.source?.kind === 'normal-memory') {
        return event.data.source.digest === digest
      }
    }
  } catch { /* surface unreadable; re-inject */ }
  return false
}

export async function apply(ctx, config) {
  const home = resolveHome(config.home)
  const store = new MemoryStore(home, config)
  await store.init()

  ctx.systemPrompt.section({
    name: 'normal-memory:guide',
    order: 4000,
    text: GUIDE,
    interpolate: false,
  })

  registerTools(ctx, store, config)

  const snapshots = new WeakMap()
  const snapshotDir = join(home, 'state', 'snapshots')
  await mkdir(snapshotDir, { recursive: true })

  ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || signal.aborted) return decision
    const session = agent.session
    let snap = snapshots.get(session)
    if (!snap) {
      let cwd = process.cwd()
      const workingDirectory = ctx.get('workingDirectory')
      if (workingDirectory) {
        try { cwd = await workingDirectory.ensure(agent, signal) } catch { /* keep fallback */ }
      }
      const scope = await store.resolveScopeArg('project', cwd)
      const query = lastUserText(messages)
      const file = join(snapshotDir, `${safeName(session.id)}.json`)
      try {
        const persisted = JSON.parse(await readFile(file, 'utf8'))
        if (typeof persisted.text === 'string') snap = persisted
      } catch { /* build fresh */ }
      if (!snap) {
        snap = await store.buildSnapshot(scope, query)
        await writeFile(file, JSON.stringify(snap), 'utf8').catch(() => {})
      }
      snapshots.set(session, snap)
      void store.maybeMaintenance().catch(error => ctx.logger?.warn?.('normal-memory maintenance failed: %o', error))
    }
    if (!snap.text) return decision
    if (hasSnapshot(session, snap.digest)) return decision
    const message = createUserMessage({
      content: [{ type: 'text', text: snap.text }],
      source: { kind: 'normal-memory', form: 'snapshot', digest: snap.digest },
    })
    return { ...decision, messages: [...decision.messages, message] }
  })
}