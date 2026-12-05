import z from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { resolveHome } from './paths.js'
import { MemoryStore } from './store.js'
import { registerTools } from './tools.js'
import { registerCommands } from './commands.js'
import { registerReviewApi } from './api.js'
import { GUIDE } from './guide.js'
import { renderCoreProjection, renderRecallBlock } from './snapshot.js'
import { parseQuery, isMemoryTrigger, isMemoryQuestion } from './tokenizer.js'
import { captureTurn, captureWithLlm } from './capture.js'
import { normalizeConfig } from './config.js'
import { sha256 } from './guard.js'
import { SNAPSHOT_SOURCE } from './version.js'

export const name = 'normal-memory'

export const inject = ['tools', 'systemPrompt']

export const Config = z.object({
  home: z.string().default(''),
  injectBudgetBytes: z.number().default(8000),
  coreProjectionBytes: z.number().default(900),
  projectShare: z.number().default(0.6),
  cardBudgetBytes: z.number().default(1200),
  maxCards: z.number().default(3),
  staleAfterDays: z.number().default(90),
  enableMaintenance: z.boolean().default(true),
  autoCapture: z.string().default('heuristic'),
  autoRecall: z.string().default('trigger'),
  recallBudgetBytes: z.number().default(600),
  maxBodyBytes: z.number().default(8192),
  maxTitleChars: z.number().default(80),
  handoff: z.boolean().default(true),
  enableCommands: z.boolean().default(true),
  autoCaptureMaxPerDay: z.number().default(20),
  autoCaptureMaxPerTurn: z.number().default(3),
  llmCaptureProvider: z.string().default(''),
  llmCaptureModel: z.string().default(''),
  llmCaptureMaxPerDay: z.number().default(20),
  llmCaptureMinTurnGap: z.number().default(3),
  language: z.string().default('zh'),
})

function textBlocks(content) {
  if (!Array.isArray(content)) return String(content ?? '')
  return content
    .filter(block => block?.type === 'text')
    .map(block => String(block.text ?? ''))
    .join('\n')
    .trim()
}

function isHumanMessage(message) {
  if (!message || message.role !== 'user') return false
  const kind = message.source?.kind
  return kind === undefined || kind === 'user'
}

function lastHumanText(messages) {
  if (!Array.isArray(messages)) return ''
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (!isHumanMessage(message)) continue
    const text = textBlocks(message.content)
    if (text) return text
  }
  return ''
}

function hasSnapshot(session, digest) {
  if (!digest) return false
  try {
    const nodes = session?.surface?.nodes ?? []
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const event = session.eventAt?.(nodes[i])
      if (event?.type !== 'user/message') continue
      const source = event.data?.source
      if (source?.kind === SNAPSHOT_SOURCE) return source.digest === digest
    }
  } catch { /* unreadable surface; re-inject */ }
  return false
}

function sessionOf(context) {
  return context?.agent?.session ?? context?.session ?? null
}

async function ensureCwd(ctx, agent, signal) {
  const workingDirectory = ctx.get('workingDirectory')
  if (agent && workingDirectory) {
    try { return await workingDirectory.ensure(agent, signal) } catch { /* fall through */ }
  }
  return process.cwd()
}

function shouldRecall(parsed, snapshot, mode) {
  if (mode === 'off') return false
  if (!parsed.terms.length) return false
  if (mode === 'always') return true
  if (parsed.trigger || parsed.memoryQuestion || isMemoryTrigger(parsed.raw) || isMemoryQuestion(parsed.raw)) return true
  // Trigger mode: only when the question is mostly about terms the frozen index does not show.
  const indexText = String(snapshot?.text ?? '').toLowerCase()
  if (!indexText) return true
  const missing = parsed.terms.filter(term => !indexText.includes(term))
  return missing.length >= Math.max(2, Math.ceil(parsed.terms.length * 0.7))
}

