const CJK = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/
const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' })

function cjkBigrams(run) {
  const terms = []
  for (let i = 0; i < run.length - 1; i += 1) terms.push(run.slice(i, i + 2))
  if (run.length === 1) terms.push(run)
  return terms
}

export function tokenize(text) {
  const terms = []
  const lower = String(text).toLowerCase()
  const runs = lower.match(/[a-z0-9]+|[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/g) ?? []
  for (const run of runs) {
    if (CJK.test(run)) {
      for (const { segment, isWordLike } of segmenter.segment(run)) {
        if (isWordLike && segment.length > 1) terms.push(segment)
      }
      terms.push(...cjkBigrams(run))
    } else if (run.length > 1) {
      terms.push(run)
    }
  }
  return terms
}

const CONFIRMATIONS = new Set([
  '好的', '好', '好吧', '行', '可以', '嗯', '嗯嗯', '哦', '噢', '谢谢',
  '继续', '对', '是的', '是', '收到', '明白', '了解', 'ok', 'okay', 'yes', 'no',
])

export function hasQuerySignal(query) {
  const terms = tokenize(query)
  return terms.some(term => term.length >= 2 && !CONFIRMATIONS.has(term))
}
