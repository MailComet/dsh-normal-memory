import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeStore, fakeCtx } from './helpers.mjs'
import { registerCommands } from '../src/commands.js'
import { normalizeConfig } from '../src/config.js'

function setup(env) {
  const { ctx, commands } = fakeCtx({ cwd: env.cwd })
  registerCommands(ctx, env.store, normalizeConfig({ home: env.home, enableMaintenance: false }))
  return { ctx, command: commands[0] }
}

async function run(command, rawInput, agent = { session: { id: 's1' } }) {
  return command.handler({ rawInput, agent, signal: new AbortController().signal })
}

test('registers /memory and prints help', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const { command } = setup(env)
  assert.equal(command.name, 'memory')
  const result = await run(command, '/memory help')
  assert.equal(result.kind, 'success')
  assert.match(result.text, /approve/)
})

test('stats, health and scope commands', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await env.store.commit({ title: 'Rule', body: '规则正文。', scope: 'global' }, env.cwd)
  const { command } = setup(env)
  assert.match((await run(command, '/memory stats')).text, /条目：1/)
  assert.match((await run(command, '/memory health')).text, /健康检查/)
  assert.match((await run(command, '/memory scope')).text, /当前作用域/)
})

test('approves a candidate through a human command without model approval', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const candidate = await env.store.writeCandidate({ title: 'Command approve', body: '人工批准这条。', scope: 'global' }, env.cwd)
  const { command } = setup(env)
  const result = await run(command, `/memory approve ${candidate.id} --global`)
  assert.equal(result.kind, 'success')
  assert.match(result.text, /verified/)
  assert.equal((await env.store.read(candidate.id, 'global', env.cwd)).entry.status, 'verified')
})

test('rejects and archives through commands', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const candidate = await env.store.writeCandidate({ title: 'Command reject', body: '人工驳回这条。', scope: 'global' }, env.cwd)
  const { command } = setup(env)
  assert.equal((await run(command, `/memory reject ${candidate.id} --global`)).kind, 'success')
  const verified = await env.store.commit({ title: 'Command archive', body: '人工归档这条。', scope: 'global' }, env.cwd)
  assert.equal((await run(command, `/memory forget ${verified.id} --global`)).kind, 'success')
  assert.equal((await env.store.read(verified.id, 'global', env.cwd).catch(() => null)), null)
})

test('search and inbox commands', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await env.store.commit({ title: 'Searchable', body: '可搜索的项目端口是 8080。', scope: 'global', tags: ['api'] }, env.cwd)
  await env.store.writeCandidate({ title: 'Inbox item', body: '候选箱条目。', scope: 'global' }, env.cwd)
  const { command } = setup(env)
  assert.match((await run(command, '/memory search 端口 --global')).text, /Searchable/)
  assert.match((await run(command, '/memory inbox')).text, /Inbox item/)
})

test('capture and recall toggles persist runtime settings', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const { command } = setup(env)
  assert.equal((await run(command, '/memory capture off')).kind, 'success')
  assert.equal(env.store.effective('autoCapture'), 'off')
  assert.equal((await run(command, '/memory recall always')).kind, 'success')
  assert.equal(env.store.effective('autoRecall'), 'always')
})

test('unknown subcommand returns error with help', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const { command } = setup(env)
  const result = await run(command, '/memory nope')
  assert.equal(result.kind, 'error')
  assert.match(result.text, /未知子命令/)
})
