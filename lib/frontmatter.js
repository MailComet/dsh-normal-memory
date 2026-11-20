import yaml from 'js-yaml'

export const ENTRY_TYPES = ['user', 'feedback', 'project', 'reference']
export const ENTRY_STATUS = ['candidate', 'verified', 'disputed', 'superseded']

export function parseEntry(text) {
  const raw = String(text)
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw)
  if (!match) return { data: {}, body: raw.trim(), malformed: false }
  let data
  try {
    data = yaml.load(match[1], { schema: yaml.CORE_SCHEMA }) ?? {}
  } catch {
    return { data: {}, body: raw.trim(), malformed: true }
  }
  if (typeof data !== 'object' || Array.isArray(data)) {
    return { data: {}, body: raw.trim(), malformed: true }
  }
  return { data, body: match[2].trim(), malformed: false }
}

export function serializeEntry(data, body) {
  const dumped = yaml.dump(data, { lineWidth: 100, noRefs: true, sortKeys: false })
  return `---\n${dumped}---\n\n${String(body).trim()}\n`
}

export function normalizeEntry(data, body, { id, status }) {
  const now = new Date().toISOString()
  const title = String(data.title ?? '').trim()
  const summary = String(data.summary ?? '').trim() || deriveSummary(body)
  return {
    id,
    title,
    type: ENTRY_TYPES.includes(data.type) ? data.type : 'reference',
    tags: Array.isArray(data.tags) ? data.tags.map(String).filter(Boolean).slice(0, 12) : [],
    summary: summary.slice(0, 60),
    created: data.created ?? now,
    updated: now,
    pin: data.pin === true,
    status: ENTRY_STATUS.includes(status) ? status : (ENTRY_STATUS.includes(data.status) ? data.status : 'verified'),
    validUntil: data.validUntil ?? null,
    evidence: data.evidence ?? null,
    aliases: Array.isArray(data.aliases) ? data.aliases.map(String).filter(Boolean).slice(0, 8) : [],
    source: data.source ?? null,
    body: String(body).trim(),
  }
}

export function deriveSummary(body) {
  const line = String(body).split(/\r?\n/).find(part => part.trim().length > 0) ?? ''
  return line.replace(/^#+\s*/, '').trim().slice(0, 60)
}

export function isExpired(entry, now = Date.now()) {
  if (!entry.validUntil) return false
  const time = Date.parse(entry.validUntil)
  return Number.isFinite(time) && time < now
}