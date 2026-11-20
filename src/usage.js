import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export class UsageStore {
  constructor(home) {
    this.path = join(home, 'state', 'usage.json')
    this.data = {}
    this.dirty = false
  }

  async load() {
    try {
      this.data = JSON.parse(await readFile(this.path, 'utf8'))
    } catch {
      this.data = {}
    }
  }

  key(scope, id) {
    return `${scope}:${id}`
  }

  get(scope, id) {
    return this.data[this.key(scope, id)] ?? { reads: 0, lastRead: null }
  }

  recordRead(scope, id) {
    const key = this.key(scope, id)
    const prev = this.data[key] ?? { reads: 0, lastRead: null }
    this.data[key] = { reads: prev.reads + 1, lastRead: new Date().toISOString() }
    this.dirty = true
  }

  async flush() {
    if (!this.dirty) return
    await mkdir(dirname(this.path), { recursive: true })
    await writeFile(this.path, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8')
    this.dirty = false
  }
}