import { cp, mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  globalDir, projectsDir, stateDir, backupsDir, ensureScopeDirs, resolveScope,
  loadScopes, findScope, scopeDir, resolveHome,
} from './paths.js'
import {
  parseEntry, serializeEntry, normalizeEntry, isExpired, isStale,
  entryFingerprint,
} from './frontmatter.js'
import {
  isValidId, slugify, scanSecrets, scanPromptInjection, sha256,
  MAX_BODY_BYTES, MAX_TITLE_CHARS, truncateChars, asArray,
} from './guard.js'
import { buildIndex, serializeIndex, renderMemoryMd, searchIndex } from './indexer.js'
import { parseQuery, tokenize } from './tokenizer.js'
import { UsageStore } from './usage.js'
import { SCHEMA_VERSION, INDEX_VERSION, SNAPSHOT_VERSION, PLUGIN_VERSION } from './version.js'
import { runMaintenance } from './maintenance.js'
import { buildSnapshot, loadSnapshot, saveSnapshot } from './snapshot.js'

const MEMORY_FILE_BUDGET = 64 * 1024
const LOCK_TIMEOUT_MS = 5000

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

function isoNow() {
  return new Date().toISOString()
}

function byUpdatedDesc(a, b) {
  return (Date.parse(b.updated ?? '') || 0) - (Date.parse(a.updated ?? '') || 0)
}

function normalizeIdList(value) {
  return [...new Set(asArray(value).map(String).filter(Boolean))]
}

export class MemoryStore {
  constructor(home, config = {}) {
    this.home = home
    this.config = config
    this.usage = new UsageStore(home)
    this.entries = { global: [], projects: {} }
    this.indexes = { global: null, projects: {} }
    this.scopes = []
    this.diagnostics = []
    this.settings = {}
    this.migrated = false
    this.lastMaintenance = null
  }

  // ── layout and migration ──────────────────────────────────────────────

  async init() {
    for (const dir of [
      this.home,
      globalDir(this.home),
      projectsDir(this.home),
      join(this.home, 'index', 'projects'),
      stateDir(this.home),
      join(this.home, 'state', 'reports'),
      join(this.home, 'state', 'snapshots'),
      join(this.home, 'audit'),
      backupsDir(this.home),
    ]) {
      await mkdir(dir, { recursive: true })
    }
    await ensureScopeDirs(globalDir(this.home))
    await this.loadSettings()
    await this.migrateIfNeeded()
    await this.usage.load()
    await this.reload()
  }

  async loadSettings() {
    try {
      const data = JSON.parse(await readFile(join(stateDir(this.home), 'settings.json'), 'utf8'))
      this.settings = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
    } catch {
      this.settings = {}
    }
  }

  async setSetting(name, value) {
    this.settings[name] = value
    const path = join(stateDir(this.home), 'settings.json')
    await this.atomicWrite(path, `${JSON.stringify(this.settings, null, 2)}\n`)
    return value
  }

  effective(name) {
    return this.settings[name] ?? this.config[name]
  }

  async migrateIfNeeded() {
    const versionPath = join(stateDir(this.home), 'version.json')
    let version = 0
    try {
      const raw = JSON.parse(await readFile(versionPath, 'utf8'))
      version = Number(raw.schemaVersion) || 0
    } catch { version = 0 }
    if (version >= SCHEMA_VERSION) return
    const stamp = isoNow().replace(/[:.]/g, '-')
    const target = join(backupsDir(this.home), `v1-${stamp}`)
    await mkdir(target, { recursive: true })
    for (const name of ['index', 'state/usage.json', 'state/settings.json']) {
      const source = join(this.home, name)
      try {
        await cp(source, join(target, name.replaceAll('/', '-')), { recursive: true })
      } catch { /* missing is fine */ }
    }
    for (const name of ['global', ...(await loadScopes(this.home)).map(scope => scope.name)]) {
      const dir = name === 'global' ? globalDir(this.home) : scopeDir(this.home, name)
      try {
        await cp(join(dir, 'MEMORY.md'), join(target, `${name}-MEMORY.md`))
      } catch { /* missing is fine */ }
    }
    await this.atomicWrite(versionPath, `${JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      pluginVersion: this.config.pluginVersion ?? PLUGIN_VERSION,
      migratedAt: isoNow(),
      from: version || 1,
    }, null, 2)}\n`)
    this.migrated = true
  }

  // ── loading and derived files ─────────────────────────────────────────

  async reload({ persist = true } = {}) {
    this.diagnostics = []
    this.scopes = await loadScopes(this.home)
    this.entries.global = await this.listEntries('global', globalDir(this.home))
    this.indexes.global = buildIndex('global', this.entries.global)
    this.entries.projects = {}
    this.indexes.projects = {}
    for (const scope of this.scopes) {
      this.entries.projects[scope.name] = await this.listEntries(scope.name, scope.dir)
      this.indexes.projects[scope.name] = buildIndex(scope.name, this.entries.projects[scope.name])
    }
    if (persist) await this.persistDerived()
  }

