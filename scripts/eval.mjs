#!/usr/bin/env node
// Retrieval benchmark: curated corpus + a synthetic 300-entry library for latency.
// Usage: node scripts/eval.mjs [--json]
import { corpus, queries } from '../test/fixtures/eval-corpus.mjs'
import { buildIndex, searchIndex } from '../src/indexer.js'
import { normalizeEntry } from '../src/frontmatter.js'
import { parseQuery } from '../src/tokenizer.js'

function build(entries) {
  return entries.map(entry => normalizeEntry(entry, entry.body, { id: entry.id, status: 'verified', scope: 'global' }))
}

function evaluate(index, list) {
  let hit1 = 0
  let mrr = 0
  const times = []
  const misses = []
  for (const { query, expected } of list) {
    const started = process.hrtime.bigint()
    const hits = searchIndex(index, parseQuery(query), { limit: 5 })
    times.push(Number(process.hrtime.bigint() - started) / 1e6)
    const rank = hits.findIndex(hit => hit.id === expected)
    if (rank === 0) hit1 += 1
    if (rank >= 0) mrr += 1 / (rank + 1)
    else misses.push({ query, expected, got: hits.map(hit => hit.id) })
  }
  times.sort((a, b) => a - b)
  return {
    queries: list.length,
    hit1: hit1 / list.length,
    mrr: mrr / list.length,
    p50ms: times[Math.floor(times.length * 0.5)],
    p95ms: times[Math.floor(times.length * 0.95)],
    misses,
  }
}

const curatedEntries = build(corpus)
const curated = evaluate(buildIndex('curated', curatedEntries), queries)

const synthetic = []
for (let i = 1; i <= 10; i += 1) {
  for (const entry of corpus) {
    synthetic.push({
      ...entry,
      id: `${entry.id}-${i}`,
      title: `${entry.title} 变体${i}`,
      body: `${entry.body} 这是第 ${i} 份变体，用于规模测试。`,
    })
  }
}
const large = evaluate(buildIndex('synthetic', build([...curatedEntries, ...synthetic])), queries)

const report = { curated, synthetic300: { ...large, entries: synthetic.length } }
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log('Normal Memory retrieval eval')
  console.log(`curated (${curated.queries} queries): hit@1=${curated.hit1.toFixed(3)} MRR=${curated.mrr.toFixed(3)} P50=${curated.p50ms.toFixed(2)}ms`)
  console.log(`synthetic (${curatedEntries.length + synthetic.length} entries, ${large.queries} queries): hit@1=${large.hit1.toFixed(3)} MRR=${large.mrr.toFixed(3)} P50=${large.p50ms.toFixed(2)}ms P95=${large.p95ms.toFixed(2)}ms`)
  if (curated.misses.length > 0) console.log('curated misses:', curated.misses)
  if (large.misses.length > 0) console.log('synthetic misses:', large.misses.slice(0, 10))
}
