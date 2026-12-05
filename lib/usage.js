import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { USAGE_VERSION } from './version.js'
import { safeJsonParse } from './guard.js'

/**
 * Usage is derived operational state: read counts, last read time, last search score.
 * It never lives in entry files, so a shared Markdown memory stays portable.
 */
export class UsageStore {
  constructor(home) {
    this.path = join(home, 'state', 'usage.json')
    this.data = { version: USAGE_VERSION, entries: {}, updated: null }
    this.dirty = false
  }

  async load() {
    const raw = safeJsonParse(await readFile(this.path, 'utf8').catch(() => ''), null)
    if (!raw || typeof raw !== 'object') return
    if (raw.entries && typeof raw.entries === 'object') {
      this.data = { version: USAGE_VERSION, entries: raw.entries, updated: raw.updated ?? null }
      return
    }
    // 0.1.0 wrote `{ "scope:id": { reads, lastRead } }` at the top level.
    const entries = {}
    for (const [key, value] of Object.entries(raw)) {
      if (!value || typeof value !== 'object') continue
      entries[key] = {
        reads: Math.max(0, Number(value.reads) || 0),
        lastRead: typeof value.lastRead === 'string' ? value.lastRead : null,
        lastScore: Number.isFinite(Number(value.lastScore)) ? Number(value.lastScore) : null,
      }
    }
    this.data = { version: USAGE_VERSION, entries, updated: null }
  }

  key(scope, id) {
    return `${scope}:${id}`
  }

  get(scope, id) {
    return this.data.entries[this.key(scope, id)] ?? { reads: 0, lastRead: null, lastScore: null }
  }

  recordRead(scope, id, score = null) {
    const key = this.key(scope, id)
    const prev = this.data.entries[key] ?? { reads: 0, lastRead: null, lastScore: null }
    this.data.entries[key] = {
      reads: prev.reads + 1,
      lastRead: new Date().toISOString(),
      lastScore: Number.isFinite(Number(score)) ? Number(score) : (prev.lastScore ?? null),
    }
    this.dirty = true
  }

  recordScore(scope, id, score) {
    if (!Number.isFinite(Number(score))) return
    const key = this.key(scope, id)
    const prev = this.data.entries[key] ?? { reads: 0, lastRead: null, lastScore: null }
    this.data.entries[key] = { ...prev, lastScore: Number(score) }
    this.dirty = true
  }

  async flush() {
    if (!this.dirty) return
    await mkdir(dirname(this.path), { recursive: true })
    const tmp = `${this.path}.tmp-${process.pid}-${Date.now()}`
    this.data.updated = new Date().toISOString()
    await writeFile(tmp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8')
    await rename(tmp, this.path)
    this.dirty = false
  }

  snapshot() {
    return JSON.parse(JSON.stringify(this.data))
  }

  prune(maxAgeDays = 365) {
    const cutoff = Date.now() - maxAgeDays * 24 * 3600 * 1000
    let removed = 0
    for (const [key, value] of Object.entries(this.data.entries)) {
      const time = Date.parse(value.lastRead ?? '')
      if (Number.isFinite(time) && time < cutoff && value.reads === 0) {
        delete this.data.entries[key]
        removed += 1
      }
    }
    if (removed > 0) this.dirty = true
    return removed
  }
}
