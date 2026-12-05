import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeConfig } from '../src/config.js'
import { MemoryStore } from '../src/store.js'

export async function tempDir(prefix = 'nm-test-') {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function makeStore(overrides = {}) {
  const home = await tempDir('nm-home-')
  const cwd = await tempDir('nm-proj-')
  const store = new MemoryStore(home, normalizeConfig({ home, enableMaintenance: false, ...overrides }))
  await store.init()
  return {
    home,
    cwd,
    store,
    async cleanup() {
      await rm(home, { recursive: true, force: true })
      await rm(cwd, { recursive: true, force: true })
    },
  }
}

export async function seed(store, cwd) {
  await store.commit({
    title: 'Use pkexec not sudo',
    body: '需要 root 时用 pkexec，不要用 sudo。',
    type: 'constraint',
    tags: ['linux'],
    importance: 0.9,
    evidence: 'user said',
    scope: 'global',
  }, cwd)
  await store.commit({
    title: 'API port 8080',
    body: '本项目 API 端口是 8080，绑定 127.0.0.1。',
    type: 'project',
    tags: ['api'],
    importance: 0.6,
    evidence: 'package.json',
    scope: 'project',
  }, cwd)
  await store.commit({
    title: 'Deploy path',
    body: '部署目录是 /srv/app，使用 systemd。',
    type: 'reference',
    tags: ['deploy'],
    importance: 0.4,
    scope: 'project',
  }, cwd)
}

export function fakeCtx({ approval = 'allowed-once', cwd = process.cwd(), llm = undefined } = {}) {
  const sections = []
  const contexts = []
  const tools = []
  const commands = []
  const listeners = {}
  const warnings = []
  const ctx = {
    systemPrompt: {
      section: (section) => { sections.push(section); return () => {} },
      context: (context) => { contexts.push(context); return () => {} },
    },
    tools: { register: (tool) => { tools.push(tool); return () => {} } },
    workingDirectory: {
      get: () => cwd,
      ensure: async () => cwd,
    },
    get: (name) => {
      if (name === 'approval') {
        if (approval === null) return undefined
        return { request: async () => (typeof approval === 'function' ? approval() : approval) }
      }
      if (name === 'commands') {
        return { register: (definition) => { commands.push(definition); return () => {} } }
      }
      if (name === 'workingDirectory') return ctx.workingDirectory
      if (name === 'llm') return llm
      return undefined
    },
    on: (event, listener) => {
      listeners[event] = listeners[event] ?? []
      listeners[event].push(listener)
      return () => {}
    },
    logger: { warn: (...args) => { warnings.push(args) }, info: () => {} },
  }
  return { ctx, sections, contexts, tools, commands, listeners, warnings }
}

export function userMessage(text, source = { kind: 'user' }) {
  return { role: 'user', content: [{ type: 'text', text }], source }
}

export function assistantMessage(text) {
  return { role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'p', model: 'm' } }
}
