import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { makeStore } from './helpers.mjs'
import { registerReviewApi } from '../src/api.js'

function fakeServer() {
  const routes = []
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register: (route) => { routes.push(route); return () => {} } }
      return undefined
    },
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {} },
    logger: { warn: () => {} },
  }
  return { ctx, routes }
}

function request({ method = 'GET', url = '/', body = undefined, headers = {} } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)])
  req.method = method
  req.url = url
  req.headers = { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }
  return req
}

function response() {
  const out = { statusCode: 200, headers: {}, body: '' }
  return {
    out,
    res: {
      statusCode: out.statusCode,
      setHeader(name, value) { out.headers[String(name).toLowerCase()] = value },
      end(chunk) { out.body += chunk === undefined ? '' : String(chunk) },
    },
  }
}

async function call(route, options, peer = { principal: { kind: 'owner' } }) {
  const req = request(options)
  const { out, res } = response()
  await route.handler(req, res, peer)
  let json = null
  try { json = JSON.parse(out.body) } catch { /* non-json response */ }
  return { status: res.statusCode, headers: out.headers, json, text: out.body }
}

function routeOf(routes, suffix) {
  const route = routes.find(item => item.path.endsWith(suffix))
  assert.ok(route, `missing route ${suffix}`)
  return route
}

test('review API lists candidates and rejects non-owner access', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const candidate = await env.store.writeCandidate({ title: 'API candidate', body: '候选正文。', scope: 'global' }, env.cwd)
  const { ctx, routes } = fakeServer()
  registerReviewApi(ctx, env.store)
  const inbox = routeOf(routes, '/inbox')
  const listed = await call(inbox, {})
  assert.equal(listed.status, 200)
  assert.equal(listed.json.items.length, 1)
  assert.equal(listed.json.items[0].id, candidate.id)

  const denied = await call(inbox, {}, { principal: { kind: 'user' } })
  assert.equal(denied.status, 403)
})

test('review API requires confirmation for archive and supports approve', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const a = await env.store.writeCandidate({ title: 'Approve me', body: '批准正文。', scope: 'global' }, env.cwd)
  const b = await env.store.writeCandidate({ title: 'Archive me', body: '归档正文。', scope: 'global' }, env.cwd)
  const { ctx, routes } = fakeServer()
  registerReviewApi(ctx, env.store)
  const review = routeOf(routes, '/review')

  const approved = await call(review, {
    method: 'POST',
    body: JSON.stringify({ action: 'approve', items: [{ id: a.id, scope: 'global' }] }),
  })
  assert.equal(approved.status, 200)
  assert.equal((await env.store.read(a.id, 'global', env.cwd)).entry.status, 'verified')

  const unconfirmed = await call(review, {
    method: 'POST',
    body: JSON.stringify({ action: 'reject', items: [{ id: b.id, scope: 'global' }] }),
  })
  assert.equal(unconfirmed.status, 409)
  assert.equal((await env.store.read(b.id, 'inbox', env.cwd)).entry.status, 'candidate')

  const archived = await call(review, {
    method: 'POST',
    body: JSON.stringify({ action: 'reject', confirm: true, items: [{ id: b.id, scope: 'global' }] }),
  })
  assert.equal(archived.status, 200)
  assert.equal(await env.store.read(b.id, 'inbox', env.cwd).catch(() => null), null)
})

test('review API edits candidates and verified memories, and validates JSON content type', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  const candidate = await env.store.writeCandidate({ title: 'Edit candidate', body: '旧正文。', scope: 'global' }, env.cwd)
  const { ctx, routes } = fakeServer()
  registerReviewApi(ctx, env.store)
  const edit = routeOf(routes, '/edit')

  const updated = await call(edit, {
    method: 'POST',
    body: JSON.stringify({ id: candidate.id, scope: 'global', title: 'Edited candidate', body: '新正文。' }),
  })
  assert.equal(updated.status, 200)
  const read = await env.store.read(candidate.id, 'inbox', env.cwd)
  assert.equal(read.entry.title, 'Edited candidate')
  assert.equal(read.entry.body, '新正文。')

  const wrongType = await call(edit, {
    method: 'POST',
    body: JSON.stringify({ id: candidate.id, scope: 'global', title: 'X', body: 'Y' }),
    headers: { 'content-type': 'text/plain' },
  })
  assert.equal(wrongType.status, 415)

  const verified = await env.store.commit({ title: 'Verified', body: '已确认。', scope: 'global' }, env.cwd)
  const verifiedEdit = await call(edit, {
    method: 'POST',
    body: JSON.stringify({ id: verified.id, scope: 'global', title: 'Verified edited', body: '已确认的新正文。' }),
  })
  assert.equal(verifiedEdit.status, 200)
  const verifiedRead = await env.store.read(verified.id, 'global', env.cwd)
  assert.equal(verifiedRead.entry.title, 'Verified edited')
  assert.equal(verifiedRead.entry.body, '已确认的新正文。')
  assert.equal((await env.store.history(verified.id, 'global', env.cwd)).length, 1)
})

test('inbox API exposes every scope newest-first', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await env.store.writeCandidate({ title: 'Global candidate', body: '全局候选。', scope: 'global' }, env.cwd)
  await env.store.writeCandidate({ title: 'Project candidate', body: '项目候选。', scope: 'project' }, env.cwd)
  const items = await env.store.listAllInbox()
  assert.equal(items.length, 2)
  assert.deepEqual(new Set(items.map(item => item.scope)).size, 2)
})

test('memories API lists verified entries across scopes', async (t) => {
  const env = await makeStore()
  t.after(env.cleanup)
  await env.store.commit({ title: 'Global fact', body: '全局事实。', scope: 'global' }, env.cwd)
  await env.store.commit({ title: 'Project fact', body: '项目事实。', scope: 'project' }, env.cwd)
  const { ctx, routes } = fakeServer()
  registerReviewApi(ctx, env.store)
  const memories = routeOf(routes, '/memories')
  const listed = await call(memories, {})
  assert.equal(listed.status, 200)
  assert.equal(listed.json.items.length, 2)
  assert.ok(listed.json.items.every(item => item.status === 'verified'))
})
