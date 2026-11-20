import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

register('./mock-loader.mjs', import.meta.url)
const { apply, name } = await import('../src/index.js')
const { MemoryStore } = await import('../src/store.js')

const config = {
  home: '',
  injectBudgetBytes: 8000,
  projectShare: 0.6,
  cardBudgetBytes: 1200,
  maxCards: 3,
  staleAfterDays: 90,
  enableMaintenance: false,
}

let home
let cwd
let ctx
let listeners
let sections
let tools
let session
let approvalCalls

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'nm-smoke-home-'))
  cwd = await mkdtemp(join(tmpdir(), 'nm-smoke-proj-'))
  const seed = new MemoryStore(home, config)
  await seed.init()
  await seed.commit({ title: 'Use pkexec not sudo', body: '需要 root 时用 pkexec。', scope: 'global', tags: ['linux'] }, cwd)

  listeners = {}
  sections = []
  tools = []
  approvalCalls = []
  session = { id: 'session-smoke', surface: { nodes: [] }, eventAt: () => undefined }
  ctx = {
    systemPrompt: { section: (section) => { sections.push(section); return () => {} } },
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    workingDirectory: { ensure: async () => cwd },
    get: (service) => {
      if (service === 'approval') return { request: async (req) => { approvalCalls.push(req); return 'allowed-once' } }
      if (service === 'workingDirectory') return { ensure: async () => cwd }
      return undefined
    },
    on: (event, fn) => { listeners[event] = fn },
    logger: { warn: () => {} },
  }
  await apply(ctx, { ...config, home })
})

after(async () => {
  await rm(home, { recursive: true, force: true })
  await rm(cwd, { recursive: true, force: true })
})

test('plugin registers guide section and four tools', () => {
  assert.equal(name, 'normal-memory')
  assert.ok(sections.some(section => section.name === 'normal-memory:guide'))
  const names = tools.map(tool => tool.name).sort()
  assert.deepEqual(names, ['memory_pin', 'memory_read', 'memory_search', 'memory_write'])
})

test('pre-step injects a frozen snapshot once', async () => {
  const userMessage = { role: 'user', content: [{ type: 'text', text: 'pkexec 怎么用' }], source: { kind: 'user' } }
  const next = async () => ({ kind: 'proceed', messages: [userMessage] })
  const payload = { agent: { session }, messages: [userMessage], signal: new AbortController().signal }

  const first = await listeners['agent/pre-step'](payload, next)
  const injected = first.messages.find(message => message.source?.kind === 'normal-memory')
  assert.ok(injected, 'snapshot injected')
  assert.ok(injected.content[0].text.includes('pkexec'))

  session.surface.nodes = [0]
  session.eventAt = () => ({ type: 'user/message', data: injected })
  const second = await listeners['agent/pre-step'](payload, next)
  assert.ok(!second.messages.some(message => message.source?.kind === 'normal-memory'), 'no duplicate injection')
})

test('memory_write with commit requests approval and stores verified', async () => {
  const tool = tools.find(item => item.name === 'memory_write')
  const result = await tool.execute(
    { title: '审批写入', body: '经用户批准的事实。', scope: 'global', commit: true },
    { agent: { session }, signal: new AbortController().signal },
  )
  assert.equal(approvalCalls.length, 1)
  assert.ok(result.includes('已确认写入'))
  const entries = await readdir(join(home, 'global', 'entries'))
  assert.ok(entries.some(file => file.includes('审批') || file.startsWith('m-')))
})

test('memory_search returns cards', async () => {
  const tool = tools.find(item => item.name === 'memory_search')
  const result = await tool.execute({ query: 'pkexec', scope: 'global' }, { agent: { session }, signal: new AbortController().signal })
  assert.ok(result.includes('pkexec'))
})