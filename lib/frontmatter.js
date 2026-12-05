import yaml from 'js-yaml'
import {
  MAX_TITLE_CHARS, MAX_SUMMARY_CHARS, asArray, clamp01, normalizeForCompare,
  sha256, stringList, truncateChars,
} from './guard.js'
import { SCHEMA_VERSION } from './version.js'

export const ENTRY_TYPES = ['user', 'feedback', 'project', 'reference', 'decision', 'constraint', 'procedure', 'episode']
export const ENTRY_STATUS = ['candidate', 'verified', 'disputed', 'superseded', 'archived']

const TYPE_ALIASES = {
  fact: 'reference',
  note: 'reference',
  memory: 'reference',
  preference: 'user',
  profile: 'user',
  identity: 'user',
  lesson: 'feedback',
  rule: 'constraint',
  spec: 'decision',
  task: 'project',
  progress: 'project',
  artifact: 'procedure',
}

const STATUS_ALIASES = {
  approved: 'verified',
  active: 'verified',
  pending: 'candidate',
  inbox: 'candidate',
  deleted: 'archived',
  forgotten: 'archived',
  obsolete: 'superseded',
}

const DEFAULT_IMPORTANCE = {
  user: 0.72,
  feedback: 0.6,
  project: 0.55,
  reference: 0.42,
  decision: 0.78,
  constraint: 0.85,
  procedure: 0.6,
  episode: 0.45,
}

export function parseEntry(text) {
  const raw = String(text ?? '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (!match) return { data: {}, body: raw.trim(), malformed: false, hasFrontmatter: false }
  let data
  try {
    data = yaml.load(match[1], { schema: yaml.CORE_SCHEMA }) ?? {}
  } catch {
    return { data: {}, body: raw.trim(), malformed: true, hasFrontmatter: true }
  }
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { data: {}, body: raw.trim(), malformed: true, hasFrontmatter: true }
  }
  return { data, body: match[2].trim(), malformed: false, hasFrontmatter: true }
}

function cleanScalar(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const text = value.trim()
    return text || undefined
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'boolean') return value
  return undefined
}

function isoOrUndefined(value) {
  const text = cleanScalar(value)
  if (typeof text !== 'string') return undefined
  const time = Date.parse(text)
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined
}

function sourceOf(value) {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'string') {
    const text = value.trim()
    return text ? { kind: 'note', note: truncateChars(text, 300) } : undefined
  }
  if (typeof value !== 'object' || Array.isArray(value)) return undefined
  const kind = cleanScalar(value.kind) || 'note'
  const out = { kind: truncateChars(String(kind), 40) }
  for (const key of ['sessionId', 'turn', 'seq', 'path', 'url', 'note', 'tool', 'model']) {
    const raw = cleanScalar(value[key])
    if (raw !== undefined) out[key] = typeof raw === 'string' ? truncateChars(raw, 400) : raw
  }
  return out
}

export function entryType(value) {
  const text = String(value ?? '').toLowerCase()
  const mapped = TYPE_ALIASES[text] ?? text
  return ENTRY_TYPES.includes(mapped) ? mapped : 'reference'
}

export function entryStatus(value, fallback = 'verified') {
  const text = String(value ?? '').toLowerCase()
  const mapped = STATUS_ALIASES[text] ?? text
  return ENTRY_STATUS.includes(mapped) ? mapped : fallback
}

