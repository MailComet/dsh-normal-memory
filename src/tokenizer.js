// Text normalization, CJK/Latin tokenization, query parsing and recall triggers.
// No external tokenizer dependency: Intl.Segmenter ships with Node 24.

const CJK_RUN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+/g
const LATIN_RUN = /[A-Za-z0-9][A-Za-z0-9._+#/-]*/g
const CJK_CHAR = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/
const segmenter = new Intl.Segmenter('zh-Hans', { granularity: 'word' })

export const STOPWORDS = new Set([
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '们', '这', '那', '有', '和', '与',
  '就', '也', '都', '而', '及', '或', '一个', '我们', '你们', '他们', '这个', '那个',
  '什么', '怎么', '为什么', '可以', '需要', '应该', '已经', '还是', '但是', '因为', '所以',
  '如果', '然后', '现在', '今天', '明天', '昨天', '就是', '不是', '没有', '自己', '时候',
  '问题', '东西', '事情', '地方', '方式', '一下', '一些', '这些', '那些', '以及', '对于',
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'was', 'were',
  'be', 'been', 'it', 'this', 'that', 'with', 'as', 'at', 'by', 'from', 'we', 'i', 'you',
])

const CONFIRMATIONS = new Set([
  '好的', '好', '好吧', '行', '可以', '嗯', '嗯嗯', '哦', '噢', '谢谢', '多谢',
  '继续', '对', '是的', '是', '收到', '明白', '了解', '知道了', 'ok', 'okay',
  'yes', 'no', 'thanks', 'thank you', '继续吧', '开始吧', '没问题',
])

const TRIGGER = /(?:记住|记一下|记下|别忘了|不要忘|以后都|以后不要|从现在起|从今以后|下次|上次|之前|以前|当时|我说过|我说的是|你不是说|你还记得|还记得|回忆|想起|用过|做过|决定|约定|习惯|偏好|我喜欢|我讨厌|我叫|我是|我的|remember|recall|last time|we discussed|as I said|you said|previously)/i

const QUESTION = /[?？]\s*$|[吗呢]\s*$|^(?:什么|怎么|为什么|哪|谁|多少|几|是否|能不能|可不可以)/

const MEMORY_QUESTION = /(?:记得|还记得|想起来|回忆|之前|上次|以前|我说过|我说的是|你不是说|用过|做过|remember|recall|last time|previously)/i

export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function splitCamel(word) {
  return word.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/\s+/)
}