  async listEntries(scopeName, directory) {
    const dir = join(directory, 'entries')
    let files = []
    try { files = await readdir(dir) } catch { return [] }
    const entries = []
    for (const file of files) {
      if (!file.endsWith('.md')) continue
      const path = join(dir, file)
      try {
        const raw = await readFile(path, 'utf8')
        const { data, body, malformed } = parseEntry(raw)
        if (malformed) {
          this.diagnostics.push(`跳过损坏文件 ${path}`)
          continue
        }
        const id = file.slice(0, -3)
        const entry = normalizeEntry(data, body, { id, status: data.status ?? 'verified', scope: scopeName })
        entry.scope = scopeName
        entry.path = path
        entry.hash = sha256(raw)
        const info = await stat(path)
        entry.mtime = info.mtimeMs
        entries.push(entry)
      } catch (error) {
        this.diagnostics.push(`读取失败 ${path}: ${error.message}`)
      }
    }
    return entries.sort((a, b) => a.id.localeCompare(b.id))
  }

  async persistDerived() {
    await writeFile(join(this.home, 'index', 'global.json'), JSON.stringify(serializeIndex(this.indexes.global), null, 2), 'utf8')
    await writeFile(join(globalDir(this.home), 'MEMORY.md'), `${renderMemoryMd(this.entries.global, this.usage, MEMORY_FILE_BUDGET)}\n`, 'utf8')
    for (const scope of this.scopes) {
      const entries = this.entries.projects[scope.name] ?? []
      await writeFile(join(this.home, 'index', 'projects', `${scope.name}.json`), JSON.stringify(serializeIndex(this.indexes.projects[scope.name]), null, 2), 'utf8')
      await writeFile(join(scope.dir, 'MEMORY.md'), `${renderMemoryMd(entries, this.usage, MEMORY_FILE_BUDGET)}\n`, 'utf8')
    }
    const scopeMap = {}
    for (const scope of this.scopes) scopeMap[scope.root] = scope.name
    await writeFile(join(this.home, 'index', 'scopes.json'), JSON.stringify(scopeMap, null, 2), 'utf8')
    await writeFile(join(this.home, 'index', 'manifest.json'), JSON.stringify({
      schemaVersion: SCHEMA_VERSION,
      indexVersion: INDEX_VERSION,
      pluginVersion: this.config.pluginVersion ?? PLUGIN_VERSION,
      builtAt: isoNow(),
      global: this.entries.global.length,
      projects: Object.fromEntries(this.scopes.map(scope => [scope.name, (this.entries.projects[scope.name] ?? []).length])),
      inbox: await this.countInbox(),
      archived: await this.countArchived(),
    }, null, 2), 'utf8')
  }

  async countInbox() {
    let count = 0
    for (const dir of [globalDir(this.home), ...this.scopes.map(scope => scope.dir)]) {
      try { count += (await readdir(join(dir, 'inbox'))).filter(file => file.endsWith('.md')).length } catch { /* none */ }
    }
    return count
  }

  async countArchived() {
    let count = 0
    for (const dir of [globalDir(this.home), ...this.scopes.map(scope => scope.dir)]) {
      try { count += (await readdir(join(dir, 'archive'))).filter(file => file.endsWith('.md')).length } catch { /* none */ }
    }
    return count
  }

  // ── locking, atomic writes, audit ─────────────────────────────────────

  async withLock(fn) {
    const lockPath = join(this.home, '.lock')
    const start = Date.now()
    for (;;) {
      try {
        const handle = await open(lockPath, 'wx')
        await handle.writeFile(String(process.pid))
        await handle.close()
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        let pid = 0
        try { pid = Number.parseInt(await readFile(lockPath, 'utf8'), 10) } catch { /* unreadable lock */ }
        if (pid && !processAlive(pid)) {
          await unlink(lockPath).catch(() => {})
          continue
        }
        if (Date.now() - start > LOCK_TIMEOUT_MS) throw new Error('记忆库正忙（写入锁超时）')
        await sleep(50)
      }
    }
    try {
      return await fn()
    } finally {
      await unlink(lockPath).catch(() => {})
    }
  }

  async atomicWrite(path, content) {
    const tmp = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    await writeFile(tmp, content, 'utf8')
    await rename(tmp, path)
  }

  async appendAudit(event) {
    const month = isoNow().slice(0, 7)
    const line = JSON.stringify({ time: isoNow(), ...event })
    await appendFile(join(this.home, 'audit', `${month}.jsonl`), `${line}\n`, 'utf8')
  }

  async mutate(fn) {
    return this.withLock(async () => {
      const result = await fn()
      await this.reload({ persist: true })
      return result
    })
  }

  // ── scope resolution ──────────────────────────────────────────────────

  scopeForName(name) {
    if (name === 'global') return { name: 'global', dir: globalDir(this.home) }
    return this.scopes.find(scope => scope.name === name || scope.key === name) ?? null
  }

  allScopeNames() {
    return ['global', ...this.scopes.map(scope => scope.name)]
  }

  async resolveScopeArg(scopeArg, cwd) {
    const arg = String(scopeArg ?? 'project').trim() || 'project'
    if (arg === 'global') return { name: 'global', dir: globalDir(this.home) }
    if (arg === 'project' || arg === 'auto' || arg === 'all') {
      return arg === 'global' ? { name: 'global', dir: globalDir(this.home) } : resolveScope(this.home, cwd ?? process.cwd())
    }
    const found = await findScope(this.home, arg)
    if (found) return found
    return resolveScope(this.home, cwd ?? process.cwd())
  }

