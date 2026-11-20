import { createHash } from 'node:crypto'

export const RESERVED_IDS = new Set([
  'memory', 'index', 'inbox', 'archive', 'history', 'state', 'audit',
  'scope', 'config', 'settings', 'global', 'projects', 'readme', 'agents',
])

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/

export function isValidId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id) && !RESERVED_IDS.has(id.toLowerCase())
}

export function slugify(title) {
  const ascii = String(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  if (ascii && isValidId(ascii)) return ascii
  return `m-${createHash('sha256').update(String(title)).digest('hex').slice(0, 10)}`
}

const SECRET_PATTERNS = [
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bey[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:password|passwd|pwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi,
  /\b\d{13,19}\b/g,
]

export function scanSecrets(text) {
  const hits = []
  let redacted = String(text)
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(pattern, (match) => {
      hits.push(match.length > 24 ? `${match.slice(0, 8)}…` : match)
      return '[REDACTED]'
    })
  }
  return { redacted, hits }
}

export function sanitizeForPrompt(text) {
  return String(text)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n/g, '\n')
}

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

export const MAX_BODY_BYTES = 4096
export const MAX_TITLE_CHARS = 60
export const MAX_SUMMARY_CHARS = 60