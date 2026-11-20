import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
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
  while (true) {
    if (existsSync(join(dir, '.git'))) {
      return { root: dir, remote: readGitRemote(dir), kind: 'git' }
    }
    if (BUILD_MARKERS.some(marker => existsSync(join(dir, marker)))) {
      return { root: dir, remote: null, kind: 'marker' }
    }
    const parent = dirname(dir)
    if (parent === dir || dir === home) break
    dir = parent
  }
  return { root: resolve(cwd), remote: null, kind: 'cwd' }
}

export function computeScope(cwd) {
  const { root, remote, kind } = findRoot(cwd)
  let real = root
  try { real = realpathSync(root) } catch { /* keep logical root */ }
  const basis = remote || real
  const key = sha256(basis).slice(0, 12)
  const name = `${basename(root).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 40) || 'project'}-${key}`
  return { key, name, root, real, remote, kind }
}

export async function ensureScopeDirs(scopeDir) {
  for (const sub of ['entries', 'inbox', 'archive', 'history']) {
    await mkdir(join(scopeDir, sub), { recursive: true })
  }
}

export async function loadScopes(home) {
  const dir = projectsDir(home)
  const scopes = []
  let names = []
  try { names = await readdir(dir) } catch { return scopes }
  for (const name of names) {
    try {
      const data = JSON.parse(await readFile(join(dir, name, 'scope.json'), 'utf8'))
      scopes.push({ ...data, dir: join(dir, name) })
    } catch { /* skip malformed scope */ }
  }
  return scopes
}

function isAncestor(root, cwd) {
  const a = resolve(root)
  const b = resolve(cwd)
  return b === a || b.startsWith(a.endsWith('/') ? a : `${a}/`)
}

export async function resolveScope(home, cwd) {
  const scopes = await loadScopes(home)
  const matching = scopes
    .filter(scope => scope.root && isAncestor(scope.root, cwd))
    .sort((a, b) => b.root.length - a.root.length)
  if (matching.length > 0) return matching[0]

  const computed = computeScope(cwd)
  const existing = scopes.find(scope => scope.key === computed.key)
  if (existing) return existing

  const dir = join(projectsDir(home), computed.name)
  await ensureScopeDirs(dir)
  const record = {
    key: computed.key,
    name: computed.name,
    root: computed.root,
    real: computed.real,
    remote: computed.remote,
    kind: computed.kind,
    created: new Date().toISOString(),
  }
  await writeFile(join(dir, 'scope.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  return { ...record, dir }
}