  async resolveReadScopes(scopeArg, cwd) {
    const arg = String(scopeArg ?? 'auto').trim() || 'auto'
    if (arg === 'all') return this.allScopeNames().map(name => this.scopeForName(name)).filter(Boolean)
    if (arg === 'global') return [{ name: 'global', dir: globalDir(this.home) }]
    if (arg === 'project') {
      const scope = await resolveScope(this.home, cwd ?? process.cwd())
      return [scope]
    }
    if (arg === 'auto') {
      const current = await resolveScope(this.home, cwd ?? process.cwd())
      const scopes = [{ name: 'global', dir: globalDir(this.home) }]
      if (current.name !== 'global') scopes.push(current)
      return scopes
    }
    const found = await findScope(this.home, arg)
    if (found) return [found]
    return [{ name: 'global', dir: globalDir(this.home) }]
  }

  // ── validation and entry construction ─────────────────────────────────

  validateWrite(input) {
    const title = String(input.title ?? '').trim()
    if (!title) throw new Error('title 不能为空')
    if ([...title].length > MAX_TITLE_CHARS) throw new Error(`title 超过 ${MAX_TITLE_CHARS} 字`)
    const body = String(input.body ?? '').trim()
    if (!body) throw new Error('body 不能为空')
    const maxBody = this.config.maxBodyBytes ?? MAX_BODY_BYTES
    if (Buffer.byteLength(body, 'utf8') > maxBody) throw new Error(`正文超过 ${maxBody} 字节，请先精简`)
    let id = input.id ? String(input.id).trim() : slugify(title)
    if (!isValidId(id)) throw new Error(`非法 id：${id}`)
    const { redacted, hits } = scanSecrets(body)
    const injection = scanPromptInjection(redacted)
    return { id, title, body: redacted, secretHits: hits, injectionHits: injection.hits }
  }

  mergeForUpdate(existing, input, { status, now }) {
    const merged = {
      ...existing,
      ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
      status: status ?? existing.status,
      updated: now,
      created: existing.created,
      lastUsed: existing.lastUsed,
      useCount: existing.useCount,
      body: String(input.body ?? existing.body),
    }
    return normalizeEntry(merged, merged.body, { id: existing.id, status: merged.status, scope: existing.scope, now })
  }

  markUntrusted(entry, injectionHits) {
    if (!injectionHits || injectionHits.length === 0) return entry
    entry.trust = 'external'
    entry.tags = [...new Set([...(entry.tags ?? []), 'untrusted'])]
    return entry
  }

  // ── writes ────────────────────────────────────────────────────────────

  async writeCandidate(input, cwd) {
    const scope = await this.resolveScopeArg(input.scope ?? 'project', cwd)
    const existing = input.id ? await this.findEntryIn(scope, input.id) : null
    const resolved = existing
      ? {
          ...input,
          title: input.title ?? existing.entry.title,
          body: input.body ?? existing.entry.body,
          type: input.type ?? existing.entry.type,
        }
      : input
    const { id, title, body, secretHits, injectionHits } = this.validateWrite(resolved)
    const now = isoNow()
    const base = existing?.entry ?? null
    const entry = base
      ? this.mergeForUpdate(base, { ...resolved, title, body }, { status: 'candidate', now })
      : normalizeEntry({ ...resolved, title }, body, { id, status: 'candidate', scope: scope.name, now })
    entry.status = 'candidate'
    entry.scope = scope.name
    this.markUntrusted(entry, injectionHits)
    const path = join(scope.dir, 'inbox', `${id}.md`)
    await this.mutate(async () => {
      await this.atomicWrite(path, serializeEntry(entry, entry.body))
      await this.appendAudit({
        op: 'candidate', scope: scope.name, id, secretHits,
        injectionHits, source: entry.source ?? null, trust: entry.trust,
      })
    })
    return { ok: true, id, scope: scope.name, status: 'candidate', path, secretHits, injectionHits, entry }
  }

  async commit(input, cwd, { reason = 'commit' } = {}) {
    const scope = await this.resolveScopeArg(input.scope ?? 'project', cwd)
    const { id, title, body, secretHits, injectionHits } = this.validateWrite(input)
    const now = isoNow()
    const existing = await this.findEntryIn(scope, id)
    const base = existing?.entry ?? null
    const entry = base
      ? this.mergeForUpdate(base, { ...input, title, body }, { status: 'verified', now })
      : normalizeEntry({ ...input, title }, body, { id, status: 'verified', scope: scope.name, now })
    entry.status = 'verified'
    entry.scope = scope.name
    this.markUntrusted(entry, injectionHits)
    const path = join(scope.dir, 'entries', `${id}.md`)
    await this.mutate(async () => {
      await this.backupCurrent(path, scope, id)
      await this.atomicWrite(path, serializeEntry(entry, entry.body))
      await rm(join(scope.dir, 'inbox', `${id}.md`)).catch(() => {})
      await this.appendAudit({
        op: 'commit', scope: scope.name, id, reason, secretHits,
        injectionHits, source: entry.source ?? null, trust: entry.trust,
      })
    })
    return { ok: true, id, scope: scope.name, status: 'verified', path, secretHits, injectionHits, entry }
  }

