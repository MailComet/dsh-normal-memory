import { tokenize } from './tokenizer.js'
import { isExpired } from './frontmatter.js'
import { sanitizeForPrompt } from './guard.js'

const K1 = 1.2
const B = 0.75

function weightedTokens(entry) {
  const title = tokenize(entry.title)
  const tags = tokenize(entry.tags.join(' '))
  const summary = tokenize(entry.summary)
  const body = tokenize(entry.body)
  return [...title, ...title, ...title, ...tags, ...tags, ...summary, ...body]
}

export function buildIndex(scope, entries) {
  const docs = {}
  const postings = new Map()
  let totalLen = 0
  for (const entry of entries) {
    const tokens = weightedTokens(entry)
    const tf = new Map()
    for (const term of tokens) tf.set(term, (tf.get(term) ?? 0) + 1)
    docs[entry.id] = {
      len: tokens.length,
      title: entry.title,
      type: entry.type,
      tags: entry.tags,
      pin: entry.pin,
      summary: entry.summary,
      updated: entry.updated,
      validUntil: entry.validUntil,
      status: entry.status,
      path: entry.path,
      hash: entry.hash,
    }
    totalLen += tokens.length
    for (const [term, freq] of tf) {
      let posting = postings.get(term)
      if (!posting) {
        posting = { df: 0, docs: [] }
        postings.set(term, posting)
      }
      posting.df += 1
      posting.docs.push([entry.id, freq])
    }
  }
  const N = entries.length
  return {
    version: 1,
    scope,
    builtAt: new Date().toISOString(),
    N,
    avgdl: N > 0 ? totalLen / N : 0,
    docs,
    postings: Object.fromEntries(postings),
  }
}

export function bm25(index, query) {
  const terms = tokenize(query)
  if (terms.length === 0 || index.N === 0) return []
  const scores = new Map()
  const seen = new Set()
  for (const term of terms) {
    if (seen.has(term)) continue
    seen.add(term)
    const posting = index.postings[term]
    if (!posting) continue
    const idf = Math.log(1 + (index.N - posting.df + 0.5) / (posting.df + 0.5))
    for (const [id, tf] of posting.docs) {
      const doc = index.docs[id]
      if (!doc) continue
      const norm = tf + K1 * (1 - B + B * (doc.len / (index.avgdl || 1)))
      const score = idf * (tf * (K1 + 1)) / norm
      scores.set(id, (scores.get(id) ?? 0) + score)
    }
  }
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score)
}

function entryRank(entry, usage) {
  const stat = usage.get(entry.scope, entry.id)
  const reads = stat.reads
  const lastRead = stat.lastRead ? Date.parse(stat.lastRead) : 0
  const updated = Date.parse(entry.updated) || 0
  return (entry.pin ? 1e12 : 0) + reads * 1e9 + Math.max(lastRead, updated) / 1e6
}

export function renderMemoryMd(entries, usage, budgetBytes) {
  const active = entries.filter(entry => entry.status === 'verified' && !isExpired(entry))
  const sorted = [...active].sort((a, b) => entryRank(b, usage) - entryRank(a, usage))
  const lines = []
  let bytes = 0
  let omitted = 0
  for (const entry of sorted) {
    const tags = entry.tags.length > 0 ? ` ${entry.tags.map(tag => `#${tag}`).join(' ')}` : ''
    const pin = entry.pin ? ' [pin]' : ''
    const line = `- [${entry.title}](entries/${entry.id}.md) — ${entry.summary}${tags}${pin}`
    const size = Buffer.byteLength(line, 'utf8') + 1
    if (bytes + size > budgetBytes) {
      omitted += 1
      continue
    }
    lines.push(line)
    bytes += size
  }
  if (omitted > 0) lines.push(`… 另有 ${omitted} 条未列出，用 memory_search 检索。`)
  return sanitizeForPrompt(lines.join('\n'))
}