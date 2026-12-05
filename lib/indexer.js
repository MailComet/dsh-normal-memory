import { tokenize } from './tokenizer.js'
import { isExpired, isStale, ageDays } from './frontmatter.js'
import { normalizeForCompare, sanitizeForPrompt, truncateUtf8 } from './guard.js'
import { INDEX_VERSION } from './version.js'

const K1 = 1.2
const B = 0.75
const FIELD_WEIGHTS = { title: 3, aliases: 3, tags: 2.5, summary: 2, body: 1 }

function fieldTokens(entry) {
  return {
    title: tokenize(entry.title),
    aliases: tokenize(entry.aliases?.join(' ') ?? ''),
    tags: tokenize(entry.tags?.join(' ') ?? ''),
    summary: tokenize(entry.summary),
    body: tokenize(entry.body),
  }
}

function weightedLength(fields) {
  let length = 0
  for (const [field, tokens] of Object.entries(fields)) length += tokens.length * FIELD_WEIGHTS[field]
  return Math.max(1, length)
}

export function buildIndex(scope, entries) {
  const docs = {}
  const postings = new Map()
  let totalLen = 0

  for (const entry of entries) {
    const fields = fieldTokens(entry)
    const len = weightedLength(fields)
    const termFields = new Map()
    for (const [field, tokens] of Object.entries(fields)) {
      for (const term of tokens) {
        let record = termFields.get(term)
        if (!record) {
          record = { title: 0, aliases: 0, tags: 0, summary: 0, body: 0 }
          termFields.set(term, record)
        }
        record[field] += 1
      }
    }
    docs[entry.id] = {
      len,
      title: entry.title,
      summary: entry.summary,
      tags: entry.tags ?? [],
      aliases: entry.aliases ?? [],
      type: entry.type,
      status: entry.status,
      importance: entry.importance,
      confidence: entry.confidence,
      pin: entry.pin,
      core: entry.core,
      created: entry.created,
      updated: entry.updated,
      lastUsed: entry.lastUsed,
      validUntil: entry.validUntil,
      path: entry.path,
      hash: entry.hash,
      fields: {
        title: fields.title.join(' '),
        aliases: fields.aliases.join(' '),
        tags: fields.tags.join(' '),
        summary: fields.summary.join(' '),
        body: fields.body.join(' '),
      },
    }
    totalLen += len
    for (const [term, tf] of termFields) {
      let posting = postings.get(term)
      if (!posting) {
        posting = { df: 0, docs: new Map() }
        postings.set(term, posting)
      }
      posting.df += 1
      posting.docs.set(entry.id, tf)
    }
  }

  const N = entries.length
  return {
    version: INDEX_VERSION,
    scope,
    builtAt: new Date().toISOString(),
    N,
    avgdl: N > 0 ? totalLen / N : 0,
    docs,
    postings,
    terms: [...postings.keys()].sort(),
  }
}

export function serializeIndex(index) {
  const postings = {}
  for (const [term, posting] of index.postings) {
    postings[term] = {
      df: posting.df,
      docs: [...posting.docs.entries()].map(([id, tf]) => [id, tf.title, tf.aliases, tf.tags, tf.summary, tf.body]),
    }
  }
  return {
    version: INDEX_VERSION,
    scope: index.scope,
    builtAt: index.builtAt,
    N: index.N,
    avgdl: index.avgdl,
    docs: index.docs,
    postings,
  }
}

function safeIncludes(haystack, needle) {
  if (!haystack || !needle) return false
  return haystack.includes(needle)
}

function exactFieldBoost(doc, phrase) {
  const normalized = normalizeForCompare(phrase)
  if (!normalized) return 0
  let boost = 0
  const title = normalizeForCompare(doc.title)
  const summary = normalizeForCompare(doc.summary)
  const aliases = normalizeForCompare((doc.aliases ?? []).join(' '))
  const body = normalizeForCompare(doc.fields?.body ?? '')
  if (safeIncludes(title, normalized)) boost += 1.6
  if (safeIncludes(aliases, normalized)) boost += 1.4
  if (safeIncludes(summary, normalized)) boost += 0.8
  if (safeIncludes(body, normalized)) boost += 0.45
  return boost
}

