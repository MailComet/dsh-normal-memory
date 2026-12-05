// Configuration surface. Everything has a safe default so an empty profile row works.
export const AUTO_CAPTURE_MODES = ['off', 'heuristic', 'llm']
export const AUTO_RECALL_MODES = ['off', 'trigger', 'always']

export const DEFAULTS = Object.freeze({
  home: '',
  injectBudgetBytes: 8000,
  coreProjectionBytes: 900,
  projectShare: 0.6,
  cardBudgetBytes: 1200,
  maxCards: 3,
  staleAfterDays: 90,
  enableMaintenance: true,
  autoCapture: 'heuristic',
  autoRecall: 'trigger',
  recallBudgetBytes: 600,
  maxBodyBytes: 8192,
  maxTitleChars: 80,
  handoff: true,
  enableCommands: true,
  autoCaptureMaxPerDay: 20,
  autoCaptureMaxPerTurn: 3,
  llmCaptureProvider: '',
  llmCaptureModel: '',
  llmCaptureMaxPerDay: 20,
  llmCaptureMinTurnGap: 3,
  language: 'zh',
})

function number(value, fallback, min, max) {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function integer(value, fallback, min, max) {
  return Math.round(number(value, fallback, min, max))
}

function boolean(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

function choice(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback
}

export function normalizeConfig(input = {}) {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  return {
    home: typeof raw.home === 'string' ? raw.home.trim() : DEFAULTS.home,
    injectBudgetBytes: integer(raw.injectBudgetBytes, DEFAULTS.injectBudgetBytes, 512, 64 * 1024),
    coreProjectionBytes: integer(raw.coreProjectionBytes, DEFAULTS.coreProjectionBytes, 200, 4096),
    projectShare: number(raw.projectShare, DEFAULTS.projectShare, 0.1, 0.9),
    cardBudgetBytes: integer(raw.cardBudgetBytes, DEFAULTS.cardBudgetBytes, 200, 8192),
    maxCards: integer(raw.maxCards, DEFAULTS.maxCards, 1, 20),
    staleAfterDays: integer(raw.staleAfterDays, DEFAULTS.staleAfterDays, 1, 3650),
    enableMaintenance: boolean(raw.enableMaintenance, DEFAULTS.enableMaintenance),
    autoCapture: choice(raw.autoCapture, AUTO_CAPTURE_MODES, DEFAULTS.autoCapture),
    autoRecall: choice(raw.autoRecall, AUTO_RECALL_MODES, DEFAULTS.autoRecall),
    recallBudgetBytes: integer(raw.recallBudgetBytes, DEFAULTS.recallBudgetBytes, 120, 4096),
    maxBodyBytes: integer(raw.maxBodyBytes, DEFAULTS.maxBodyBytes, 256, 64 * 1024),
    maxTitleChars: integer(raw.maxTitleChars, DEFAULTS.maxTitleChars, 20, 160),
    handoff: boolean(raw.handoff, DEFAULTS.handoff),
    enableCommands: boolean(raw.enableCommands, DEFAULTS.enableCommands),
    autoCaptureMaxPerDay: integer(raw.autoCaptureMaxPerDay, DEFAULTS.autoCaptureMaxPerDay, 0, 500),
    autoCaptureMaxPerTurn: integer(raw.autoCaptureMaxPerTurn, DEFAULTS.autoCaptureMaxPerTurn, 0, 20),
    llmCaptureProvider: typeof raw.llmCaptureProvider === 'string' ? raw.llmCaptureProvider.trim() : '',
    llmCaptureModel: typeof raw.llmCaptureModel === 'string' ? raw.llmCaptureModel.trim() : '',
    llmCaptureMaxPerDay: integer(raw.llmCaptureMaxPerDay, DEFAULTS.llmCaptureMaxPerDay, 0, 200),
    llmCaptureMinTurnGap: integer(raw.llmCaptureMinTurnGap, DEFAULTS.llmCaptureMinTurnGap, 1, 50),
    language: choice(raw.language, ['zh', 'en'], DEFAULTS.language),
  }
}

export function configForDisplay(config) {
  return {
    autoCapture: config.autoCapture,
    autoRecall: config.autoRecall,
    injectBudgetBytes: config.injectBudgetBytes,
    recallBudgetBytes: config.recallBudgetBytes,
    maxCards: config.maxCards,
    maxBodyBytes: config.maxBodyBytes,
    handoff: config.handoff,
    maintenance: config.enableMaintenance,
  }
}