  /**
   * Batch candidate writes (used by import). One lock and one reload for the whole batch.
   * Every item is still validated and audited individually.
   */
  async writeCandidatesBatch(inputs, cwd) {
    const list = Array.isArray(inputs) ? inputs : []
    if (list.length === 0) return []
    const results = []
    await this.mutate(async () => {
      for (const input of list) {
        try {
          const scope = await this.resolveScopeArg(input.scope ?? 'project', cwd)
          const { id, title, body, secretHits, injectionHits } = this.validateWrite(input)
          const now = isoNow()
          const existing = await this.findEntryIn(scope, id)
          const base = existing?.entry ?? null
          const entry = base
            ? this.mergeForUpdate(base, { ...input, title, body }, { status: 'candidate', now })
            : normalizeEntry({ ...input, title }, body, { id, status: 'candidate', scope: scope.name, now })
          entry.status = 'candidate'
          entry.scope = scope.name
          this.markUntrusted(entry, injectionHits)
          const path = join(scope.dir, 'inbox', `${id}.md`)
          await this.atomicWrite(path, serializeEntry(entry, entry.body))
          await this.appendAudit({
            op: 'candidate', scope: scope.name, id, source: entry.source ?? null,
            trust: entry.trust, secretHits, injectionHits, batch: true,
          })
          results.push({ id, scope: scope.name, status: 'candidate', path, secretHits, injectionHits, entry })
        } catch (error) {
          results.push({ error: String(error?.message ?? error), input })
        }
      }
    })
    return results.filter(item => !item.error)
  }

  async edit(input, cwd, { status, reason = 'edit' } = {}) {
    if (!input.id) throw new Error('memory_edit 需要 id')
    const scope = await this.resolveScopeArg(input.scope ?? 'project', cwd)
    const found = await this.findEntryIn(scope, input.id)
    if (!found) throw new Error(`未找到记忆 ${input.id}`)
    const now = isoNow()
    const body = String(input.body ?? found.entry.body).trim()
    if (!body) throw new Error('body 不能为空')
    const maxBody = this.config.maxBodyBytes ?? MAX_BODY_BYTES
    if (Buffer.byteLength(body, 'utf8') > maxBody) throw new Error(`正文超过 ${maxBody} 字节，请先精简`)
    const { redacted, hits: secretHits } = scanSecrets(body)
    const injection = scanPromptInjection(redacted)
    const entry = this.mergeForUpdate(found.entry, { ...input, body: redacted }, { status: status ?? found.entry.status, now })
    entry.scope = scope.name
    this.markUntrusted(entry, injection.hits)
    const targetStatus = status ?? found.entry.status
    const targetKind = targetStatus === 'candidate' ? 'inbox' : 'entries'
    const path = join(scope.dir, targetKind, `${entry.id}.md`)
    await this.mutate(async () => {
      if (targetKind === 'entries') await this.backupCurrent(join(scope.dir, 'entries', `${entry.id}.md`), scope, entry.id)
      await this.atomicWrite(path, serializeEntry(entry, entry.body))
      if (targetKind === 'entries') await rm(join(scope.dir, 'inbox', `${entry.id}.md`)).catch(() => {})
      await this.appendAudit({
        op: 'edit', scope: scope.name, id: entry.id, reason, fields: Object.keys(input),
        status: targetStatus, secretHits, injectionHits: injection.hits,
      })
    })
    return { ok: true, id: entry.id, scope: scope.name, status: entry.status, path, entry, secretHits, injectionHits: injection.hits }
  }

  async backupCurrent(path, scope, id) {
    try {
      const old = await readFile(path, 'utf8')
      const historyDir = join(scope.dir, 'history', id)
      await mkdir(historyDir, { recursive: true })
      const stamp = isoNow().replace(/[:.]/g, '-')
      await this.atomicWrite(join(historyDir, `${stamp}.md`), old)
    } catch { /* no previous version */ }
  }