function tagBoost(doc, queryTags) {
  if (!queryTags.length) return 0
  const tags = new Set((doc.tags ?? []).map(tag => String(tag).toLowerCase()))
  let boost = 0
  for (const tag of queryTags) if (tags.has(tag)) boost += 0.9
  return boost
}

function recencyBoost(doc, now) {
  const time = Date.parse(doc.lastUsed ?? doc.updated ?? doc.created ?? '')
  if (!Number.isFinite(time)) return 0
  const days = Math.max(0, (now - time) / (24 * 3600 * 1000))
  return Math.max(0, 1 - days / 365) * 0.18
}

function usageBoost(stat) {
  if (!stat) return 0
  return Math.log1p(Math.max(0, stat.reads ?? 0)) * 0.03
}

function passesFilters(doc, entry, parsed, options) {
  const { now = Date.now(), staleAfterDays = 90, includeExpired = false } = options
  const filters = parsed.filters ?? {}
  if (!includeExpired && isExpired(entry, now)) return false
  if (filters.type.length > 0 && !filters.type.includes(doc.type)) return false
  if (filters.status.length > 0 && !filters.status.includes(doc.status)) return false
  if (filters.after) {
    const time = Date.parse(doc.created ?? doc.updated ?? '')
    if (Number.isFinite(time) && time < Date.parse(filters.after)) return false
  }
  if (filters.before) {
    const time = Date.parse(doc.created ?? doc.updated ?? '')
    if (Number.isFinite(time) && time > Date.parse(filters.before)) return false
  }
  for (const flag of filters.is ?? []) {
    if (flag === 'stale' && !isStale(entry, staleAfterDays, now)) return false
    if (flag === 'expired' && !isExpired(entry, now)) return false
    if (flag === 'pinned' && !doc.pin) return false
    if (flag === 'core' && !doc.core) return false
    if (flag === 'candidate' && doc.status !== 'candidate') return false
    if (flag === 'verified' && doc.status !== 'verified') return false
    if (flag === 'untagged' && (doc.tags?.length ?? 0) > 0) return false
  }
  return true
}

function cosineFallback(query, doc) {
  const left = new Set(tokenize(query))
  const right = new Set(tokenize([
    doc.title, doc.summary, (doc.tags ?? []).join(' '), (doc.aliases ?? []).join(' '),
    doc.fields?.body ?? '',
  ].join(' ')))
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const term of left) if (right.has(term)) shared += 1
  return shared / Math.sqrt(left.size * right.size)
}

function charGramSimilarity(query, doc) {
  const grams = (text) => {
    const normalized = normalizeForCompare(text)
    const out = new Set()
    for (let i = 0; i < normalized.length - 1; i += 1) out.add(normalized.slice(i, i + 2))
    return out
  }
  const queryGrams = grams(query)
  if (queryGrams.size === 0) return 0
  const docGrams = grams(`${doc.title} ${doc.summary} ${(doc.tags ?? []).join(' ')} ${(doc.aliases ?? []).join(' ')} ${(doc.fields?.body ?? '').slice(0, 800)}`)
  if (docGrams.size === 0) return 0
  let shared = 0
  for (const gram of queryGrams) if (docGrams.has(gram)) shared += 1
  return shared / Math.min(queryGrams.size, docGrams.size)
}

/**
 * Rank one scope. Returns raw scores plus a `why` list for explainability.
 * The caller merges scopes and applies per-scope boosts.
 */