async function computeRecall(store, scope, cwd, query, snapshot, config) {
  const mode = store.effective('autoRecall') ?? config.autoRecall
  if (!query || mode === 'off') return { text: '', at: Date.now() }
  const parsed = parseQuery(query)
  if (!shouldRecall(parsed, snapshot, mode)) return { text: '', at: Date.now() }
  const limit = Math.max(3, Math.min(8, config.maxCards ?? 3))
  const { hits } = await store.search(query, { scope: scope.name, cwd, limit })
  const text = renderRecallBlock(hits, {
    budgetBytes: config.recallBudgetBytes ?? 600,
    snapshotIds: new Set(snapshot?.ids ?? []),
  })
  return { text, at: Date.now(), queryHash: sha256(query), hits: hits.length }
}

export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const home = resolveHome(config.home)
  const store = new MemoryStore(home, config)
  await store.init()

  // The core projection is recomputed per turn and lives outside history. Older hosts that
  // do not expose systemPrompt.context fall back to including core in the frozen snapshot.
  const supportsContext = typeof ctx.systemPrompt?.context === 'function'
  config.coreProjection = supportsContext
  store.config.coreProjection = supportsContext

  ctx.systemPrompt.section({
    name: 'normal-memory:guide',
    order: 4000,
    text: GUIDE,
    interpolate: false,
  })

  registerTools(ctx, store, config)
  registerCommands(ctx, store, config)
  registerReviewApi(ctx, store)

  /** @type {Map<string, {scope: object, cwd: string, at: number}>} */
  const sessionScopes = new Map()
  /** @type {Map<string, {text: string, snapshot: object | null}>} */
  const lastQueries = new Map()
  /** @type {Map<string, object>} */
  const snapshots = new Map()
  /** @type {Map<string, {text: string, at: number}>} */
  const recallBlocks = new Map()
  /** @type {Map<string, {human: object[], assistant: string[], turn: number}>} */
  const buffers = new Map()
  const runtime = { sessionScopes, lastQueries, snapshots, recallBlocks, buffers }

  if (supportsContext) {
    ctx.systemPrompt.context({
      name: 'normal-memory:core',
      order: 945,
      interpolate: false,
      text: (context) => {
        const session = sessionOf(context)
        if (!session || session.header?.origin === 'subagent') return ''
        const state = sessionScopes.get(String(session.id))
        if (!state) return ''
        try {
          return renderCoreProjection(store, state.scope, { budgetBytes: config.coreProjectionBytes })
        } catch { return '' }
      },
    })

    ctx.systemPrompt.context({
      name: 'normal-memory:recall',
      order: 946,
      interpolate: false,
      text: (context) => {
        const session = sessionOf(context)
        if (!session || session.header?.origin === 'subagent') return ''
        return recallBlocks.get(String(session.id))?.text ?? ''
      },
    })
  }

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision?.kind === 'reject' || payload.signal?.aborted) return decision
    try {
      const agent = payload.agent
      const session = agent?.session
      if (!session || session.header?.origin === 'subagent') return decision
      const sid = String(session.id)
      const cwd = await ensureCwd(ctx, agent, payload.signal)
      const scope = await store.resolveScopeArg('project', cwd)
      sessionScopes.set(sid, { scope, cwd, at: Date.now() })
      const messages = decision?.messages ?? payload.messages ?? []
      const query = lastHumanText(messages)
      lastQueries.set(sid, { text: query, at: Date.now() })

      const buffer = buffers.get(sid) ?? { human: [], assistant: [], turn: 0 }
      for (const message of messages) {
        if (isHumanMessage(message)) buffer.human.push(message)
      }
      buffers.set(sid, buffer)

      let snap = snapshots.get(sid)
      if (!snap) {
        snap = await store.ensureSnapshot(sid, scope, query)
        snap.attemptedAt = Date.now()
        snapshots.set(sid, snap)
      } else if (!snap.text && Date.now() - (snap.attemptedAt ?? 0) > 60_000) {
        snap = await store.ensureSnapshot(sid, scope, query, { force: true })
        snap.attemptedAt = Date.now()
        snapshots.set(sid, snap)
      }

      if (snap.text && !hasSnapshot(session, snap.digest)) {
        const message = createUserMessage({
          content: [{ type: 'text', text: snap.text }],
          source: {
            kind: SNAPSHOT_SOURCE,
            form: 'snapshot',
            version: 2,
            digest: snap.digest,
            scope: scope.name,
          },
        })
        return { ...decision, messages: [...messages, message] }
      }

      if (config.autoRecall !== 'off') {
        const recall = await computeRecall(store, scope, cwd, query, snap, config)
        recallBlocks.set(sid, recall)
      }

      void store.maybeMaintenance().catch(error => ctx.logger?.warn?.('normal-memory maintenance failed: %o', error))
      return decision
    } catch (error) {
      ctx.logger?.warn?.('normal-memory pre-step failed: %o', error)
      return decision
    }
  })

  ctx.on('session/event', (session, event) => {
    try {
      if (!session || session.header?.origin === 'subagent') return
      const sid = String(session.id)
      if (event?.type === 'assistant/message') {
        const text = textBlocks(event.data?.message?.content)
        if (text) {
          const buffer = buffers.get(sid) ?? { human: [], assistant: [], turn: 0 }
          buffer.assistant.push(text)
          if (buffer.assistant.length > 8) buffer.assistant.shift()
          buffers.set(sid, buffer)
        }
        return
      }
      if (event?.type !== 'turn/end') return
      const turn = Number(event.data?.turn) || 0
      const buffer = buffers.get(sid) ?? { human: [], assistant: [], turn }
      buffer.turn = turn
      buffers.delete(sid)
      void handleTurnEnd(ctx, store, config, session, turn, buffer, runtime).catch(error => {
        ctx.logger?.warn?.('normal-memory turn capture failed: %o', error)
      })
    } catch (error) {
      ctx.logger?.warn?.('normal-memory session event failed: %o', error)
    }
  })

  ctx.on('agent/disposed', ({ agent }) => {
    const sid = String(agent?.session?.id ?? '')
    if (!sid) return
    sessionScopes.delete(sid)
    lastQueries.delete(sid)
    snapshots.delete(sid)
    recallBlocks.delete(sid)
    buffers.delete(sid)
  })

  // Cordis treats a plugin's return value as a disposable effect. A function is valid;
  // attaching the store is useful to tests and to host-side diagnostics without making the
  // store a second source of truth.
  const dispose = () => {}
  dispose.store = store
  return dispose
}

