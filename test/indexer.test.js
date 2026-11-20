import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildIndex, bm25, renderMemoryMd } from '../src/indexer.js'
import { UsageStore } from '../src/usage.js'

function entry(id, title, body, extra = {}) {
  return { id, title, body, summary: body.slice(0, 30), tags: [], type: 'reference', pin: false, status: 'verified', updated: '2026-11-20', validUntil: null, scope: 'global', ...extra }
}

test('bm25 ranks matching doc first', () => {
  const index = buildIndex('global', [
    entry('a', 'pkexec privilege', 'use pkexec for root'),
    entry('b', 'fonts', 'configure fontconfig'),
  ])
  const hits = bm25(index, 'pkexec')
  assert.equal(hits[0].id, 'a')
})

test('Chinese recall works', () => {
  const index = buildIndex('global', [
    entry('a', '记忆插件设计', '分层召回与显式写入'),
    entry('b', '浏览器操作', '控制 chrome'),
  ])
  const hits = bm25(index, '记忆 召回')
  assert.equal(hits[0].id, 'a')
})

test('renderMemoryMd respects byte budget', () => {
  const usage = new UsageStore('/tmp')
  const entries = Array.from({ length: 100 }, (_, i) => entry(`id-${i}`, `标题 ${i}`, '一段比较长的摘要内容用于测试预算裁剪'))
  const text = renderMemoryMd(entries, usage, 500)
  assert.ok(Buffer.byteLength(text, 'utf8') <= 600)
  assert.ok(text.includes('另有'))
})

test('expired entries are not rendered', () => {
  const usage = new UsageStore('/tmp')
  const entries = [entry('a', '过期', 'x', { validUntil: '2000-01-01' }), entry('b', '有效', 'y')]
  const text = renderMemoryMd(entries, usage, 4000)
  assert.ok(!text.includes('过期'))
  assert.ok(text.includes('有效'))
})