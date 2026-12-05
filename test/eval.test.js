import { test } from 'node:test'
import assert from 'node:assert/strict'
import { corpus, queries } from './fixtures/eval-corpus.mjs'
import { buildIndex, searchIndex } from '../src/indexer.js'
import { normalizeEntry } from '../src/frontmatter.js'
import { parseQuery } from '../src/tokenizer.js'

const entries = corpus.map(entry => normalizeEntry(entry, entry.body, { id: entry.id, status: 'verified', scope: 'global' }))
const index = buildIndex('global', entries)

function evaluate() {
  let hit1 = 0
  let mrr = 0
  const misses = []
  const started = process.hrtime.bigint()
  for (const { query, expected } of queries) {
    const hits = searchIndex(index, parseQuery(query), { limit: 5 })
    const rank = hits.findIndex(hit => hit.id === expected)
    if (rank === 0) hit1 += 1
    if (rank >= 0) mrr += 1 / (rank + 1)
    else misses.push({ query, expected, got: hits.map(hit => hit.id) })
  }
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
  return { hit1: hit1 / queries.length, mrr: mrr / queries.length, misses, p50: elapsedMs / queries.length }
}

test('retrieval eval reaches hit@1 >= 0.8 and MRR >= 0.85', () => {
  const result = evaluate()
  assert.ok(result.hit1 >= 0.8, `hit@1=${result.hit1}`)
  assert.ok(result.mrr >= 0.85, `MRR=${result.mrr}`)
  assert.equal(result.misses.length, 0, JSON.stringify(result.misses))
})

test('retrieval eval P50 stays under 20ms', () => {
  const result = evaluate()
  assert.ok(result.p50 < 20, `P50=${result.p50}ms`)
})