async function handleTurnEnd(ctx, store, config, session, turn, buffer, runtime) {
  const sid = String(session.id)
  let state = runtime.sessionScopes.get(sid)
  if (!state) {
    const cwd = session.header?.cwd ? String(session.header.cwd) : process.cwd()
    const scope = await store.resolveScopeArg('project', cwd)
    state = { scope, cwd, at: Date.now() }
    runtime.sessionScopes.set(sid, state)
  }
  const scope = state.scope
  const lastQuery = runtime.lastQueries.get(sid)?.text ?? ''
  const assistant = lastAssistantTextFromBuffer(buffer)
  const handoff = assistant.length >= 16 ? truncateForHandoff(assistant) : truncateForHandoff(lastQuery)
  if (handoff) {
    await store.recordHandoff(scope.name, { sessionId: sid, turn, text: handoff })
  }

  const mode = store.effective('autoCapture') ?? config.autoCapture
  if (mode === 'heuristic') {
    await captureTurn(store, { scope, sessionId: sid, turn, messages: buffer.human, sourceKind: 'auto' })
  } else if (mode === 'llm') {
    const selection = session.requestHeader?.()?.config ?? null
    await captureWithLlm(ctx, store, {
      scope, sessionId: sid, turn,
      messages: [...buffer.human, ...buffer.assistant.map(text => ({ role: 'assistant', content: text }))],
      modelSelection: selection,
    })
  }
  await store.usage.flush()
}

function lastAssistantTextFromBuffer(buffer) {
  const text = buffer.assistant?.[buffer.assistant.length - 1] ?? ''
  return String(text ?? '').trim()
}

function truncateForHandoff(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 180)
}
