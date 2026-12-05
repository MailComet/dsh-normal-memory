import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { stateDir } from './paths.js'
import { normalizeText, splitSentences, tokenOverlap, isQuestion, isConfirmation } from './tokenizer.js'
import { normalizeForCompare, scanPromptInjection, scanSecrets, sha256, truncateChars, safeJsonParse } from './guard.js'

const PATTERNS = [
  {
    re: /(?:请|帮我|务必)?记住[：:，,\s]*(.+)/,
    type: 'user',
    importance: 0.9,
    tags: ['explicit', 'auto'],
    label: '显式记忆',
  },
  {
    re: /(?:以后都|从现在起|从今以后|接下来都|之后都)(.+)/,
    type: 'constraint',
    importance: 0.88,
    tags: ['explicit', 'rule', 'auto'],
    label: '长期约定',
  },
  {
    re: /(?:不要|不能|别|禁止|不许|务必|必须|只能|只准|只能|记得)(.+)/,
    type: 'constraint',
    importance: 0.82,
    tags: ['constraint', 'auto'],
    label: '约束',
  },
  {
    re: /(?:我(?:更)?喜欢|我(?:更)?讨厌|我(?:更)?偏好|我习惯|我不喜欢|我更愿意)(.+)/,
    type: 'user',
    importance: 0.8,
    tags: ['preference', 'auto'],
    label: '偏好',
  },
  {
    re: /(?:我是|我叫|我在|我的(?:名字|学校|专业|工作|设备|邮箱|账号|项目)|我用|我住)(.+)/,
    type: 'user',
    importance: 0.72,
    tags: ['identity', 'auto'],
    label: '身份/环境',
  },
  {
    re: /(?:决定|确定|采用|改成|改用|就用|定为|选(?:用)?)(.+)/,
    type: 'decision',
    importance: 0.8,
    tags: ['decision', 'auto'],
    label: '决定',
  },
  {
    re: /(?:项目|仓库|服务|部署|端口|路径|配置|目录|版本|依赖)(.+)/,
    type: 'project',
    importance: 0.58,
    tags: ['project', 'auto'],
    label: '项目事实',
  },
  {
    re: /(?:踩坑|报错|失败|教训|解决|修好|根因|下次注意)(.+)/,
    type: 'feedback',
    importance: 0.62,
    tags: ['lesson', 'auto'],
    label: '经验',
  },
]

const MAX_SENTENCE = 600
const MAX_CANDIDATES = 3

