import { isValidId, truncateChars } from './guard.js'

const PREFIX = '/normal-memory/api'
const MAX_BODY_BYTES = 256 * 1024
const MAX_ITEMS = 200

function sendJson(res, status, payload) {
  const body = `${JSON.stringify(payload)}\n`
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(body)
}

function ownerOnly(peer, res) {
  if (peer?.principal?.kind === 'owner') return true
  sendJson(res, 403, { ok: false, error: 'owner access required' })
  return false
}

function methodOnly(req, res, method) {
  if (req.method === method) return true
  res.setHeader('allow', method)
  sendJson(res, 405, { ok: false, error: `method ${method} only` })
  return false
}

async function readBody(req) {
  const lengthHeader = Number(req.headers?.['content-length'] ?? 0)
  if (Number.isFinite(lengthHeader) && lengthHeader > MAX_BODY_BYTES) {
    throw new Error('request body too large')
  }
  const chunks = []
  let total = 0
  for await (const chunk of req) {
    total += chunk.length
    if (total > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function isJson(req) {
  return String(req.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase() === 'application/json'
}

async function jsonBody(req) {
  if (!isJson(req)) throw Object.assign(new Error('content-type must be application/json'), { status: 415 })
  const raw = await readBody(req)
  try {
    const value = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('body must be an object')
    return value
  } catch (error) {
    throw Object.assign(new Error(`invalid JSON: ${error.message}`), { status: 400 })
  }
}

function publicItem(item) {
  return {
    id: item.id,
    scope: item.scope,
    status: item.status,
    title: item.title,
    summary: item.summary,
    body: truncateChars(item.body ?? '', 8192),
    type: item.type,
    tags: item.tags ?? [],
    importance: item.importance,
    confidence: item.confidence,
    pin: item.pin === true,
    core: item.core === true,
    created: item.created,
    updated: item.updated,
    validUntil: item.validUntil ?? null,
    lastUsed: item.lastUsed ?? null,
    useCount: item.useCount ?? 0,
    source: item.source ?? null,
    evidence: item.evidence ?? null,
    trust: item.trust ?? null,
  }
}

function queryOf(req) {
  return new URL(String(req.url ?? '/'), 'http://localhost').searchParams
}

/**
 * Register the browser-only review API. It is authenticated and owner-only, accepts JSON
 * writes, and intentionally exposes no hard-delete operation: destructive review is a
 * two-step archive with an explicit `confirm: true` body.
 */
export function registerReviewApi(ctx, store) {
  const webServer = ctx.get('webServer')
  if (!webServer || typeof webServer.register !== 'function' || typeof ctx.effect !== 'function') return false

  const route = (path, handler) => ctx.effect(() => webServer.register({
    kind: 'exact',
    path,
    auth: 'required',
    handler,
  }), `normal-memory: ${path}`)

  route(`${PREFIX}/inbox`, async (req, res, peer) => {
    if (!ownerOnly(peer, res) || !methodOnly(req, res, 'GET')) return
    try {
      const items = (await store.listAllInbox()).slice(0, MAX_ITEMS).map(publicItem)
      sendJson(res, 200, { ok: true, items })
    } catch (error) {
      ctx.logger?.warn?.('normal-memory inbox api failed: %o', error)
      sendJson(res, 500, { ok: false, error: 'failed to read inbox' })
    }
  })

  route(`${PREFIX}/memories`, async (req, res, peer) => {
    if (!ownerOnly(peer, res) || !methodOnly(req, res, 'GET')) return
    try {
      const items = (await store.listAllEntries()).slice(0, MAX_ITEMS).map(publicItem)
      sendJson(res, 200, { ok: true, items })
    } catch (error) {
      ctx.logger?.warn?.('normal-memory memories api failed: %o', error)
      sendJson(res, 500, { ok: false, error: 'failed to read memories' })
    }
  })

  route(`${PREFIX}/entry`, async (req, res, peer) => {
    if (!ownerOnly(peer, res) || !methodOnly(req, res, 'GET')) return
    try {
      const query = queryOf(req)
      const scopeName = query.get('scope') ?? ''
      const id = query.get('id') ?? ''
      if (!isValidId(id)) {
        sendJson(res, 400, { ok: false, error: 'invalid id' })
        return
      }
      const scope = await store.resolveScopeArg(scopeName || 'project', process.cwd())
      const found = await store.findEntryIn(scope, id, { includeArchived: false })
      if (!found) {
        sendJson(res, 404, { ok: false, error: 'entry not found' })
        return
      }
      sendJson(res, 200, { ok: true, item: publicItem(found.entry), kind: found.kind })
    } catch (error) {
      ctx.logger?.warn?.('normal-memory entry api failed: %o', error)
      sendJson(res, 500, { ok: false, error: 'failed to read entry' })
    }
  })

  route(`${PREFIX}/review`, async (req, res, peer) => {
    if (!ownerOnly(peer, res) || !methodOnly(req, res, 'POST')) return
    try {
      const body = await jsonBody(req)
      const action = String(body.action ?? '').toLowerCase()
      if (!['approve', 'reject', 'archive', 'restore'].includes(action)) {
        sendJson(res, 400, { ok: false, error: 'unsupported action' })
        return
      }
      if ((action === 'reject' || action === 'archive') && body.confirm !== true) {
        sendJson(res, 409, { ok: false, error: 'archive/reject requires confirm: true' })
        return
      }
      const rawItems = Array.isArray(body.items) ? body.items : []
      if (rawItems.length === 0 || rawItems.length > MAX_ITEMS) {
        sendJson(res, 400, { ok: false, error: 'items must contain 1-200 entries' })
        return
      }
      const groups = new Map()
      for (const item of rawItems) {
        const id = String(item?.id ?? '')
        const scope = String(item?.scope ?? '')
        if (!isValidId(id) || !scope) {
          sendJson(res, 400, { ok: false, error: 'invalid item' })
          return
        }
        const group = groups.get(scope) ?? []
        group.push(id)
        groups.set(scope, group)
      }
      const results = []
      for (const [scope, ids] of groups) {
        const result = await store.review(ids, action, process.cwd(), {
          scope,
          reason: `ui:${action}`,
          note: 'visual candidate review',
        })
        results.push(...result.results.map(entry => ({ ...entry, scope })))
      }
      // Partial failures are part of the result; the UI removes only successful rows.
      sendJson(res, 200, { ok: true, results })
    } catch (error) {
      const status = Number(error?.status) || 500
      if (status === 500) ctx.logger?.warn?.('normal-memory review api failed: %o', error)
      sendJson(res, status, { ok: false, error: String(error?.message ?? error) })
    }
  })

  route(`${PREFIX}/edit`, async (req, res, peer) => {
    if (!ownerOnly(peer, res) || !methodOnly(req, res, 'POST')) return
    try {
      const body = await jsonBody(req)
      const id = String(body.id ?? '')
      const scopeName = String(body.scope ?? '')
      if (!isValidId(id) || !scopeName) {
        sendJson(res, 400, { ok: false, error: 'invalid id or scope' })
        return
      }
      const scope = await store.resolveScopeArg(scopeName, process.cwd())
      const found = await store.findEntryIn(scope, id, { includeArchived: false })
      if (!found) {
        sendJson(res, 404, { ok: false, error: 'entry not found' })
        return
      }
      const title = String(body.title ?? found.entry.title).trim()
      const text = String(body.body ?? found.entry.body).trim()
      if (!title || !text) {
        sendJson(res, 400, { ok: false, error: 'title and body are required' })
        return
      }
      const result = await store.edit({
        id,
        scope: scope.name,
        title,
        body: text,
        tags: Array.isArray(body.tags) ? body.tags : undefined,
        type: body.type ? String(body.type) : undefined,
      }, process.cwd(), {
        status: found.kind === 'inbox' ? 'candidate' : 'verified',
        reason: 'ui:edit',
      })
      sendJson(res, 200, { ok: true, item: publicItem(result.entry) })
    } catch (error) {
      const status = Number(error?.status) || 500
      if (status === 500) ctx.logger?.warn?.('normal-memory edit api failed: %o', error)
      sendJson(res, status, { ok: false, error: String(error?.message ?? error) })
    }
  })

  return true
}

export { PREFIX }