function addLatin(terms, run) {
  const lower = run.toLowerCase()
  if (lower.length >= 2) terms.push(lower)
  for (const segment of lower.split('/')) {
    if (segment.length >= 2 && segment !== lower) terms.push(segment)
    for (const part of segment.split(/[._+#-]+/)) {
      if (part.length >= 2 && part !== lower) terms.push(part)
    }
  }
  if (/[A-Z]/.test(run)) {
    for (const part of splitCamel(run)) if (part.length >= 2 && part !== lower) terms.push(part)
  }
}

function cjkBigrams(run) {
  const out = []
  for (let i = 0; i < run.length - 1; i += 1) out.push(run.slice(i, i + 2))
  if (run.length === 1) out.push(run)
  return out
}

function addCjk(terms, run) {
  const seen = new Set()
  let wordLike = false
  for (const part of segmenter.segment(run)) {
    if (!part.isWordLike) continue
    wordLike = true
    if (part.segment.length > 1 && !seen.has(part.segment)) {
      seen.add(part.segment)
      terms.push(part.segment)
    }
  }
  for (const term of cjkBigrams(run)) {
    if (seen.has(term)) continue
    seen.add(term)
    terms.push(term)
  }
  if (!wordLike && run.length === 1 && !seen.has(run)) terms.push(run)
}

/** Tokenize mixed Chinese/Latin text into index terms. */
export function tokenize(text) {
  const normalized = normalizeText(text)
  if (!normalized) return []
  const terms = []
  for (const match of normalized.matchAll(CJK_RUN)) addCjk(terms, match[0])
  for (const match of normalized.matchAll(LATIN_RUN)) addLatin(terms, match[0])
  return terms
}

export function terms(text) {
  return [...new Set(tokenize(text))]
}

export function queryTerms(text) {
  return [...new Set(tokenize(text).filter(term => !STOPWORDS.has(term) && (term.length >= 2 || CJK_CHAR.test(term))))]
}

export function hasQuerySignal(query) {
  const normalized = normalizeText(query)
  if (!normalized) return false
  if (CONFIRMATIONS.has(normalized)) return false
  const candidates = queryTerms(normalized)
  return candidates.length > 0
}

export function isConfirmation(text) {
  return CONFIRMATIONS.has(normalizeText(text))
}

export function isQuestion(text) {
  return QUESTION.test(String(text ?? '').trim())
}

export function isMemoryTrigger(text) {
  return TRIGGER.test(String(text ?? ''))
}

export function isMemoryQuestion(text) {
  return MEMORY_QUESTION.test(String(text ?? ''))
}

export function splitSentences(text) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n')
  const out = []
  let buffer = ''
  const chars = [...source]
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]
    buffer += char
    const next = chars[index + 1]
    const periodBoundary = char === '.' && (!next || /\s/.test(next)) && !/\d$/.test(buffer.slice(0, -1))
    if (/[。！？!?；;\n]/.test(char) || periodBoundary) {
      const trimmed = buffer.trim()
      if (trimmed) out.push(trimmed)
      buffer = ''
    }
  }
  if (buffer.trim()) out.push(buffer.trim())
  return out
}

export function extractPhrases(text) {
  const source = String(text ?? '')
  const phrases = []
  for (const match of source.matchAll(/"([^"]{2,80})"|“([^”]{2,80})”/g)) {
    const value = (match[1] ?? match[2] ?? '').trim()
    if (value) phrases.push(value)
  }
  return phrases
}

/**
 * Parse a query into free text, phrases, tag filters and structured filters.
 * Examples: `#linux pkexec`, `type:decision scope:global 端口`, `is:stale`.
 */
export function parseQuery(raw) {
  const input = String(raw ?? '').trim()
  const tags = []
  const filters = { type: [], status: [], scope: [], is: [], after: null, before: null }
  let text = input

  text = text.replace(/(?:^|\s)#([\w\u4e00-\u9fff-]{1,40})/g, (_, tag) => {
    tags.push(String(tag).toLowerCase())
    return ' '
  })

  text = text.replace(/(?:^|\s)(tag|type|status|scope|is|after|before):("[^"]+"|\S+)/gi, (_, key, value) => {
    const k = key.toLowerCase()
    const v = String(value).replace(/^"|"$/g, '').trim()
    if (k === 'tag') tags.push(v.toLowerCase())
    else if (k === 'type') filters.type.push(v.toLowerCase())
    else if (k === 'status') filters.status.push(v.toLowerCase())
    else if (k === 'scope') filters.scope.push(v)
    else if (k === 'is') filters.is.push(v.toLowerCase())
    else if (k === 'after') filters.after = v
    else if (k === 'before') filters.before = v
    return ' '
  })

  const phrases = extractPhrases(text)
  for (const phrase of phrases) text = text.replace(phrase, ' ')
  text = text.replace(/["“”]/g, ' ').replace(/\s+/g, ' ').trim()

  return {
    raw: input,
    text,
    terms: queryTerms(text),
    phrases,
    tags: [...new Set(tags)],
    filters,
    trigger: isMemoryTrigger(input),
    memoryQuestion: isMemoryQuestion(input),
    confirmation: isConfirmation(input),
    question: isQuestion(input),
  }
}

export function normalizeQuery(text) {
  return normalizeText(text)
}

export function tokenOverlap(a, b) {
  const left = new Set(queryTerms(a))
  const right = new Set(queryTerms(b))
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const term of left) if (right.has(term)) shared += 1
  return shared / Math.min(left.size, right.size)
}
