import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEntry, serializeEntry, normalizeEntry, isExpired } from '../src/frontmatter.js'

test('parse and serialize roundtrip', () => {
  const data = { title: '测试', type: 'feedback', tags: ['a', 'b'], pin: true }
  const text = serializeEntry(data, '正文内容')
  const parsed = parseEntry(text)
  assert.equal(parsed.malformed, false)
  assert.equal(parsed.data.title, '测试')
  assert.deepEqual(parsed.data.tags, ['a', 'b'])
  assert.equal(parsed.body, '正文内容')
})

test('malformed frontmatter is tolerated', () => {
  const parsed = parseEntry('---\n: : bad yaml [\n---\nbody')
  assert.equal(parsed.malformed, true)
})

test('no frontmatter treats whole text as body', () => {
  const parsed = parseEntry('just body')
  assert.equal(parsed.body, 'just body')
  assert.deepEqual(parsed.data, {})
})

test('normalize derives summary and defaults', () => {
  const entry = normalizeEntry({ title: 'T' }, '# 标题\n细节', { id: 't', status: 'verified' })
  assert.equal(entry.type, 'reference')
  assert.equal(entry.status, 'verified')
  assert.equal(entry.summary, '标题')
})

test('validUntil expiry', () => {
  const past = { validUntil: '2000-01-01' }
  const future = { validUntil: '2999-01-01' }
  assert.equal(isExpired(past), true)
  assert.equal(isExpired(future), false)
  assert.equal(isExpired({}), false)
})