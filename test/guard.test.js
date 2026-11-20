import { test } from 'node:test'
import assert from 'node:assert/strict'
import { slugify, isValidId, scanSecrets, sanitizeForPrompt } from '../src/guard.js'

test('slugify ascii title', () => {
  assert.equal(slugify('Use pkexec not sudo'), 'use-pkexec-not-sudo')
})

test('slugify Chinese title falls back to hash', () => {
  const id = slugify('记忆插件设计')
  assert.match(id, /^m-[0-9a-f]{10}$/)
  assert.ok(isValidId(id))
})

test('reserved ids are rejected', () => {
  assert.equal(isValidId('memory'), false)
  assert.equal(isValidId('MEMORY'), false)
  assert.equal(isValidId('index'), false)
  assert.equal(isValidId('feedback-pkexec'), true)
})

test('secret scan redacts api keys and long digits', () => {
  const { redacted, hits } = scanSecrets('key sk-abcdefghijklmnopqrstuvwx and card 4111111111111111')
  assert.ok(redacted.includes('[REDACTED]'))
  assert.ok(!redacted.includes('sk-abcdefghijklmnopqrstuvwx'))
  assert.ok(hits.length >= 2)
})

test('sanitize strips control chars', () => {
  assert.equal(sanitizeForPrompt('a\u0000b\u0007c'), 'abc')
})