import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MemoryStore } from '../src/store.js'
import { runMaintenance } from '../src/maintenance.js'

const config = {
  injectBudgetBytes: 8000,
  projectShare: 0.6,
  cardBudgetBytes: 1200,
  maxCards: 3,
  staleAfterDays: 90,
  enableMaintenance: true,
}

let home
let cwd
let store

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'nm-home-'))
  cwd = await mkdtemp(join(tmpdir(), 'nm-proj-'))
  store = new MemoryStore(home, config)
  await store.init()
})

after(async () => {
  await rm(home, { recursive: true, force: true })
  await rm(cwd, { recursive: true, force: true })
})

test('empty store injects nothing', async () => {
  const snap = await store.buildSnapshot({ name: 'global' }, '')
  assert.equal(snap.text, '')
})

test('commit, search, read roundtrip', async () => {
  const result = await store.commit({ title: 'Use pkexec not sudo', body: 'polkit 全拒绝，sudo 失败，需要 root 用 pkexec。', type: 'feedback', tags: ['linux'], scope: 'global' }, cwd)
  assert.equal(result.status, 'verified')
  const { hits } = await store.search('pkexec', { scope: 'global', cwd })
  assert.ok(hits.some(hit => hit.id === result.id))
  const { entry } = await store.read(result.id, 'global', cwd)
  assert.ok(entry.body.includes('pkexec'))
  assert.equal(store.usage.get('global', result.id).reads, 1)
})

test('candidate stays out of search until committed', async () => {
  const result = await store.writeCandidate({ title: '候选偏好', body: '用户喜欢活泼明丽的配色。', scope: 'global' }, cwd)
  assert.equal(result.status, 'candidate')
  const { hits } = await store.search('配色', { scope: 'global', cwd })
  assert.ok(!hits.some(hit => hit.id === result.id))
  const inbox = await readdir(join(home, 'global', 'inbox'))
  assert.ok(inbox.includes(`${result.id}.md`))
})

test('pin and archive', async () => {
  const { id } = await store.commit({ title: 'Pinned fact', body: '一条需要钉住的事实。', scope: 'global', pin: true }, cwd)
  const pinned = await store.setPin(id, 'global', cwd, true)
  assert.equal(pinned.pin, true)
  await store.archive(id, 'global', cwd, 'test')
  const { hits } = await store.search('钉住', { scope: 'global', cwd })
  assert.ok(!hits.some(hit => hit.id === id))
  const archive = await readdir(join(home, 'global', 'archive'))
  assert.ok(archive.includes(`${id}.md`))
})

test('project scope is created and isolated', async () => {
  const result = await store.commit({ title: '项目约定', body: '本项目只用桌面版 DSH。', scope: 'project' }, cwd)
  assert.notEqual(result.scope, 'global')
  const globalHits = await store.search('桌面版', { scope: 'global', cwd })
  assert.ok(!globalHits.hits.some(hit => hit.id === result.id))
  const autoHits = await store.search('桌面版', { scope: 'auto', cwd })
  assert.ok(autoHits.hits.some(hit => hit.id === result.id))
})

test('snapshot stays within budget', async () => {
  for (let i = 0; i < 60; i += 1) {
    await store.commit({ title: `批量记忆 ${i}`, body: `这是第 ${i} 条用于测试注入预算裁剪的较长记忆内容。`, scope: 'global', id: `bulk-${i}` }, cwd)
  }
  const snap = await store.buildSnapshot({ name: 'global' }, '记忆')
  assert.ok(Buffer.byteLength(snap.text, 'utf8') <= config.injectBudgetBytes)
  assert.ok(snap.text.includes('<normal-memory>'))
})

test('update keeps history', async () => {
  const { id } = await store.commit({ title: '可更新条目', body: '第一版内容。', scope: 'global', id: 'updatable' }, cwd)
  await store.commit({ title: '可更新条目', body: '第二版内容。', scope: 'global', id }, cwd)
  const history = await readdir(join(home, 'global', 'history', id))
  assert.ok(history.length >= 1)
  const { entry } = await store.read(id, 'global', cwd)
  assert.ok(entry.body.includes('第二版'))
})

test('secret write is redacted', async () => {
  const result = await store.commit({ title: '含密钥', body: 'token sk-abcdefghijklmnopqrstuvwx 不该明文保存。', scope: 'global', id: 'secret-entry' }, cwd)
  assert.ok(result.secretHits.length > 0)
  const raw = await readFile(result.path, 'utf8')
  assert.ok(!raw.includes('sk-abcdefghijklmnopqrstuvwx'))
  assert.ok(raw.includes('[REDACTED]'))
})

test('inbox candidates can be listed, read, and approved', async () => {
  const candidate = await store.writeCandidate({ title: '候选审批流程', body: '这条先作为候选。', scope: 'global', id: 'inbox-flow' }, cwd)
  const listed = await store.search('*', { scope: 'inbox', cwd })
  assert.ok(listed.hits.some(hit => hit.id === candidate.id))
  const read = await store.read(candidate.id, 'inbox', cwd)
  assert.equal(read.entry.status, 'candidate')
  await store.commit({ title: '候选审批流程', body: '这条先作为候选。', scope: 'global', id: candidate.id }, cwd)
  const inbox = await readdir(join(home, 'global', 'inbox'))
  assert.ok(!inbox.includes(`${candidate.id}.md`))
  const after = await store.search('*', { scope: 'inbox', cwd })
  assert.ok(!after.hits.some(hit => hit.id === candidate.id))
  const { entry } = await store.read(candidate.id, 'global', cwd)
  assert.equal(entry.status, 'verified')
})

test('maintenance proposes duplicates without deleting', async () => {
  await store.commit({ title: '重复甲', body: '完全相同的正文。', scope: 'global', id: 'dup-a' }, cwd)
  await store.commit({ title: '重复甲', body: '完全相同的正文。', scope: 'global', id: 'dup-b' }, cwd)
  const report = await runMaintenance(store)
  assert.ok(report.duplicates >= 1)
  assert.ok(report.proposals >= 1)
  const entries = await readdir(join(home, 'global', 'entries'))
  assert.ok(entries.includes('dup-a.md'))
  assert.ok(entries.includes('dup-b.md'))
})