export function deriveSummary(body, max = MAX_SUMMARY_CHARS) {
  const lines = String(body ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const line = lines.find(item => !/^#{1,6}\s/.test(item) && !/^```/.test(item) && !/^[-*+]\s*$/.test(item))
    ?? lines[0]
    ?? ''
  return truncateChars(line.replace(/^#{1,6}\s*/, '').replace(/^[-*+]\s*/, ''), max)
}

export function deriveTitle(body, max = 48) {
  const summary = deriveSummary(body, Math.max(max, 12))
  if (summary) return truncateChars(summary, max)
  return 'Untitled memory'
}

export function normalizeEntry(data, body, { id, status, scope, now = new Date().toISOString() } = {}) {
  const input = data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  const rawBody = String(body ?? input.body ?? '').trim()
  const type = entryType(input.type ?? input.kind)
  const nextStatus = entryStatus(status ?? input.status, 'verified')
  const title = truncateChars(
    cleanScalar(input.title) ? String(cleanScalar(input.title)) : deriveTitle(rawBody),
    MAX_TITLE_CHARS,
  )
  const summary = truncateChars(
    cleanScalar(input.summary) ? String(cleanScalar(input.summary)) : deriveSummary(rawBody),
    MAX_SUMMARY_CHARS,
  )
  const pin = input.pin === true
  const importance = clamp01(
    input.importance === undefined ? DEFAULT_IMPORTANCE[type] : Number(input.importance) > 1 ? Number(input.importance) / 100 : input.importance,
    DEFAULT_IMPORTANCE[type],
  )
  const confidence = clamp01(
    input.confidence === undefined ? (nextStatus === 'candidate' ? 0.45 : 0.85) : Number(input.confidence) > 1 ? Number(input.confidence) / 100 : input.confidence,
    nextStatus === 'candidate' ? 0.45 : 0.85,
  )
  const created = isoOrUndefined(input.created) ?? now
  const updated = isoOrUndefined(input.updated) ?? now
  const lastUsed = isoOrUndefined(input.lastUsed)
  const useCount = Number.isFinite(Number(input.useCount)) ? Math.max(0, Math.round(Number(input.useCount))) : 0
  const core = input.core === true || (input.core !== false && (pin || ((type === 'user' || type === 'constraint' || type === 'decision') && importance >= 0.7)))
  const source = sourceOf(input.source)
  const trust = ['user', 'model', 'imported', 'external'].includes(input.trust)
    ? input.trust
    : source?.kind === 'auto' || source?.kind === 'llm'
      ? 'model'
      : source?.kind === 'import'
        ? 'imported'
        : source?.kind === 'user'
          ? 'user'
          : 'user'
  const entry = {
    schemaVersion: SCHEMA_VERSION,
    id: String(id ?? input.id ?? '').trim(),
    title,
    type,
    status: nextStatus,
    summary,
    tags: stringList(input.tags, 16, 48),
    aliases: stringList(input.aliases, 12, 80),
    entities: stringList(input.entities, 16, 60),
    importance,
    confidence,
    core,
    pin,
    created,
    updated,
    lastUsed: lastUsed ?? null,
    useCount,
    validFrom: isoOrUndefined(input.validFrom) ?? null,
    validUntil: isoOrUndefined(input.validUntil) ?? null,
    evidence: cleanScalar(input.evidence) ? truncateChars(String(input.evidence), 800) : null,
    source: source ?? null,
    trust,
    supersedes: stringList(input.supersedes, 12, 80),
    supersededBy: cleanScalar(input.supersededBy) ? String(cleanScalar(input.supersededBy)) : null,
    related: stringList(input.related, 16, 80),
    body: rawBody,
  }
  if (scope) entry.scope = scope
  return entry
}

export function entryToData(entry) {
  const data = {
    schemaVersion: SCHEMA_VERSION,
    title: entry.title,
    type: entry.type,
    status: entry.status,
    summary: entry.summary,
    tags: entry.tags,
    aliases: entry.aliases,
    entities: entry.entities,
    importance: Math.round(entry.importance * 100) / 100,
    confidence: Math.round(entry.confidence * 100) / 100,
    core: entry.core === true,
    pin: entry.pin === true,
    created: entry.created,
    updated: entry.updated,
  }
  if (entry.lastUsed) data.lastUsed = entry.lastUsed
  if (entry.useCount) data.useCount = entry.useCount
  if (entry.validFrom) data.validFrom = entry.validFrom
  if (entry.validUntil) data.validUntil = entry.validUntil
  if (entry.evidence) data.evidence = entry.evidence
  if (entry.source) data.source = entry.source
  if (entry.trust) data.trust = entry.trust
  if (entry.supersedes?.length) data.supersedes = entry.supersedes
  if (entry.supersededBy) data.supersededBy = entry.supersededBy
  if (entry.related?.length) data.related = entry.related
  return data
}

export function serializeEntry(entryOrData, body) {
  const entry = body === undefined ? entryOrData : { ...entryOrData, body }
  const data = entryToData(entry)
  const dumped = yaml.dump(data, { lineWidth: 100, noRefs: true, sortKeys: false, skipInvalid: true })
  return `---\n${dumped}---\n\n${String(entry.body ?? '').trim()}\n`
}

export function isExpired(entry, now = Date.now()) {
  if (!entry?.validUntil) return false
  const time = Date.parse(entry.validUntil)
  return Number.isFinite(time) && time < now
}

export function ageDays(iso, now = Date.now()) {
  const time = Date.parse(iso ?? '')
  if (!Number.isFinite(time)) return 0
  return Math.max(0, (now - time) / (24 * 3600 * 1000))
}

export function isStale(entry, staleAfterDays = 90, now = Date.now()) {
  if (!entry) return false
  if (entry.pin || entry.core) return false
  const reference = entry.lastUsed ?? entry.updated ?? entry.created
  return ageDays(reference, now) > staleAfterDays
}

export function entryFingerprint(entry) {
  return sha256(`${entry.title}\n${entry.body}`)
}

export function contentKey(entry) {
  return normalizeForCompare(`${entry.title}\n${entry.body}`)
}

export function sameContent(a, b) {
  return entryFingerprint(a) === entryFingerprint(b)
}

export function parseDateOrNull(value) {
  const text = cleanScalar(value)
  if (typeof text !== 'string') return null
  const time = Date.parse(text)
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

export function summarizeEntry(entry) {
  return {
    id: entry.id,
    title: entry.title,
    type: entry.type,
    status: entry.status,
    summary: entry.summary,
    tags: entry.tags,
    importance: entry.importance,
    confidence: entry.confidence,
    pin: entry.pin,
    core: entry.core,
    updated: entry.updated,
    validUntil: entry.validUntil,
  }
}

export function mergeLists(...values) {
  const out = []
  for (const value of values) out.push(...asArray(value))
  return [...new Set(out.filter(Boolean))]
}