export function searchIndex(index, parsed, options = {}) {
  const {
    now = Date.now(), staleAfterDays = 90, limit = 50, usage = null,
    includeExpired = false, fuzzy = true,
  } = options
  if (!index || index.N === 0) return []
  const query = parsed.text || ''
  const terms = parsed.terms?.length > 0 ? [...new Set(parsed.terms)] : [...new Set(tokenize(query))]
  const scores = new Map()
  const whys = new Map()

  const add = (id, score, why) => {
    if (!Number.isFinite(score) || score <= 0) return
    scores.set(id, (scores.get(id) ?? 0) + score)
    if (why) {
      const list = whys.get(id) ?? new Set()
      list.add(why)
      whys.set(id, list)
    }
  }

  for (const term of terms) {
    const posting = index.postings.get(term)
    if (!posting) continue
    const idf = Math.log(1 + (index.N - posting.df + 0.5) / (posting.df + 0.5))
    for (const [id, tf] of posting.docs) {
      const doc = index.docs[id]
      if (!doc) continue
      const tfWeighted = tf.title * FIELD_WEIGHTS.title
        + tf.aliases * FIELD_WEIGHTS.aliases
        + tf.tags * FIELD_WEIGHTS.tags
        + tf.summary * FIELD_WEIGHTS.summary
        + tf.body * FIELD_WEIGHTS.body
      const norm = tfWeighted + K1 * (1 - B + B * (doc.len / (index.avgdl || 1)))
      const score = idf * (tfWeighted * (K1 + 1)) / Math.max(1e-9, norm)
      const fields = []
      if (tf.title) fields.push('title')
      if (tf.aliases) fields.push('alias')
      if (tf.tags) fields.push('tag')
      if (tf.summary) fields.push('summary')
      if (tf.body) fields.push('body')
      add(id, score, `词:${term}@${fields.join('+') || 'text'}`)
    }
  }

  // Exact phrases and title/summary containment are worth more than scattered term matches.
  for (const phrase of parsed.phrases ?? []) {
    const needle = normalizeForCompare(phrase)
    if (!needle) continue
    for (const [id, doc] of Object.entries(index.docs)) {
      const boost = exactFieldBoost(doc, phrase)
      if (boost > 0) add(id, boost, `短语:${phrase}`)
    }
  }

  // A free-text query that exactly matches the title is usually what the user means.
  const normalizedQuery = normalizeForCompare(query)
  if (normalizedQuery.length >= 2) {
    for (const [id, doc] of Object.entries(index.docs)) {
      if (normalizeForCompare(doc.title) === normalizedQuery) add(id, 2.2, '标题精确')
      if (safeIncludes(normalizeForCompare(doc.title), normalizedQuery)) add(id, 0.9, '标题包含')
      if (safeIncludes(normalizeForCompare((doc.aliases ?? []).join(' ')), normalizedQuery)) add(id, 0.8, '别名包含')
    }
  }

  // Prefix matching helps identifiers, error codes and version numbers.
  if (terms.length > 0) {
    const prefixes = terms.filter(term => term.length >= 3).slice(0, 8)
    if (prefixes.length > 0) {
      for (const candidate of index.terms) {
        for (const prefix of prefixes) {
          if (!candidate.startsWith(prefix) || candidate === prefix) continue
          const posting = index.postings.get(candidate)
          if (!posting) continue
          const idf = Math.log(1 + (index.N - posting.df + 0.5) / (posting.df + 0.5))
          for (const [id, tf] of posting.docs) {
            const weight = (tf.title * 1.2 + tf.aliases + tf.tags + tf.summary * 0.5 + tf.body * 0.25)
            add(id, idf * weight * 0.18, `前缀:${prefix}→${candidate}`)
          }
        }
      }
    }
  }

  // Tag queries and #tag tokens.
  for (const [id, doc] of Object.entries(index.docs)) {
    const boost = tagBoost(doc, parsed.tags ?? [])
    if (boost > 0) add(id, boost, `标签:${(parsed.tags ?? []).join(',')}`)
  }

  // If lexical recall produced nothing, fall back to term cosine and character bigrams.
  if (scores.size === 0 && fuzzy && query.trim()) {
    for (const [id, doc] of Object.entries(index.docs)) {
      const score = Math.max(cosineFallback(query, doc) * 1.4, charGramSimilarity(query, doc) * 1.2)
      if (score > 0.12) add(id, score, '模糊回退')
    }
  }

  // Filter-only queries (type:, status:, is:core) still list matching entries.
  const hasFilters = (parsed.filters?.type?.length ?? 0) > 0
    || (parsed.filters?.status?.length ?? 0) > 0
    || (parsed.filters?.is?.length ?? 0) > 0
    || Boolean(parsed.filters?.after)
    || Boolean(parsed.filters?.before)
  if (scores.size === 0 && hasFilters) {
    for (const [id, doc] of Object.entries(index.docs)) {
      add(id, 0.2 + (doc.importance ?? 0) * 0.2, '过滤条件')
    }
  }

  const results = []
  for (const [id, baseScore] of scores) {
    const doc = index.docs[id]
    const entry = {
      id, title: doc.title, summary: doc.summary, tags: doc.tags, aliases: doc.aliases,
      type: doc.type, status: doc.status, importance: doc.importance, pin: doc.pin,
      core: doc.core, created: doc.created, updated: doc.updated, lastUsed: doc.lastUsed,
      validUntil: doc.validUntil, path: doc.path, hash: doc.hash,
    }
    if (!passesFilters(doc, entry, parsed, { now, staleAfterDays, includeExpired })) continue
    let score = baseScore + recencyBoost(doc, now) + (doc.importance ?? 0) * 0.28
    if (doc.pin) score += 0.35
    if (doc.core) score += 0.12
    score += usageBoost(usage?.get?.(index.scope, id))
    if (doc.status !== 'verified') score *= 0.72
    results.push({
      id,
      scope: index.scope,
      score,
      title: doc.title,
      summary: doc.summary,
      tags: doc.tags,
      type: doc.type,
      status: doc.status,
      pin: Boolean(doc.pin),
      core: Boolean(doc.core),
      importance: doc.importance,
      updated: doc.updated,
      validUntil: doc.validUntil,
      stale: isStale(entry, staleAfterDays, now),
      why: [...(whys.get(id) ?? [])].slice(0, 5),
    })
  }
  return results
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, Math.max(1, limit))
}

