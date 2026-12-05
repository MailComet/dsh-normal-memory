import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { makeStore, tempDir } from './helpers.mjs'
import { exportMemory, importMemory } from '../src/importer.js'

test('JSON export/import round-trips through the inbox', async (t) => {
  const source = await makeStore()
  t.after(source.cleanup)
  await source.store.commit({ title: 'Global rule', body: '全局规则正文。', scope: 'global', type: 'constraint' }, source.cwd)
  await source.store.commit({ title: 'Project fact', body: '项目事实正文。', scope: 'project', type: 'project' }, source.cwd)
  const exported = await exportMemory(source.store, { format: 'json', scope: 'all' })
  assert.equal(exported.count, 2)
  const raw = JSON.parse(await readFile(exported.path, 'utf8'))
  assert.equal(raw.format, 'normal-memory')
  assert.equal(raw.entries.length, 2)

  const target = await makeStore()
  t.after(target.cleanup)
  const imported = await importMemory(target.store, { source: exported.path, scope: 'global', cwd: target.cwd })
  assert.equal(imported.imported, 2)
  assert.equal((await target.store.stats()).inbox, 2)
  const inbox = await target.store.listInbox('inbox', target.cwd)
  assert.ok(inbox.some(item => item.title === 'Global rule'))
})

test('Markdown export contains readable sections and can be re-imported', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await env.store.commit({ title: 'Markdown entry', body: '正文内容。', scope: 'global' }, env.cwd)
  const exported = await exportMemory(env.store, { format: 'markdown', scope: 'all' })
  const text = await readFile(exported.path, 'utf8')
  assert.match(text, /# Normal Memory export/)
  assert.match(text, /### Markdown entry/)
  const target = await makeStore()
  t.after(target.cleanup)
  const imported = await importMemory(target.store, { source: exported.path, scope: 'global', cwd: target.cwd })
  assert.equal(imported.imported, 1)
})

test('Claude Code MEMORY.md index imports linked note files', async (t) => {
  const dir = await tempDir('nm-claude-')
  t.after(async () => {
    const { rm } = await import('node:fs/promises')
    await rm(dir, { recursive: true, force: true })
  })
  await mkdir(join(dir, 'notes'), { recursive: true })
  await writeFile(join(dir, 'notes', 'linux.md'), '# Root\n\n需要 root 时用 pkexec。\n', 'utf8')
  await writeFile(join(dir, 'MEMORY.md'), '- [Root 权限](notes/linux.md) — 用 pkexec\n- [Missing](notes/missing.md) — 缺失文件回退摘要\n', 'utf8')
  const env = await makeStore()
  t.after(env.cleanup)
  const imported = await importMemory(env.store, { source: join(dir, 'MEMORY.md'), scope: 'global', cwd: env.cwd })
  assert.equal(imported.imported, 2)
  const inbox = await env.store.listInbox('inbox', env.cwd)
  const root = inbox.find(item => item.title === 'Root 权限')
  assert.ok(root)
  const read = await env.store.read(root.id, 'global', env.cwd)
  assert.match(read.entry.body, /pkexec/)
})

test('dry run previews without writing', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const dir = await tempDir('nm-dry-')
  t.after(async () => {
    const { rm } = await import('node:fs/promises')
    await rm(dir, { recursive: true, force: true })
  })
  await writeFile(join(dir, 'MEMORY.md'), '- [One](one.md) — summary\n', 'utf8')
  const imported = await importMemory(env.store, { source: join(dir, 'MEMORY.md'), scope: 'global', cwd: env.cwd, dryRun: true })
  assert.equal(imported.wouldImport, 1)
  assert.equal((await env.store.stats()).inbox, 0)
})

test('import skips near-duplicates against existing memory', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await env.store.commit({ title: 'Existing fact', body: '这是一条已经存在的长期事实。', scope: 'global' }, env.cwd)
  const dir = await tempDir('nm-dup-')
  t.after(async () => {
    const { rm } = await import('node:fs/promises')
    await rm(dir, { recursive: true, force: true })
  })
  await writeFile(join(dir, 'MEMORY.md'), '- [Existing fact](existing.md) — 这是一条已经存在的长期事实。\n', 'utf8')
  await writeFile(join(dir, 'existing.md'), '这是一条已经存在的长期事实。\n', 'utf8')
  const imported = await importMemory(env.store, { source: join(dir, 'MEMORY.md'), scope: 'global', cwd: env.cwd })
  assert.equal(imported.imported, 0)
  assert.ok(imported.skipped >= 1)
})
