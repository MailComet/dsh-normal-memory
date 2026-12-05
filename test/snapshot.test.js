import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeStore, seed } from './helpers.mjs'
import { buildSnapshot, renderCoreProjection, renderRecallBlock, loadSnapshot, saveSnapshot } from '../src/snapshot.js'

test('empty store produces zero bytes', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  const snapshot = await buildSnapshot(env.store, scope, { sessionId: 's1' })
  assert.equal(snapshot.text, '')
  assert.equal(snapshot.digest, '')
})

test('snapshot includes project index and inbox hint', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await seed(env.store, env.cwd)
  await env.store.writeCandidate({ title: 'Candidate', body: '候选提示。', scope: 'project' }, env.cwd)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  const snapshot = await buildSnapshot(env.store, scope, { query: '端口', sessionId: 's1', includeCore: false })
  assert.match(snapshot.text, /<normal-memory>/)
  assert.match(snapshot.text, /项目索引/)
  assert.match(snapshot.text, /API port 8080/)
  assert.match(snapshot.text, /待审：1 条/)
  assert.ok(snapshot.ids.length >= 1)
  assert.ok(Buffer.byteLength(snapshot.text, 'utf8') <= 8000)
})

test('includeCore true adds core section', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await seed(env.store, env.cwd)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  const snapshot = await buildSnapshot(env.store, scope, { includeCore: true, sessionId: 's1' })
  assert.match(snapshot.text, /全局核心/)
  assert.match(snapshot.text, /Use pkexec not sudo/)
})

test('core projection contains pinned/constraint entries and respects budget', async (t) => {
  const env = await makeStore({ coreProjectionBytes: 180 })
  t.after(env.cleanup)
  await seed(env.store, env.cwd)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  const projection = renderCoreProjection(env.store, scope, { budgetBytes: 180 })
  assert.match(projection, /核心记忆/)
  assert.match(projection, /pkexec/)
  assert.ok(Buffer.byteLength(projection, 'utf8') <= 180)
})

test('handoff line appears for a previous session', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await seed(env.store, env.cwd)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  await env.store.recordHandoff(scope.name, { sessionId: 'old-session', turn: 4, text: '上次停在 API 端口配置。' })
  const snapshot = await buildSnapshot(env.store, scope, { sessionId: 'new-session', includeCore: false })
  assert.match(snapshot.text, /API 端口配置/)
})

test('snapshot digest is stable for the same state', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await seed(env.store, env.cwd)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  const a = await buildSnapshot(env.store, scope, { sessionId: 's1', query: '端口' })
  const b = await buildSnapshot(env.store, scope, { sessionId: 's1', query: '端口' })
  assert.equal(a.digest, b.digest)
  assert.equal(a.text, b.text)
})

test('recall block excludes entries already in the snapshot and respects budget', () => {
  const hits = [
    { scope: 'global', id: 'a', title: 'Alpha', summary: 'one' },
    { scope: 'global', id: 'b', title: 'Beta', summary: 'two' },
    { scope: 'global', id: 'c', title: 'Gamma', summary: 'three' },
  ]
  const block = renderRecallBlock(hits, { budgetBytes: 120, snapshotIds: new Set(['global:a']) })
  assert.ok(block.includes('Beta') || block.includes('Gamma'))
  assert.ok(!block.includes('Alpha'))
  assert.ok(Buffer.byteLength(block, 'utf8') <= 120)
})

test('snapshots persist and reload', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await seed(env.store, env.cwd)
  const scope = await env.store.resolveScopeArg('project', env.cwd)
  const snapshot = await buildSnapshot(env.store, scope, { sessionId: 'persist-1' })
  await saveSnapshot(env.home, 'persist-1', snapshot)
  const loaded = await loadSnapshot(env.home, 'persist-1')
  assert.equal(loaded.digest, snapshot.digest)
  assert.equal(loaded.text, snapshot.text)
})
