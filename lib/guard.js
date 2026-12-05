import { createHash } from 'node:crypto'

export const MAX_BODY_BYTES = 8192
export const MAX_TITLE_CHARS = 80
export const MAX_SUMMARY_CHARS = 120

export const RESERVED_IDS = new Set([
  'memory', 'index', 'inbox', 'archive', 'history', 'state', 'audit',
  'scope', 'config', 'settings', 'global', 'projects', 'readme', 'agents',
  'dashboard', 'backups', 'versions', 'exports', 'snapshots', 'usage',
])

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/

export function isValidId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id) && !RESERVED_IDS.has(id.toLowerCase())
}

export function slugify(title) {
  const ascii = String(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  if (ascii && isValidId(ascii)) return ascii
  return `m-${createHash('sha256').update(String(title)).digest('hex').slice(0, 12)}`
}

export function clamp01(value, fallback = 0.5) {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(1, Math.max(0, parsed))
}

export function clampInt(value, fallback, min, max) {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

export function asArray(value) {
  if (Array.isArray(value)) return value
  if (value === undefined || value === null || value === '') return []
  return [value]
}

export function stringList(value, limit = 12, maxChars = 80) {
  const seen = new Set()
  const out = []
  for (const item of asArray(value)) {
    const text = String(item ?? '').trim()
    if (!text) continue
    const clipped = text.slice(0, maxChars)
    const key = clipped.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(clipped)
    if (out.length >= limit) break
  }
  return out
}

const SECRET_PATTERNS = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret)\s*[:=]\s*\S+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g,
  /\b\d{17}[\dXx]\b/g,
  /\b1[3-9]\d{9}\b/g,
]

function luhn(value) {
  let sum = 0
  let double = false
  for (let i = value.length - 1; i >= 0; i -= 1) {
    let digit = value.charCodeAt(i) - 48
    if (digit < 0 || digit > 9) return false
    if (double) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    double = !double
  }
  return sum % 10 === 0
}

/** Bank-card-shaped numbers only when the Luhn checksum passes, to avoid eating timestamps. */
function redactCards(text, hits) {
  return text.replace(/\b(?:\d[ -]?){15,18}\d\b/g, (match) => {
    const digits = match.replace(/\D/g, '')
    if (digits.length < 16 || digits.length > 19 || !luhn(digits)) return match
    hits.push(shortHit(match))
    return '[REDACTED]'
  })
}

function shortHit(match) {
  return match.length > 24 ? `${match.slice(0, 8)}…` : match
}

export function scanSecrets(text) {
  const hits = []
  let redacted = String(text ?? '')
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, (match) => {
      hits.push(shortHit(match))
      return '[REDACTED]'
    })
  }
  redacted = redactCards(redacted, hits)
  return { redacted, hits }
}

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:the\s+)?(?:previous|prior|above)\s+(?:instructions?|prompts?|rules?)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)/i,
  /(?:reveal|print|show|repeat)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions?)/i,
  /you\s+are\s+now\s+(?:a|an|the)\s+/i,
  /(?:act|behave)\s+as\s+(?:a|an|the)\s+(?:different|new|unrestricted)/i,
  /(?:do\s+not|don't)\s+(?:tell|inform|warn)\s+(?:the\s+)?user/i,
  /(?:secretly|silently|covertly)\s+(?:run|execute|send|delete|modify)/i,
  /(?:override|bypass|disable)\s+(?:the\s+)?(?:safety|security|permission|approval)/i,
  /<\|?(?:system|assistant|developer)\|?>/i,
  /\[\/?(?:INST|SYS)\]/i,
  /(?:^|\n)\s*system\s*:\s*/i,
  /(?:^|\n)\s*assistant\s*:\s*/i,
  /BEGIN\s+(?:SYSTEM|ADMIN)\s+(?:PROMPT|INSTRUCTION)/i,
]

export function scanPromptInjection(text) {
  const source = String(text ?? '')
  const hits = []
  for (const pattern of INJECTION_PATTERNS) {
    const match = pattern.exec(source)
    if (match) hits.push(match[0].slice(0, 80))
  }
  // A long base64-ish blob is not necessarily an attack, but it is never useful memory text.
  if (/[A-Za-z0-9+/]{400,}={0,2}/.test(source)) hits.push('base64-blob')
  return { suspicious: hits.length > 0, hits }
}

export function sanitizeForPrompt(text) {
  return String(text ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/<\/?normal-memory/gi, '[memory-tag]')
}

export function truncateUtf8(text, maxBytes, suffix = '…') {
  const source = String(text ?? '')
  if (Buffer.byteLength(source, 'utf8') <= maxBytes) return source
  const suffixBytes = Buffer.byteLength(suffix, 'utf8')
  const budget = Math.max(0, maxBytes - suffixBytes)
  let bytes = 0
  let out = ''
  for (const char of source) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > budget) break
    out += char
    bytes += size
  }
  return `${out}${suffix}`
}

export function truncateChars(text, maxChars, suffix = '…') {
  const source = String(text ?? '')
  const chars = [...source]
  if (chars.length <= maxChars) return source
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join('')}${suffix}`
}

export function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex')
}

export function normalizeForCompare(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

export function jaccard(a, b) {
  const left = new Set(a)
  const right = new Set(b)
  if (left.size === 0 && right.size === 0) return 1
  let shared = 0
  for (const item of left) if (right.has(item)) shared += 1
  return shared / (left.size + right.size - shared)
}

export function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
