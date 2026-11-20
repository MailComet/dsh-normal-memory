import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tokenize, hasQuerySignal } from '../src/tokenizer.js'

test('latin words are lowercased', () => {
  assert.deepEqual(tokenize('Hello World'), ['hello', 'world'])
})

test('Chinese produces bigrams', () => {
  const terms = tokenize('记忆插件')
  assert.ok(terms.includes('记忆'))
  assert.ok(terms.includes('忆插'))
  assert.ok(terms.includes('插件'))
})

test('query signal requires a meaningful term', () => {
  assert.equal(hasQuerySignal('好的'), false)
  assert.equal(hasQuerySignal('记忆插件怎么用'), true)
  assert.equal(hasQuerySignal('pkexec'), true)
})