  async review(ids, action, cwd, { scope: scopeArg, reason = '', note = '' } = {}) {
    const list = normalizeIdList(ids)
    if (list.length === 0) throw new Error('需要至少一个 id')
    const allowed = new Set(['approve', 'reject', 'archive', 'restore'])
    if (!allowed.has(action)) throw new Error(`不支持的审核动作：${action}`)
    const scope = await this.resolveScopeArg(scopeArg ?? 'project', cwd)
    const results = []
    await this.mutate(async () => {
      for (const id of list) {
        if (!isValidId(id)) {
          results.push({ id, ok: false, error: '非法 id' })
          continue
        }
        const found = await this.findEntryIn(scope, id, { includeArchived: true })
        if (!found) {
          results.push({ id, ok: false, error: '未找到' })
          continue
        }
        const entry = found.entry
        const now = isoNow()
        if (action === 'approve') {
          if (found.kind !== 'inbox') {
            results.push({ id, ok: false, error: '不是候选条目' })
            continue
          }
          entry.status = 'verified'
          entry.updated = now
          const target = join(scope.dir, 'entries', `${id}.md`)
          await this.backupCurrent(target, scope, id)
          await this.atomicWrite(target, serializeEntry(entry, entry.body))
          await rm(join(scope.dir, 'inbox', `${id}.md`)).catch(() => {})
          await this.appendAudit({ op: 'approve', scope: scope.name, id, reason, note })
          results.push({ id, ok: true, status: 'verified' })
          continue
        }
        if (action === 'reject') {
          if (found.kind !== 'inbox') {
            results.push({ id, ok: false, error: '不是候选条目' })
            continue
          }
          entry.status = 'archived'
          entry.updated = now
          entry.archivedAt = now
          entry.archiveReason = reason || 'rejected'
          await this.atomicWrite(join(scope.dir, 'archive', `${id}.md`), serializeEntry(entry, entry.body))
          await rm(join(scope.dir, 'inbox', `${id}.md`)).catch(() => {})
          await this.appendAudit({ op: 'reject', scope: scope.name, id, reason, note })
          results.push({ id, ok: true, status: 'archived' })
          continue
        }
        if (action === 'archive') {
          if (found.kind === 'archive') {
            results.push({ id, ok: false, error: '已在归档中' })
            continue
          }
          entry.status = 'archived'
          entry.updated = now
          entry.archivedAt = now
          entry.archiveReason = reason || 'archived'
          await this.atomicWrite(join(scope.dir, 'archive', `${id}.md`), serializeEntry(entry, entry.body))
          await rm(join(scope.dir, 'entries', `${id}.md`)).catch(() => {})
          await rm(join(scope.dir, 'inbox', `${id}.md`)).catch(() => {})
          await this.appendAudit({ op: 'archive', scope: scope.name, id, reason, note })
          results.push({ id, ok: true, status: 'archived' })
          continue
        }
        if (action === 'restore') {
          if (found.kind !== 'archive') {
            results.push({ id, ok: false, error: '不在归档中' })
            continue
          }
          entry.status = 'verified'
          entry.updated = now
          delete entry.archivedAt
          delete entry.archiveReason
          const target = join(scope.dir, 'entries', `${id}.md`)
          await this.backupCurrent(target, scope, id)
          await this.atomicWrite(target, serializeEntry(entry, entry.body))
          await rm(join(scope.dir, 'archive', `${id}.md`)).catch(() => {})
          await this.appendAudit({ op: 'restore', scope: scope.name, id, reason, note })
          results.push({ id, ok: true, status: 'verified' })
        }
      }
    })
    return { ok: results.every(item => item.ok), results }
  }

  async setPin(id, scopeArg, cwd, pin) {
    const scope = await this.resolveScopeArg(scopeArg ?? 'project', cwd)
    const found = await this.findEntryIn(scope, id)
    if (!found) throw new Error(`未找到记忆 ${id}`)
    const entry = found.entry
    entry.pin = pin === true
    entry.updated = isoNow()
    await this.mutate(async () => {
      const kind = found.kind === 'inbox' ? 'inbox' : 'entries'
      const path = join(scope.dir, kind, `${id}.md`)
      if (kind === 'entries') await this.backupCurrent(path, scope, id)
      await this.atomicWrite(path, serializeEntry(entry, entry.body))
      await this.appendAudit({ op: 'pin', scope: scope.name, id, pin: entry.pin })
    })
    return { ok: true, id, scope: scope.name, pin: entry.pin }
  }

  async findEntryIn(scope, id, { includeArchived = false } = {}) {
    const locations = [
      { kind: 'entry', path: join(scope.dir, 'entries', `${id}.md`) },
      { kind: 'inbox', path: join(scope.dir, 'inbox', `${id}.md`) },
    ]
    if (includeArchived) locations.push({ kind: 'archive', path: join(scope.dir, 'archive', `${id}.md`) })
    for (const location of locations) {
      try {
        const raw = await readFile(location.path, 'utf8')
        const { data, body } = parseEntry(raw)
        const entry = normalizeEntry(data, body, {
          id,
          status: location.kind === 'inbox' ? 'candidate' : (data.status ?? 'verified'),
          scope: scope.name,
        })
        entry.scope = scope.name
        entry.path = location.path
        return { entry, scope, kind: location.kind }
      } catch { /* next location */ }
    }
    return null
  }

  async read(id, scopeArg, cwd, { version = null, record = true } = {}) {
    const requested = scopeArg ?? 'auto'
    if (version) {
      const found = await this.findAnywhere(id, requested, cwd)
      if (!found) throw new Error(`未找到记忆 ${id}`)
      const history = await this.history(id, found.scope.name, cwd)
      const item = history.find(entry => entry.version === String(version).replace(/\.md$/, ''))
      if (!item) throw new Error(`没有版本 ${version}`)
      const raw = await readFile(item.path, 'utf8')
      const { data, body } = parseEntry(raw)
      const entry = normalizeEntry(data, body, { id, status: data.status ?? 'verified', scope: found.scope.name })
      entry.scope = found.scope.name
      return { entry, body: entry.body, version: item.version }
    }
    const found = await this.findAnywhere(id, requested, cwd)
    if (!found) throw new Error(`未找到记忆 ${id}，先用 memory_search 检索`)
    if (record && found.kind === 'entry') {
      this.usage.recordRead(found.scope.name, id)
      await this.usage.flush()
    }
    return { entry: found.entry, body: found.entry.body }
  }

  async findAnywhere(id, scopeArg, cwd) {
    const requested = String(scopeArg ?? 'auto')
    if (requested === 'inbox' || requested === 'archive') {
      const scopes = await this.resolveReadScopes('auto', cwd)
      for (const scope of scopes) {
        const found = await this.findEntryIn(scope, id, { includeArchived: requested === 'archive' })
        if (found && (requested === 'archive' ? found.kind === 'archive' : found.kind === 'inbox')) return found
      }
      return null
    }
    const scopes = await this.resolveReadScopes(requested, cwd)
    for (const scope of scopes) {
      const found = await this.findEntryIn(scope, id, { includeArchived: requested === 'archive' })
      if (found) return found
    }
    return null
  }