function rank(entry, usage, now) {
  const stat = usage?.get?.(entry.scope, entry.id)
  const reads = stat?.reads ?? 0
  const lastUsed = Date.parse(entry.lastUsed ?? '') || 0
  const updated = Date.parse(entry.updated) || 0
  return (entry.pin ? 1e12 : 0) + (entry.core ? 1e10 : 0) + (entry.importance ?? 0) * 1e6
    + reads * 1e3 + Math.max(lastUsed, updated) / 1e6 + ageDays(entry.created, now) * -1
}

export function renderMemoryMd(entries, usage, budgetBytes, { now = Date.now() } = {}) {
  const active = entries.filter(entry => entry.status === 'verified' && !isExpired(entry, now))
  const sorted = [...active].sort((a, b) => rank(b, usage, now) - rank(a, usage, now))
  const core = sorted.filter(entry => entry.core || entry.pin)
  const rest = sorted.filter(entry => !entry.core && !entry.pin)
  const lines = []
  let bytes = 0
  let omitted = 0
  let wroteCoreHeading = false
  let wroteIndexHeading = false

  const push = (line) => {
    const size = Buffer.byteLength(line, 'utf8') + 1
    if (bytes + size > budgetBytes) {
      omitted += 1
      return false
    }
    lines.push(line)
    bytes += size
    return true
  }

  for (const entry of core) {
    if (!wroteCoreHeading) {
      if (!push('## 核心')) break
      wroteCoreHeading = true
    }
    const tags = entry.tags.length > 0 ? ` ${entry.tags.map(tag => `#${tag}`).join(' ')}` : ''
    const pin = entry.pin ? ' [pin]' : ''
    if (!push(`- [${entry.title}](entries/${entry.id}.md) — ${entry.summary}${tags}${pin}`)) continue
  }
  if (rest.length > 0) {
    if (push('## 索引')) wroteIndexHeading = true
    if (wroteIndexHeading) {
      for (const entry of rest) {
        const tags = entry.tags.length > 0 ? ` ${entry.tags.map(tag => `#${tag}`).join(' ')}` : ''
        const line = `- [${entry.title}](entries/${entry.id}.md) — ${entry.summary}${tags}`
        if (!push(line)) continue
      }
    }
  }
  if (omitted > 0) push(`… 另有 ${omitted} 条未列出，用 memory_search 检索。`)
  return sanitizeForPrompt(lines.join('\n'))
}

export function renderEntryLine(entry, { detail = 'summary' } = {}) {
  const tags = entry.tags?.length > 0 ? ` ${entry.tags.map(tag => `#${tag}`).join(' ')}` : ''
  const flags = [entry.pin ? 'pin' : '', entry.core ? 'core' : '', entry.status !== 'verified' ? entry.status : '', isExpired(entry) ? 'expired' : '']
    .filter(Boolean)
    .join(',')
  const suffix = flags ? ` [${flags}]` : ''
  const text = detail === 'title' ? entry.title : `${entry.title} — ${entry.summary}`
  return truncateUtf8(`- ${text} (${entry.id})${tags}${suffix}`, 320)
}