function stripMarkup(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~>#]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function titleFor(sentence, label) {
  let text = sentence
    .replace(/^(?:请|帮我|务必)?记住[：:，,\s]*/i, '')
    .replace(/^(?:以后都|从现在起|从今以后|接下来都|之后都)/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  text = text.replace(/[。！？!?].*$/, '').trim()
  if (!text) text = label
  return truncateChars(text, 42)
}

function patternFor(sentence) {
  let best = null
  for (const pattern of PATTERNS) {
    const match = pattern.re.exec(sentence)
    if (!match) continue
    if (!best || pattern.importance > best.importance) best = pattern
  }
  return best
}

/**
 * Deterministic candidate extraction. This never calls a model and never commits:
 * every result still goes through the inbox and human review.
 */
export function extractCandidates(text, { now = new Date().toISOString(), limit = MAX_CANDIDATES } = {}) {
  const source = String(text ?? '')
  const sentences = []
  for (const raw of splitSentences(source)) {
    const cleaned = stripMarkup(raw)
    if (!cleaned || cleaned.length < 8 || cleaned.length > MAX_SENTENCE) continue
    if (isConfirmation(cleaned)) continue
    if (/^(?:https?:|\/\/|```|[-–—]{2,}|\|)/.test(cleaned)) continue
    if (isQuestion(cleaned) && !/记住|记一下|以后都|不要忘/.test(cleaned)) continue
    sentences.push(cleaned)
  }

  const out = []
  const seen = new Set()
  for (const sentence of sentences) {
    const pattern = patternFor(sentence)
    if (!pattern) continue
    const secret = scanSecrets(sentence)
    if (secret.hits.length > 0) continue
    const injection = scanPromptInjection(sentence)
    if (injection.suspicious) continue
    const title = titleFor(sentence, pattern.label)
    const key = normalizeForCompare(title)
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      title,
      body: truncateChars(sentence, 800),
      type: pattern.type,
      tags: [...new Set([...pattern.tags, 'capture'])],
      importance: pattern.importance,
      confidence: 0.45,
      core: pattern.type === 'user' || pattern.type === 'constraint' || pattern.type === 'decision',
      evidence: truncateChars(sentence, 400),
      source: null,
      created: now,
      updated: now,
    })
    if (out.length >= limit) break
  }
  return out
}

async function existingTexts(store, scopeName, cwd) {
  const texts = []
  const add = (entry) => texts.push(`${entry.title}\n${entry.body}`)
  for (const entry of store.entries.global) add(entry)
  for (const entry of (store.entries.projects[scopeName] ?? [])) add(entry)
  try {
    const inbox = await store.listInbox(scopeName, cwd)
    for (const item of inbox) if (item.body) texts.push(`${item.title}\n${item.body}`)
  } catch { /* inbox read is best effort */ }
  return texts
}

function isNearDuplicate(candidate, texts) {
  for (const text of texts) {
    if (tokenOverlap(`${candidate.title} ${candidate.body}`, text) >= 0.72) return true
    if (normalizeForCompare(candidate.body) === normalizeForCompare(text)) return true
  }
  return false
}

async function loadRate(store) {
  const path = join(stateDir(store.home), 'capture.json')
  const data = safeJsonParse(await readFile(path, 'utf8').catch(() => ''), {}) ?? {}
  const day = new Date().toISOString().slice(0, 10)
  if (data.day !== day) return { path, data: { day, heuristic: 0, llm: 0, lastTurn: {}, lastAt: {} } }
  return { path, data }
}

async function saveRate(path, data) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

/**
 * Extract and write candidate entries from one turn of human messages.
 * Rate limits are per day and per session; nothing is auto-approved.
 */
export async function captureTurn(store, { scope, sessionId, turn, messages = [], sourceKind = 'auto' }) {
  if (store.effective('autoCapture') === 'off') return { created: 0, skipped: 0, ids: [] }
  const maxPerDay = store.config.autoCaptureMaxPerDay ?? 20
  if (maxPerDay <= 0) return { created: 0, skipped: 0, ids: [] }
  const { path, data } = await loadRate(store)
  if ((data.heuristic ?? 0) >= maxPerDay) return { created: 0, skipped: 0, ids: [], limited: true }

  const human = []
  for (const message of messages) {
    const sourceKind = message?.source?.kind
    const isHuman = sourceKind === 'user' || (message?.role === 'user' && (sourceKind === undefined || sourceKind === 'user'))
    if (!isHuman) continue
    const content = Array.isArray(message?.content)
      ? message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
      : String(message?.content ?? '')
    if (content.trim()) human.push(content)
  }
  const text = human.join('\n')
  if (!text.trim()) return { created: 0, skipped: 0, ids: [] }

  const maxPerTurn = store.config.autoCaptureMaxPerTurn ?? 3
  const candidates = extractCandidates(text, { limit: maxPerTurn })
  const texts = await existingTexts(store, scope.name, scope.root ?? process.cwd())
  const created = []
  let skipped = 0
  for (const candidate of candidates) {
    if (isNearDuplicate(candidate, texts)) {
      skipped += 1
      continue
    }
    const result = await store.commit({
      ...candidate,
      scope: scope.name,
      source: {
        kind: sourceKind,
        sessionId: String(sessionId ?? ''),
        turn: Number(turn) || null,
        note: sourceKind === 'llm' ? 'llm-capture' : 'heuristic-capture',
      },
    }, scope.root ?? process.cwd(), { reason: `${sourceKind}-capture` })
    created.push(result.id)
    texts.push(`${candidate.title}\n${candidate.body}`)
  }
  data.heuristic = (data.heuristic ?? 0) + created.length
  data.lastTurn[String(sessionId ?? '')] = Number(turn) || 0
  data.lastAt[String(sessionId ?? '')] = new Date().toISOString()
  await saveRate(path, data)
  return { created: created.length, skipped, ids: created }
}

function transcriptOf(messages) {
  const lines = []
  for (const message of messages) {
    const role = message?.role ?? 'user'
    const content = Array.isArray(message?.content)
      ? message.content.filter(block => block.type === 'text').map(block => block.text).join('\n')
      : String(message?.content ?? '')
    if (!content.trim()) continue
    lines.push(`${role}: ${truncateChars(content, 1200)}`)
    if (Buffer.byteLength(lines.join('\n'), 'utf8') > 6000) break
  }
  return lines.join('\n')
}

function parseCandidateJson(text) {
  const raw = String(text ?? '').trim()
  const start = raw.indexOf('[')
  const end = raw.lastIndexOf(']')
  if (start >= 0 && end > start) {
    const parsed = safeJsonParse(raw.slice(start, end + 1), null)
    if (Array.isArray(parsed)) return parsed
  }
  return []
}

/**
 * Optional LLM extraction. It is disabled unless autoCapture === 'llm', runs at most once
 * every N turns, and still writes only candidates. Failure is silent by design.
 */
export async function captureWithLlm(ctx, store, { scope, sessionId, turn, messages = [], modelSelection = null }) {
  if (store.effective('autoCapture') !== 'llm') return { created: 0, skipped: 0, ids: [] }
  const llm = ctx.get('llm')
  if (!llm || typeof llm.stream !== 'function') return { created: 0, skipped: 0, ids: [], unavailable: true }
  const minGap = store.config.llmCaptureMinTurnGap ?? 3
  const { path, data } = await loadRate(store)
  const sid = String(sessionId ?? '')
  const lastTurn = Number(data.lastTurn?.[sid] ?? 0)
  if (turn && lastTurn && turn - lastTurn < minGap) return { created: 0, skipped: 0, ids: [], gap: true }
  const maxPerDay = store.config.llmCaptureMaxPerDay ?? 20
  if ((data.llm ?? 0) >= maxPerDay) return { created: 0, skipped: 0, ids: [], limited: true }
  const header = modelSelection ?? null
  const provider = store.config.llmCaptureProvider || header?.provider
  const model = store.config.llmCaptureModel || header?.model
  if (!provider || !model) return { created: 0, skipped: 0, ids: [], unavailable: true }

  const transcript = transcriptOf(messages)
  if (!transcript.trim()) return { created: 0, skipped: 0, ids: [] }
  const system = [
    '你是记忆抽取器。只抽取跨会话仍然有用的持久事实、用户偏好、约束、决定、项目事实、踩过的坑。',
    '不要抽取一次性的任务进度、寒暄、临时数值、密钥、密码、token、银行卡号。',
    '只输出 JSON 数组，不要 Markdown 代码块，不要解释。每项字段：title（<=40字）、body（<=300字）、type（user|feedback|project|reference|decision|constraint|procedure）、tags（字符串数组）、importance（0-1）、evidence（原文短引）。',
    '如果没有任何值得记住的内容，输出 []。',
  ].join('\n')
  let text = ''
  try {
    const stream = llm.stream({
      provider,
      model,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: `对话记录：\n${transcript}` }] }],
      maxTokens: 800,
      temperature: 0,
      sessionId,
      purpose: 'normal-memory-capture',
    })
    for await (const chunk of stream) {
      if (chunk?.type === 'text-delta') text += chunk.text
      if (text.length > 8000) break
    }
  } catch (error) {
    ctx.logger?.warn?.('normal-memory llm capture failed: %o', error)
    return { created: 0, skipped: 0, ids: [], error: String(error?.message ?? error) }
  }
  const items = parseCandidateJson(text).slice(0, store.config.autoCaptureMaxPerTurn ?? 3)
  const texts = await existingTexts(store, scope.name, scope.root ?? process.cwd())
  const ids = []
  let skipped = 0
  for (const item of items) {
    const title = truncateChars(String(item?.title ?? '').trim(), 42)
    const body = truncateChars(String(item?.body ?? '').trim(), 800)
    if (!title || !body) {
      skipped += 1
      continue
    }
    const candidate = {
      title,
      body,
      type: String(item?.type ?? 'reference'),
      tags: Array.isArray(item?.tags) ? item.tags.map(String).slice(0, 8) : ['llm', 'auto'],
      importance: Number(item?.importance) || 0.5,
      confidence: 0.55,
      evidence: truncateChars(String(item?.evidence ?? body), 400),
      source: { kind: 'llm', sessionId: sid, turn: Number(turn) || null, model },
    }
    if (isNearDuplicate(candidate, texts)) {
      skipped += 1
      continue
    }
    const result = await store.commit({ ...candidate, scope: scope.name }, scope.root ?? process.cwd(), { reason: 'llm-capture' })
    ids.push(result.id)
    texts.push(`${candidate.title}\n${candidate.body}`)
  }
  data.llm = (data.llm ?? 0) + ids.length
  data.lastTurn[sid] = Number(turn) || 0
  data.lastAt[sid] = new Date().toISOString()
  await saveRate(path, data)
  return { created: ids.length, skipped, ids }
}

export function candidateHash(candidate) {
  return sha256(`${candidate.title}\n${candidate.body}`)
}

export { normalizeText }