  // ── history ───────────────────────────────────────────────────────────

  async history(id, scopeArg, cwd) {
    const scope = await this.resolveScopeArg(scopeArg ?? 'project', cwd)
    const dir = join(scope.dir, 'history', id)
    let files = []
    try { files = await readdir(dir) } catch { return [] }
    const result = []
    for (const file of files.filter(name => name.endsWith('.md')).sort().reverse()) {
      const path = join(dir, file)
      try {
        const info = await stat(path)
        const raw = await readFile(path, 'utf8')
        const { data } = parseEntry(raw)
        result.push({
          version: file.slice(0, -3),
          path,
          size: info.size,
          title: data.title ?? null,
          status: data.status ?? null,
          updated: data.updated ?? null,
        })
      } catch { /* skip */ }
    }
    return result
  }

  async restoreVersion(id, version, scopeArg, cwd) {
    const scope = await this.resolveScopeArg(scopeArg ?? 'project', cwd)
    const history = await this.history(id, scope.name, cwd)
    const item = history.find(entry => entry.version === String(version).replace(/\.md$/, ''))
    if (!item) throw new Error(`没有版本 ${version}`)
    const raw = await readFile(item.path, 'utf8')
    const { data, body } = parseEntry(raw)
    const entry = normalizeEntry(data, body, { id, status: data.status ?? 'verified', scope: scope.name })
    entry.scope = scope.name
    const target = join(scope.dir, 'entries', `${id}.md`)
    await this.mutate(async () => {
      await this.backupCurrent(target, scope, id)
      await this.atomicWrite(target, serializeEntry(entry, entry.body))
      await this.appendAudit({ op: 'restore-version', scope: scope.name, id, version: item.version })
    })
    return { ok: true, id, version: item.version, entry }
  }

  // ── search and inbox ──────────────────────────────────────────────────

  async listInbox(scopeArg, cwd, query = '') {
    const parsed = parseQuery(query)
    const terms = parsed.terms.filter(term => !parsed.raw.trim() || parsed.raw.trim() !== '*')
    const scopes = await this.resolveReadScopes(scopeArg === 'inbox' ? 'auto' : scopeArg, cwd)
    const candidates = []
    for (const scope of scopes) {
      let files = []
      try { files = await readdir(join(scope.dir, 'inbox')) } catch { continue }
      for (const file of files) {
        if (!file.endsWith('.md')) continue
        try {
          const path = join(scope.dir, 'inbox', file)
          const raw = await readFile(path, 'utf8')
          const { data, body } = parseEntry(raw)
          const entry = normalizeEntry(data, body, { id: file.slice(0, -3), status: 'candidate', scope: scope.name })
          const haystack = tokenize(`${entry.title} ${entry.summary} ${entry.body} ${entry.tags.join(' ')}`)
          if (terms.length > 0 && !terms.some(term => haystack.includes(term))) continue
          const info = await stat(path)
          candidates.push({
            id: entry.id,
            scope: scope.name,
            title: entry.title,
            summary: entry.summary,
            body: entry.body,
            tags: entry.tags,
            type: entry.type,
            importance: entry.importance,
            created: entry.created,
            mtime: info.mtimeMs,
            source: entry.source,
          })
        } catch { /* skip malformed candidate */ }
      }
    }
    return candidates.sort((a, b) => b.mtime - a.mtime)
  }

  /** Every candidate in every registered scope, newest file first. */
  async listAllInbox() {
    const lists = await Promise.all(
      this.allScopeNames().map(name => this.listInbox(name, process.cwd()).catch(() => [])),
    )
    return lists.flat().sort((a, b) => b.mtime - a.mtime)
  }

  /** Every verified memory in every registered scope, newest update first. */
  async listAllEntries() {
    const all = []
    for (const name of this.allScopeNames()) {
      const entries = name === 'global' ? this.entries.global : (this.entries.projects[name] ?? [])
      for (const entry of entries) {
        if (entry.status !== 'verified') continue
        all.push({ ...entry, scope: name })
      }
    }
    return all.sort((a, b) => (Date.parse(b.updated ?? '') || 0) - (Date.parse(a.updated ?? '') || 0))
  }

