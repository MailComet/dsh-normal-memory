import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseEntry, serializeEntry, normalizeEntry, entryToData, isExpired, isStale,
  deriveSummary, entryType, entryStatus,
} from '../src/frontmatter.js'

function sample(overrides = {}) {
  return {
    title: 'Use pkexec',
    type: 'constraint',
    status: 'verified',
    tags: ['linux'],
    importance: 0.9,
    evidence: 'user said',
    ...overrides,
  }
}

test('round-trips v2 frontmatter and body', () => {
  const entry = normalizeEntry(sample(), '需要 root 时用 pkexec。', { id: 'use-pkexec', status: 'verified' })
  const text = serializeEntry(entry, entry.body)
  const parsed = parseEntry(text)
  assert.equal(parsed.malformed, false)
  assert.equal(parsed.data.title, 'Use pkexec')
  assert.equal(parsed.data.schemaVersion, 2)
  assert.equal(parsed.body, '需要 root 时用 pkexec。')
})

test('legacy 0.1.0 frontmatter gets v2 defaults without rewriting', () => {
  const legacy = '---\ntitle: 旧记忆\ntype: fact\ntags:\n  - old\ncreated: 2026-01-01T00:00:00.000Z\nupdated: 2026-01-01T00:00:00.000Z\n---\n\n旧正文\n'
  const parsed = parseEntry(legacy)
  const entry = normalizeEntry(parsed.data, parsed.body, { id: 'legacy', status: 'verified' })
  assert.equal(entry.type, 'reference')
  assert.equal(entry.schemaVersion, 2)
  assert.equal(entry.status, 'verified')
  assert.ok(entry.importance > 0)
  assert.equal(entry.core, false)
})

test('type and status aliases are normalized', () => {
  assert.equal(entryType('fact'), 'reference')
  assert.equal(entryType('rule'), 'constraint')
  assert.equal(entryType('unknown'), 'reference')
  assert.equal(entryStatus('approved'), 'verified')
  assert.equal(entryStatus('pending'), 'candidate')
  assert.equal(entryStatus('deleted'), 'archived')
})

test('importance and confidence clamp to 0..1, accepting percentages', () => {
  const entry = normalizeEntry(sample({ importance: 85, confidence: 120 }), 'x', { id: 'x', status: 'verified' })
  assert.equal(entry.importance, 0.85)
  assert.equal(entry.confidence, 1)
})

test('core defaults for user/constraint/decision with high importance', () => {
  assert.equal(normalizeEntry(sample(), 'x', { id: 'a', status: 'verified' }).core, true)
  assert.equal(normalizeEntry(sample({ type: 'reference', importance: 0.4 }), 'x', { id: 'b', status: 'verified' }).core, false)
  assert.equal(normalizeEntry(sample({ core: false }), 'x', { id: 'c', status: 'verified' }).core, false)
})

test('validUntil expiration and stale detection', () => {
  const entry = normalizeEntry(sample({ validUntil: '2020-01-01T00:00:00.000Z', updated: '2020-01-01T00:00:00.000Z' }), 'x', { id: 'expired', status: 'verified' })
  assert.equal(isExpired(entry), true)
  const stale = normalizeEntry(sample({ type: 'reference', importance: 0.2, updated: '2020-01-01T00:00:00.000Z' }), 'x', { id: 'stale', status: 'verified' })
  assert.equal(isStale(stale, 90), true)
  assert.equal(isStale({ ...stale, pin: true }, 90), false)
})

test('deriveSummary skips headings and empty bullets', () => {
  assert.equal(deriveSummary('# Heading\n\n- \n实际内容'), '实际内容')
})

test('entryToData excludes runtime fields', () => {
  const entry = normalizeEntry(sample(), 'body', { id: 'x', status: 'verified', scope: 'global' })
  entry.path = '/tmp/x.md'
  entry.hash = 'abc'
  entry.mtime = 1
  const data = entryToData(entry)
  assert.equal(data.path, undefined)
  assert.equal(data.hash, undefined)
  assert.equal(data.mtime, undefined)
  assert.equal(data.title, 'Use pkexec')
})
