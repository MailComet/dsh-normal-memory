import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex, serializeIndex, searchIndex } from '../src/indexer.js'
import { parseQuery } from '../src/tokenizer.js'
import { normalizeEntry } from '../src/frontmatter.js'

function entry(id, title, body, extra = {}) {
  return normalizeEntry({ title, type: 'reference', importance: 0.5, ...extra }, body, { id, status: 'verified', scope: 'global' })
}

const entries = [
  entry('pkexec', 'Use pkexec not sudo', '需要 root 时用 pkexec，不要用 sudo。', { type: 'constraint', importance: 0.9, tags: ['linux'] }),
  entry('port', 'API port', '本项目 API 端口是 8080。', { type: 'project', importance: 0.6, tags: ['api'] }),
  entry('deploy', 'Deploy path', '部署目录是 /srv/app，使用 systemd。', { tags: ['deploy'] }),
  entry('card', '银行卡规则', '银行卡账单日是每月 5 日。', { tags: ['finance'] }),
  entry('old', 'Old fact', '这条已经过期。', { validUntil: '2020-01-01T00:00:00.000Z' }),
]

const index = buildIndex('global', entries)

test('finds Chinese terms and returns explainable hits', () => {
  const hits = searchIndex(index, parseQuery('端口'), { limit: 5 })
  assert.equal(hits[0].id, 'port')
  assert.ok(hits[0].why.length > 0)
})

test('finds Latin identifiers', () => {
  const hits = searchIndex(index, parseQuery('pkexec'), { limit: 5 })
  assert.equal(hits[0].id, 'pkexec')
})

test('tag filter narrows results', () => {
  const hits = searchIndex(index, parseQuery('#linux root'), { limit: 5 })
  assert.deepEqual(hits.map(hit => hit.id), ['pkexec'])
})

test('type and status filters work', () => {
  assert.deepEqual(searchIndex(index, parseQuery('type:project'), { limit: 10 }).map(hit => hit.id), ['port'])
  assert.deepEqual(searchIndex(index, parseQuery('status:candidate'), { limit: 10 }).map(hit => hit.id), [])
})

test('expired entries are excluded unless requested', () => {
  assert.equal(searchIndex(index, parseQuery('过期'), { limit: 10 }).length, 0)
  const hits = searchIndex(index, parseQuery('过期'), { limit: 10, includeExpired: true })
  assert.equal(hits[0].id, 'old')
})

test('exact phrase ranks above scattered terms', () => {
  const hits = searchIndex(index, parseQuery('"部署目录"'), { limit: 5 })
  assert.equal(hits[0].id, 'deploy')
})

test('fuzzy fallback returns something for a typo', () => {
  const hits = searchIndex(index, parseQuery('pkecc'), { limit: 5 })
  assert.ok(hits.length >= 1)
})

test('empty query returns no hits', () => {
  assert.deepEqual(searchIndex(index, parseQuery(''), { limit: 5 }), [])
})

test('serialization is JSON-safe and round-trippable', () => {
  const json = JSON.parse(JSON.stringify(serializeIndex(index)))
  assert.equal(json.N, entries.length)
  assert.ok(json.postings && typeof json.postings === 'object')
})