  async search(query, { scope: scopeArg = 'auto', cwd, limit, explain = false, includeExpired = false } = {}) {
    const parsed = parseQuery(query)
    const maxCards = Math.max(1, Math.min(50, limit ?? this.config.maxCards ?? 3))
    if (String(scopeArg) === 'inbox') {
      const candidates = await this.listInbox('inbox', cwd, query)
      const hits = candidates.slice(0, maxCards).map(item => ({ ...item, score: 0, why: ['候选箱'] }))
      return { hits, cards: this.renderInboxCards(hits), parsed }
    }
    if (!parsed.terms.length && !parsed.tags.length && !parsed.phrases.length && !parsed.raw.trim()) {
      return { hits: [], cards: '', parsed }
    }
    const scopes = await this.resolveReadScopes(scopeArg, cwd)
    const merged = new Map()
    for (const scope of scopes) {
      const index = scope.name === 'global' ? this.indexes.global : this.indexes.projects[scope.name]
      if (!index) continue
      const results = searchIndex(index, parsed, {
        now: Date.now(),
        staleAfterDays: this.config.staleAfterDays ?? 90,
        limit: maxCards * 4,
        usage: this.usage,
        includeExpired,
      })
      for (const hit of results) {
        const boost = scope.name === 'global' ? 0.04 : 0.1
        const key = `${scope.name}:${hit.id}`
        const previous = merged.get(key)
        const next = { ...hit, score: hit.score + boost }
        if (!previous || next.score > previous.score) merged.set(key, next)
      }
    }
    let hits = [...merged.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    const scopeFilter = parsed.filters.scope
    if (scopeFilter.length > 0) {
      hits = hits.filter(hit => scopeFilter.some(item => hit.scope === item || hit.scope.startsWith(`${item}-`)))
    }
    hits = hits.slice(0, maxCards)
    const cards = this.renderCards(hits, { explain })
    for (const hit of hits) this.usage.recordScore(hit.scope, hit.id, hit.score)
    await this.usage.flush()
    return { hits, cards, parsed }
  }

  renderCards(hits, { explain = false } = {}) {
    const budget = this.config.cardBudgetBytes ?? 1200
    const lines = []
    let bytes = 0
    for (const hit of hits) {
      const tags = hit.tags?.length > 0 ? ` ${hit.tags.map(tag => `#${tag}`).join(' ')}` : ''
      const stale = hit.stale ? ' [stale]' : ''
      const why = explain && hit.why?.length ? ` {${hit.why.join('; ')}}` : ''
      const line = `- [${hit.scope}] ${hit.title} (${hit.id}) — ${hit.summary}${tags}${stale}${why}`
      const size = Buffer.byteLength(line, 'utf8') + 1
      if (bytes + size > budget) break
      lines.push(line)
      bytes += size
    }
    return lines.join('\n')
  }

  renderInboxCards(hits) {
    const budget = this.config.cardBudgetBytes ?? 1200
    const lines = []
    let bytes = 0
    for (const hit of hits) {
      const source = hit.source?.kind ? ` <${hit.source.kind}>` : ''
      const line = `- [候选][${hit.scope}] ${hit.title} (${hit.id}) — ${hit.summary}${source}`
      const size = Buffer.byteLength(line, 'utf8') + 1
      if (bytes + size > budget) break
      lines.push(line)
      bytes += size
    }
    return lines.join('\n')
  }

  // ── snapshots ─────────────────────────────────────────────────────────

  async ensureSnapshot(sessionId, scope, query, { force = false } = {}) {
    const cached = await loadSnapshot(this.home, sessionId)
    if (!force && cached && cached.version === SNAPSHOT_VERSION && cached.scopeName === scope.name) return cached
    const snapshot = await buildSnapshot(this, scope, {
      query,
      sessionId,
      includeCore: this.config.coreProjection !== true,
    })
    await saveSnapshot(this.home, sessionId, snapshot)
    return snapshot
  }

  /** Backward-compatible wrapper for 0.1.0 callers. */
  async buildSnapshot(scope, query = '') {
    return buildSnapshot(this, scope, {
      query,
      includeCore: this.config.coreProjection !== true,
    })
  }

  /** Backward-compatible wrapper for 0.1.0 callers. */
  async archive(id, scopeArg, cwd, reason = 'archived') {
    const result = await this.review([id], 'archive', cwd, { scope: scopeArg, reason })
    return { ok: result.ok, id, scope: result.results[0]?.scope ?? scopeArg }
  }

  // ── stats and health ──────────────────────────────────────────────────

  async stats() {
    const scopes = this.allScopeNames()
    const byStatus = {}
    const byType = {}
    const byScope = {}
    const tags = {}
    let bytes = 0
    let core = 0
    let pinned = 0
    let expired = 0
    let stale = 0
    let total = 0
    for (const name of scopes) {
      const entries = name === 'global' ? this.entries.global : (this.entries.projects[name] ?? [])
      byScope[name] = { total: entries.length, verified: 0, candidate: 0, archived: 0 }
      for (const entry of entries) {
        total += 1
        bytes += Buffer.byteLength(entry.body, 'utf8')
        byStatus[entry.status] = (byStatus[entry.status] ?? 0) + 1
        byType[entry.type] = (byType[entry.type] ?? 0) + 1
        byScope[name][entry.status] = (byScope[name][entry.status] ?? 0) + 1
        if (entry.core) core += 1
        if (entry.pin) pinned += 1
        if (isExpired(entry)) expired += 1
        if (isStale(entry, this.config.staleAfterDays ?? 90)) stale += 1
        for (const tag of entry.tags ?? []) tags[tag] = (tags[tag] ?? 0) + 1
      }
    }
    const topTags = Object.entries(tags).sort((a, b) => b[1] - a[1]).slice(0, 12)
    return {
      total,
      bytes,
      core,
      pinned,
      expired,
      stale,
      byStatus,
      byType,
      byScope,
      topTags,
      inbox: await this.countInbox(),
      archived: await this.countArchived(),
      scopes: scopes.length,
      diagnostics: this.diagnostics.slice(0, 20),
    }
  }

  async health() {
    const all = []
    for (const name of this.allScopeNames()) {
      const entries = name === 'global' ? this.entries.global : (this.entries.projects[name] ?? [])
      for (const entry of entries) all.push(entry)
    }
    const byFingerprint = new Map()
    const byTitle = new Map()
    for (const entry of all) {
      const fp = entryFingerprint(entry)
      const group = byFingerprint.get(fp) ?? []
      group.push(entry)
      byFingerprint.set(fp, group)
      const title = entry.title.toLowerCase()
      const titleGroup = byTitle.get(title) ?? []
      titleGroup.push(entry)
      byTitle.set(title, titleGroup)
    }
    const duplicates = [...byFingerprint.values()].filter(group => group.length > 1)
    const titleDuplicates = [...byTitle.values()].filter(group => group.length > 1 && new Set(group.map(item => item.id)).size > 1)
    const ids = new Set(all.map(entry => `${entry.scope}:${entry.id}`))
    const brokenLinks = []
    const untrusted = []
    const secretHits = []
    const oversized = []
    const noEvidence = []
    for (const entry of all) {
      for (const relation of [...(entry.supersedes ?? []), ...(entry.related ?? [])]) {
        const target = String(relation)
        if (!target) continue
        const key = `${entry.scope}:${target}`
        if (!ids.has(key)) brokenLinks.push({ scope: entry.scope, id: entry.id, relation: target })
      }
      if (entry.trust === 'model' && entry.status === 'verified') untrusted.push({ scope: entry.scope, id: entry.id })
      const scan = scanSecrets(entry.body)
      if (scan.hits.length > 0) secretHits.push({ scope: entry.scope, id: entry.id, hits: scan.hits })
      if (Buffer.byteLength(entry.body, 'utf8') > (this.config.maxBodyBytes ?? MAX_BODY_BYTES)) {
        oversized.push({ scope: entry.scope, id: entry.id, bytes: Buffer.byteLength(entry.body, 'utf8') })
      }
      if (entry.status === 'verified' && ['user', 'decision', 'constraint'].includes(entry.type) && !entry.evidence && !entry.source) {
        noEvidence.push({ scope: entry.scope, id: entry.id })
      }
    }
    const stale = all.filter(entry => isStale(entry, this.config.staleAfterDays ?? 90))
    const expired = all.filter(entry => isExpired(entry))
    return {
      total: all.length,
      duplicates: duplicates.map(group => group.map(entry => `${entry.scope}/${entry.id}`)),
      titleDuplicates: titleDuplicates.map(group => group.map(entry => `${entry.scope}/${entry.id}`)),
      brokenLinks: brokenLinks.slice(0, 50),
      untrusted,
      secretHits: secretHits.slice(0, 20),
      oversized,
      noEvidence: noEvidence.slice(0, 50),
      stale: stale.map(entry => `${entry.scope}/${entry.id}`),
      expired: expired.map(entry => `${entry.scope}/${entry.id}`),
      inbox: await this.countInbox(),
      archived: await this.countArchived(),
      diagnostics: this.diagnostics,
    }
  }

  // ── export/import plumbing ────────────────────────────────────────────

  async allEntries({ includeArchived = false } = {}) {
    const out = []
    for (const name of this.allScopeNames()) {
      const entries = name === 'global' ? this.entries.global : (this.entries.projects[name] ?? [])
      for (const entry of entries) out.push(entry)
      if (includeArchived) {
        const scope = this.scopeForName(name)
        let files = []
        try { files = await readdir(join(scope.dir, 'archive')) } catch { /* none */ }
        for (const file of files.filter(item => item.endsWith('.md'))) {
          try {
            const raw = await readFile(join(scope.dir, 'archive', file), 'utf8')
            const { data, body } = parseEntry(raw)
            const entry = normalizeEntry(data, body, { id: file.slice(0, -3), status: 'archived', scope: name })
            entry.scope = name
            out.push(entry)
          } catch { /* skip */ }
        }
      }
    }
    return out
  }

  // ── handoff and maintenance ───────────────────────────────────────────

  handoffPath(scopeName) {
    return join(stateDir(this.home), 'handoff', `${scopeName}.json`)
  }

  async recordHandoff(scopeName, { sessionId, turn, text, kind = 'progress' }) {
    if (!this.config.handoff) return null
    const clean = truncateChars(String(text ?? '').replace(/\s+/g, ' ').trim(), 200)
    if (!clean) return null
    const path = this.handoffPath(scopeName)
    await mkdir(join(stateDir(this.home), 'handoff'), { recursive: true })
    const record = { scope: scopeName, sessionId: String(sessionId ?? ''), turn: turn ?? null, text: clean, kind, at: isoNow() }
    await this.atomicWrite(path, `${JSON.stringify(record, null, 2)}\n`)
    return record
  }

  async readHandoff(scopeName) {
    if (!this.config.handoff) return null
    try {
      const data = JSON.parse(await readFile(this.handoffPath(scopeName), 'utf8'))
      return data && typeof data.text === 'string' ? data : null
    } catch {
      return null
    }
  }

  async maybeMaintenance() {
    if (this.config.enableMaintenance === false) return null
    const path = join(stateDir(this.home), 'maintenance.json')
    let last = 0
    try { last = Date.parse(JSON.parse(await readFile(path, 'utf8')).lastRun) || 0 } catch { /* first run */ }
    if (Date.now() - last < 24 * 3600 * 1000) return null
    const report = await runMaintenance(this)
    await this.atomicWrite(path, `${JSON.stringify({ lastRun: isoNow(), report }, null, 2)}\n`)
    this.lastMaintenance = report
    return report
  }
}

export { resolveHome }
