import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { sha256 } from './guard.js'

const BUILD_MARKERS = [
  'package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml',
  'pom.xml', 'build.gradle', 'build.gradle.kts', '.hg', '.svn',
]

export function resolveHome(configured) {
  const raw = configured && String(configured).trim() ? String(configured).trim() : '~/.dsh/memory'
  const expanded = raw.startsWith('~') ? join(homedir(), raw.slice(1)) : raw
  return resolve(expanded)
}

export function globalDir(home) {
  return join(home, 'global')
}

export function projectsDir(home) {
  return join(home, 'projects')
}

export function stateDir(home) {
  return join(home, 'state')
}

export function backupsDir(home) {
  return join(home, 'backups')
}

export function scopeDir(home, name) {
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(String(name ?? ''))) throw new Error(`非法作用域名：${name}`)
  return join(projectsDir(home), name)
}

export function safeName(value, max = 40) {
  return String(value ?? '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
}

function readGitRemote(root) {
  try {
    const gitPath = join(root, '.git')
    let configDir = gitPath
    const stat = readFileSync(gitPath, 'utf8')
    if (stat.startsWith('gitdir:')) {
      configDir = resolve(root, stat.slice(7).trim())
      const common = join(configDir, 'commondir')
      if (existsSync(common)) configDir = resolve(configDir, readFileSync(common, 'utf8').trim())
    }
    const config = readFileSync(join(configDir, 'config'), 'utf8')
    const match = /\[remote "origin"\][^\[]*?url\s*=\s*(.+)/.exec(config)
    return match ? match[1].trim() : null
  } catch {
    return null
  }
}

function findRoot(cwd) {
  let dir = resolve(cwd)
  const home = homedir()
  let markerRoot = null
  while (true) {
    if (existsSync(join(dir, '.git'))) {
      return { root: dir, remote: readGitRemote(dir), kind: 'git' }
    }
    if (!markerRoot && BUILD_MARKERS.some(marker => existsSync(join(dir, marker)))) {
      markerRoot = dir
    }
    const parent = dirname(dir)
    if (parent === dir || dir === home) break
    dir = parent
  }
  if (markerRoot) return { root: markerRoot, remote: null, kind: 'marker' }
  return { root: resolve(cwd), remote: null, kind: 'cwd' }
}

export function computeScope(cwd) {
  const { root, remote, kind } = findRoot(cwd)
  let real = root
  try { real = realpathSync(root) } catch { /* keep logical root */ }
  const basis = remote || real
  const key = sha256(basis).slice(0, 12)
  const name = `${safeName(basename(root)) || 'project'}-${key}`
  return { key, name, root, real, remote, kind }
}

export async function ensureScopeDirs(dir) {
  for (const sub of ['entries', 'inbox', 'archive', 'history']) {
    await mkdir(join(dir, sub), { recursive: true })
  }
}

export async function loadScopes(home) {
  const dir = projectsDir(home)
  const scopes = []
  let names = []
  try { names = await readdir(dir) } catch { return scopes }
  for (const name of names) {
    const scopeDirectory = join(dir, name)
    try {
      const data = JSON.parse(await readFile(join(scopeDirectory, 'scope.json'), 'utf8'))
      if (!data || typeof data.name !== 'string') continue
      scopes.push({
        ...data,
        name: data.name,
        dir: scopeDirectory,
        title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : data.name,
        aliases: Array.isArray(data.aliases) ? data.aliases.map(String).slice(0, 8) : [],
      })
    } catch { /* skip malformed scope */ }
  }
  return scopes.sort((a, b) => a.name.localeCompare(b.name))
}

export async function writeScopeRecord(home, record) {
  const dir = scopeDir(home, record.name)
  await ensureScopeDirs(dir)
  await writeFile(join(dir, 'scope.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  return dir
}

export function isAncestor(root, cwd) {
  const a = resolve(root)
  const b = resolve(cwd)
  return b === a || b.startsWith(a.endsWith('/') ? a : `${a}/`)
}

export async function resolveScope(home, cwd) {
  const scopes = await loadScopes(home)
  const target = resolve(cwd ?? process.cwd())
  const matching = scopes
    .filter(scope => scope.root && isAncestor(scope.root, target))
    .sort((a, b) => b.root.length - a.root.length)
  if (matching.length > 0) return matching[0]

  const computed = computeScope(target)
  const existing = scopes.find(scope => scope.key === computed.key)
  if (existing) return existing

  const dir = join(projectsDir(home), computed.name)
  await ensureScopeDirs(dir)
  const record = {
    schemaVersion: 2,
    key: computed.key,
    name: computed.name,
    title: computed.name,
    root: computed.root,
    real: computed.real,
    remote: computed.remote,
    kind: computed.kind,
    aliases: [],
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
  }
  await writeFile(join(dir, 'scope.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  return { ...record, dir }
}

/** Find a scope by exact name, key, title or alias. */
export async function findScope(home, query) {
  const needle = String(query ?? '').trim()
  if (!needle) return null
  const scopes = await loadScopes(home)
  return scopes.find(scope =>
    scope.name === needle
    || scope.key === needle
    || scope.title === needle
    || (Array.isArray(scope.aliases) && scope.aliases.includes(needle))
  ) ?? null
}

export function scopeDisplayName(scope) {
  if (!scope) return 'global'
  if (scope.name === 'global') return 'global'
  return scope.title && scope.title !== scope.name ? `${scope.title} (${scope.name})` : scope.name
}
