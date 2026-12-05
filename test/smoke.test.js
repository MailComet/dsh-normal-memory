import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeStore, fakeCtx, userMessage, assistantMessage } from './helpers.mjs'

register('./mock-loader.mjs', import.meta.url)
const { apply, name } = await import('../src/index.js')

function fakeSession(id = 'session-smoke') {
  const session = {
    id,
    header: {},
    surface: { nodes: [] },
    eventAt: () => undefined,
  }
  return session
}

test('plugin registers guide, 9 tools, 2 contexts and /memory', async (t) => {
  const env = await makeStore({ enableMaintenance: false })
  t.after(env.cleanup)
  const { ctx, sections, tools, contexts, commands } = fakeCtx({ cwd: env.cwd })
  await apply(ctx, { home: env.home, enableMaintenance: false })
  assert.equal(name, 'normal-memory')
  assert.ok(sections.some(section => section.name === 'normal-memory:guide'))
  assert.deepEqual(tools.map(tool => tool.name).sort(), [
    'memory_context', 'memory_edit', 'memory_io', 'memory_pin', 'memory_read',
    'memory_review', 'memory_search', 'memory_stats', 'memory_write',
  ])
  assert.ok(contexts.some(context => context.name === 'normal-memory:core'))
  assert.ok(contexts.some(context => context.name === 'normal-memory:recall'))
  assert.equal(commands[0].name, 'memory')
})

test('pre-step injects a frozen snapshot once and core projection is available', async (t) => {
  const env = await makeStore({ enableMaintenance: false })
  t.after(env.cleanup)
  const { ctx, contexts, listeners } = fakeCtx({ cwd: env.cwd })
  const store = (await apply(ctx, { home: env.home, enableMaintenance: false })).store
  await store.commit({ title: 'Use pkexec', body: '需要 root 时用 pkexec。', scope: 'global', type: 'constraint', importance: 0.9 }, env.cwd)
  await store.commit({ title: 'API port', body: '端口是 8080。', scope: 'project', type: 'project' }, env.cwd)

  const session = fakeSession()
  const agent = { session }
  const message = userMessage('pkexec 端口怎么配')
  const payload = { agent, messages: [message], signal: new AbortController().signal }
  const next = async () => ({ kind: 'proceed', messages: [message] })
  const first = await listeners['agent/pre-step'][0](payload, next)
  const injected = first.messages.find(item => item.source?.kind === 'normal-memory')
  assert.ok(injected, 'snapshot injected')
  assert.match(injected.content[0].text, /API port/)
  assert.equal(injected.source.form, 'snapshot')

  const core = contexts.find(context => context.name === 'normal-memory:core')
  const coreText = core.text({ session })
  assert.match(coreText, /Use pkexec/)

  session.surface.nodes = [1]
  session.eventAt = () => ({ type: 'user/message', data: injected })
  const second = await listeners['agent/pre-step'][0](payload, next)
  assert.ok(!second.messages.some(item => item.source?.kind === 'normal-memory'), 'no duplicate injection')
})

test('turn end writes handoff and captures heuristic candidates', async (t) => {
  const env = await makeStore({ enableMaintenance: false, autoCapture: 'heuristic' })
  t.after(env.cleanup)
  const { ctx, listeners } = fakeCtx({ cwd: env.cwd })
  const store = (await apply(ctx, { home: env.home, enableMaintenance: false, autoCapture: 'heuristic' })).store
  const session = fakeSession('session-turn')
  const agent = { session }
  const payload = { agent, messages: [userMessage('记住：以后部署都用 systemd。')], signal: new AbortController().signal }
  const next = async () => ({ kind: 'proceed', messages: payload.messages })
  await listeners['agent/pre-step'][0](payload, next)

  const eventListener = listeners['session/event'][0]
  eventListener(session, { type: 'assistant/message', data: { message: assistantMessage('好的，已记录部署方式。') } })
  eventListener(session, { type: 'turn/end', data: { turn: 1 } })
  await new Promise(resolve => setTimeout(resolve, 80))

  const scope = await store.resolveScopeArg('project', env.cwd)
  const handoff = await store.readHandoff(scope.name)
  assert.ok(handoff)
  assert.match(handoff.text, /systemd|部署方式/)
  const inbox = await store.listInbox('inbox', env.cwd)
  assert.ok(inbox.some(item => /systemd/.test(item.body)))
})

test('plugin tolerates missing commands service and approval service', async (t) => {
  const env = await makeStore({ enableMaintenance: false })
  t.after(env.cleanup)
  const { ctx, tools } = fakeCtx({ cwd: env.cwd, approval: null })
  const baseGet = ctx.get
  ctx.get = (name) => name === 'commands' ? undefined : baseGet(name)
  await apply(ctx, { home: env.home, enableMaintenance: false })
  const tool = tools.find(item => item.name === 'memory_write')
  const result = await tool.execute(
    { title: 'No approval', body: '审批不可用时应回退到候选箱。', scope: 'global', commit: true },
    { agent: { session: fakeSession('no-approval') }, signal: new AbortController().signal },
  )
  assert.match(result, /候选箱/)
})
