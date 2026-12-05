import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, queryTerms, parseQuery, hasQuerySignal, isMemoryTrigger, splitSentences, normalizeText } from '../src/tokenizer.js'

test('normalizes full-width, case and whitespace', () => {
  assert.equal(normalizeText('  ＰＫＥＸＥＣ   不要用ＳＵＤＯ  '), 'pkexec 不要用sudo')
})

test('tokenizes Chinese and Latin without duplicate terms per run', () => {
  const terms = tokenize('我上次说过 pkexec 不要用 sudo，端口 8080')
  assert.ok(terms.includes('pkexec'))
  assert.ok(terms.includes('sudo'))
  assert.ok(terms.includes('8080'))
  assert.ok(terms.includes('端口'))
  assert.ok(terms.includes('上次'))
  assert.equal(terms.filter(term => term === 'pkexec').length, 1)
  assert.equal(terms.filter(term => term === '8080').length, 1)
})

test('keeps path-like identifiers together', () => {
  const terms = tokenize('文件 ~/.dsh/memory/global/MEMORY.md 和 v1.2.3')
  assert.ok(terms.includes('memory.md'))
  assert.ok(terms.includes('v1.2.3'))
})

test('queryTerms drops stopwords and single Latin letters', () => {
  const terms = queryTerms('the 的 端口 pkexec a')
  assert.ok(terms.includes('端口'))
  assert.ok(terms.includes('pkexec'))
  assert.ok(!terms.includes('the'))
  assert.ok(!terms.includes('a'))
})

test('parses tag and key:value filters', () => {
  const parsed = parseQuery('#linux type:constraint status:verified is:core scope:global "root 权限" pkexec')
  assert.deepEqual(parsed.tags, ['linux'])
  assert.deepEqual(parsed.filters.type, ['constraint'])
  assert.deepEqual(parsed.filters.status, ['verified'])
  assert.deepEqual(parsed.filters.is, ['core'])
  assert.deepEqual(parsed.filters.scope, ['global'])
  assert.deepEqual(parsed.phrases, ['root 权限'])
  assert.match(parsed.text, /pkexec/)
})

test('detects memory triggers and confirmations', () => {
  assert.equal(isMemoryTrigger('你上次说的 pkexec 是什么'), true)
  assert.equal(isMemoryTrigger('今天天气不错'), false)
  assert.equal(hasQuerySignal('好的'), false)
  assert.equal(hasQuerySignal('继续'), false)
  assert.equal(hasQuerySignal('pkexec 怎么用'), true)
})

test('splits sentences on Chinese and Latin boundaries', () => {
  const sentences = splitSentences('第一句。第二句！Third sentence. v1.2.3 不算边界。')
  assert.equal(sentences.length, 4)
  assert.ok(sentences[1].includes('第二句'))
  assert.ok(sentences[2].includes('Third sentence'))
})
