import { test } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { makeStore, fakeCtx, userMessage } from './helpers.mjs'

register('./mock-loader.mjs', import.meta.url)
const { apply } = await import('../src/index.js')

function exec(sessionId = 'tool-session') {
  return { agent: { session: { id: sessionId } }, signal: new AbortController().signal }
}

async function setup(t, { approval = 'allowed-once' } = {}) {
  const env = await makeStore({ enableMaintenance: false })
  t.after(env.cleanup)
  const fake = fakeCtx({ cwd: env.cwd, approval })
  const store = (await apply(fake.ctx, { home: env.home, enableMaintenance: false })).store
  const tool = (name) => fake.tools.find(item => item.name === name)
  return { env, fake, store, tool }
}

test('memory_write writes directly without approval', async (t) => {
  const { env, store, tool } = await setup(t, { approval: 'rejected' })
  const result = await tool('memory_write').execute({
    title: 'Direct fact', body: '直接写入的正文。', scope: 'global', type: 'reference',
  }, exec())
  assert.match(result, /已写入记忆/)
  assert.equal((await store.read('direct-fact', 'global', env.cwd)).entry.status, 'verified')
  assert.equal((await store.stats()).inbox, 0)
})

test('memory_review requires approval and reports per-id results', async (t) => {
  const { env, store, tool } = await setup(t, { approval: 'allowed-once' })
  const candidate = await store.writeCandidate({ title: 'Review tool', body: '待审批候选。', scope: 'global' }, env.cwd)
  const result = await tool('memory_review').execute({ action: 'approve', ids: [candidate.id], scope: 'global' }, exec())
  assert.match(result, /✓/)
  assert.equal((await store.read(candidate.id, 'global', env.cwd)).entry.status, 'verified')
})

test('memory_review fails closed without approval', async (t) => {
  const { env, store, tool } = await setup(t, { approval: 'cancelled' })
  const candidate = await store.writeCandidate({ title: 'No approve', body: '不应被批准。', scope: 'global' }, env.cwd)
  const result = await tool('memory_review').execute({ action: 'approve', ids: [candidate.id], scope: 'global' }, exec())
  assert.match(result, /未获批准/)
  assert.equal((await store.read(candidate.id, 'inbox', env.cwd)).entry.status, 'candidate')
})

test('memory_edit applies directly and writes history', async (t) => {
  const { env, store, tool } = await setup(t, { approval: 'allowed-once' })
  await store.commit({ title: 'Edit me', body: '原始正文。', scope: 'global' }, env.cwd)
  const edited = await tool('memory_edit').execute({ id: 'edit-me', scope: 'global', body: '直接修改。', reason: 'test' }, exec())
  assert.match(edited, /已修改记忆/)
  assert.equal((await store.read('edit-me', 'global', env.cwd)).entry.body, '直接修改。')
  assert.equal((await store.history('edit-me', 'global', env.cwd)).length, 1)
})

test('memory_edit redacts secrets before writing', async (t) => {
  const { env, store, tool } = await setup(t, { approval: 'allowed-once' })
  await store.commit({ title: 'Edit secret', body: '原始正文。', scope: 'global' }, env.cwd)
  const fakeApiKey = `sk-${'d'.repeat(24)}`
  const result = await tool('memory_edit').execute({
    id: 'edit-secret', scope: 'global', body: `token ${fakeApiKey}`,
  }, exec())
  assert.match(result, /已修改记忆/)
  const body = (await store.read('edit-secret', 'global', env.cwd)).entry.body
  assert.ok(!body.includes(fakeApiKey))
  assert.match(body, /\[REDACTED\]/)
})

test('memory_pin, memory_search, memory_read and memory_stats work', async (t) => {
  const { env, store, tool } = await setup(t)
  await store.commit({ title: 'Searchable fact', body: '可检索的端口 8080。', scope: 'global', tags: ['api'] }, env.cwd)
  const pinned = await tool('memory_pin').execute({ id: 'searchable-fact', scope: 'global', pin: true }, exec())
  assert.match(pinned, /已钉住/)
  const search = await tool('memory_search').execute({ query: '端口', scope: 'global', explain: true }, exec())
  assert.match(search, /Searchable fact/)
  const read = await tool('memory_read').execute({ id: 'searchable-fact', scope: 'global' }, exec())
  assert.match(read, /可检索的端口/)
  const stats = await tool('memory_stats').execute({ health: true }, exec())
  assert.match(stats, /Normal Memory 统计/)
  assert.match(stats, /健康检查/)
})

test('memory_io exports and imports files inside the workspace', async (t) => {
  const { env, store, tool } = await setup(t)
  await store.commit({ title: 'Export me', body: '导出正文。', scope: 'global' }, env.cwd)
  const path = join(env.cwd, 'memory-export.json')
  const exported = await tool('memory_io').execute({ action: 'export', path, scope: 'all', format: 'json' }, exec())
  assert.match(exported, /已导出/)
  const raw = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(raw.entries.length, 1)
  const imported = await tool('memory_io').execute({ action: 'import', path, scope: 'global', dry_run: true }, exec())
  assert.match(imported, /预检/)
  const outside = join(env.cwd, '..', 'outside.json')
  const denied = tool('memory_io').execute({ action: 'export', path: outside, scope: 'all' }, exec())
  await assert.rejects(denied, /导出路径/)
})

test('memory_context returns a focused block', async (t) => {
  const { env, store, tool } = await setup(t)
  await store.commit({ title: 'Context fact', body: '上下文相关的 8080 端口。', scope: 'global' }, env.cwd)
  const block = await tool('memory_context').execute({ query: '8080', scope: 'global', budget: 300 }, exec())
  assert.match(block, /相关记忆/)
  const empty = await tool('memory_context').execute({ query: '不存在的关键词', scope: 'global' }, exec())
  assert.match(empty, /没有/)
})
