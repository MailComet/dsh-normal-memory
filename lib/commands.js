import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { buildSnapshot } from './snapshot.js'
import { exportMemory } from './importer.js'
import { writeDashboard } from './maintenance.js'
import { truncateChars } from './guard.js'

function cwdOf(ctx, agent) {
  const workingDirectory = ctx.get('workingDirectory')
  if (workingDirectory && agent?.session) {
    try { return workingDirectory.get(agent.session) } catch { /* fall through */ }
  }
  return process.cwd()
}

function parseArgv(rawInput) {
  const text = String(rawInput ?? '').trim().replace(/^\/?memory\b/i, '').trim()
  const tokens = text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
  return tokens.map(token => token.replace(/^["']|["']$/g, ''))
}

function flags(tokens) {
  const scopeFlags = tokens.filter(token => token.startsWith('--'))
  const rest = tokens.filter(token => !token.startsWith('--'))
  let scope = 'project'
  if (scopeFlags.includes('--global')) scope = 'global'
  else if (scopeFlags.includes('--all')) scope = 'all'
  else if (scopeFlags.includes('--project')) scope = 'project'
  return { scope, rest, flags: scopeFlags }
}

function idsOf(tokens) {
  return tokens.flatMap(token => String(token).split(',')).map(item => item.trim()).filter(Boolean)
}

function healthSummary(health) {
  return [
    `- 完全重复：${health.duplicates.length} 组`,
    `- 同标题待复核：${health.titleDuplicates.length} 组`,
    `- 断链关系：${health.brokenLinks.length} 条`,
    `- 疑似密钥：${health.secretHits.length} 条`,
    `- 缺少证据：${health.noEvidence.length} 条`,
    `- 模型来源但已确认：${health.untrusted.length} 条`,
    `- 陈旧：${health.stale.length} 条；过期：${health.expired.length} 条`,
    `- 候选箱：${health.inbox}；归档：${health.archived}`,
  ].join('\n')
}

const HELP = `# /memory

- \`/memory show [--global]\` 查看当前会话快照（字节数、条目数、digest）
- \`/memory stats\` 统计
- \`/memory health\` 健康检查
- \`/memory search <关键词> [--global|--all]\` 检索
- \`/memory list\` 查看/编辑/删除已产生的记忆
- \`/memory inbox\` 查看候选箱
- \`/memory approve <id...>\` 批准候选
- \`/memory reject <id...>\` 驳回候选
- \`/memory forget <id...>\` 归档条目
- \`/memory restore <id...>\` 从归档恢复
- \`/memory read <id>\` 读取正文
- \`/memory history <id>\` 历史版本
- \`/memory pin <id>\` / \`unpin <id>\`
- \`/memory export [路径]\` 导出 JSON（默认记忆目录 exports/）
- \`/memory rebuild\` 重建索引与仪表盘
- \`/memory capture off|heuristic|llm\` 切换自动捕获
- \`/memory recall off|trigger|always\` 切换动态召回
- \`/memory scope\` 查看当前作用域`

export function registerCommands(ctx, store, config) {
  const commands = ctx.get('commands')
  if (!commands || typeof commands.register !== 'function' || config.enableCommands === false) return null
  const dispose = commands.register({
    name: 'memory',
    description: 'Normal Memory：查看、检索、审批和维护长期记忆',
    input: { hint: 'list | show | stats | health | search <q> | inbox | export' },
    async handler(invocation) {
      const tokens = parseArgv(invocation.rawInput)
      const command = (tokens.shift() ?? 'help').toLowerCase()
      const { scope: scopeFlag, rest } = flags(tokens)
      const cwd = cwdOf(ctx, invocation.agent)
      try {
        if (command === 'help' || command === '') return { kind: 'success', text: HELP }
        if (command === 'show') {
          const scope = await store.resolveScopeArg(scopeFlag === 'all' ? 'global' : scopeFlag, cwd)
          const snapshot = await buildSnapshot(store, scope, { query: '', sessionId: invocation.agent?.session?.id ?? '' })
          if (!snapshot.text) return { kind: 'success', text: '当前没有可注入的记忆（空库或没有 verified 条目）。' }
          return {
            kind: 'success',
            text: `${snapshot.text}\n\n---\n字节 ${snapshot.stats.bytes} / 条目 ${snapshot.stats.entries} / 候选 ${snapshot.stats.inbox} / digest ${snapshot.digest.slice(0, 12)}`,
          }
        }
        if (command === 'stats') {
          const stats = await store.stats()
          return {
            kind: 'success',
            text: [
              '# Normal Memory 统计',
              '',
              `- 条目：${stats.total}（verified ${stats.byStatus.verified ?? 0} / candidate ${stats.byStatus.candidate ?? 0}）`,
              `- 核心层：${stats.core}；钉住：${stats.pinned}`,
              `- 候选箱：${stats.inbox}；归档：${stats.archived}`,
              `- 过期：${stats.expired}；陈旧：${stats.stale}`,
              `- 作用域：${stats.scopes}；正文体积：${(stats.bytes / 1024).toFixed(1)} KB`,
              `- 高频标签：${stats.topTags.map(([tag, count]) => `#${tag}(${count})`).join(' ') || '-'}`,
            ].join('\n'),
          }
        }
        if (command === 'health') {
          const health = await store.health()
          return { kind: 'success', text: `# 健康检查\n\n${healthSummary(health)}` }
        }
        if (command === 'search') {
          const query = rest.join(' ').trim()
          if (!query) return { kind: 'error', text: '用法：/memory search <关键词>' }
          const { hits, cards } = await store.search(query, { scope: scopeFlag, cwd, limit: 10, explain: true })
          return {
            kind: 'success',
            text: hits.length > 0 ? `${cards}\n\n共 ${hits.length} 条；用 /memory read <id> 读取。` : '无匹配记忆。',
          }
        }
        if (command === 'list' || command === 'manage') {
          const entries = await store.listAllEntries()
          return { kind: 'success', text: `已打开记忆列表（${entries.length} 条）。` }
        }
        if (command === 'inbox') {
          const items = await store.listInbox('inbox', cwd, rest.join(' '))
          if (items.length === 0) return { kind: 'success', text: '候选箱为空。' }
          return {
            kind: 'success',
            text: items.map(item => `- [${item.scope}] ${item.title} (${item.id}) — ${item.summary}`).join('\n'),
          }
        }
        if (['approve', 'reject', 'forget', 'archive', 'restore'].includes(command)) {
          const ids = idsOf(rest)
          if (ids.length === 0) return { kind: 'error', text: '需要至少一个 id。' }
          const action = command === 'forget' ? 'archive' : command
          const result = await store.review(ids, action, cwd, { scope: scopeFlag, reason: `command:${command}`, note: 'human command' })
          return {
            kind: result.ok ? 'success' : 'error',
            text: result.results.map(item => item.ok ? `✓ ${item.id} → ${item.status}` : `✗ ${item.id}：${item.error}`).join('\n'),
          }
        }
        if (command === 'read') {
          const id = rest[0]
          if (!id) return { kind: 'error', text: '用法：/memory read <id>' }
          const { entry } = await store.read(id, scopeFlag, cwd)
          return {
            kind: 'success',
            text: `[${entry.scope}/${entry.id}] ${entry.title}\nstatus=${entry.status} type=${entry.type} importance=${entry.importance.toFixed(2)}\n\n${entry.body}`,
          }
        }
        if (command === 'history') {
          const id = rest[0]
          if (!id) return { kind: 'error', text: '用法：/memory history <id>' }
          const history = await store.history(id, scopeFlag, cwd)
          if (history.length === 0) return { kind: 'success', text: '没有历史版本。' }
          return { kind: 'success', text: history.map(item => `- ${item.version} (${item.size} bytes) ${item.title ?? ''}`).join('\n') }
        }
        if (command === 'pin' || command === 'unpin') {
          const id = rest[0]
          if (!id) return { kind: 'error', text: `用法：/memory ${command} <id>` }
          const found = await store.findAnywhere(id, scopeFlag, cwd)
          if (!found) return { kind: 'error', text: `未找到 ${id}` }
          const result = await store.setPin(id, found.scope.name, cwd, command === 'pin')
          return { kind: 'success', text: `已${result.pin ? '钉住' : '取消钉住'} ${result.scope}/${result.id}` }
        }
        if (command === 'export') {
          const path = rest[0] ?? null
          const target = path ? (path.startsWith('~') ? join(homedir(), path.slice(1)) : resolve(cwd, path)) : null
          if (target) {
            const allowed = [resolve(cwd), resolve(store.home), resolve(join(store.home, 'exports'))]
            if (!allowed.some(root => target === root || target.startsWith(`${root}${sep}`))) {
              return { kind: 'error', text: `导出路径必须位于工作目录或记忆目录内：${target}` }
            }
          }
          const result = await exportMemory(store, { format: 'json', scope: scopeFlag === 'all' ? 'all' : scopeFlag, outPath: target })
          return { kind: 'success', text: `已导出 ${result.count} 条到 ${result.path}` }
        }
        if (command === 'rebuild') {
          await store.reload({ persist: true })
          await writeDashboard(store)
          return { kind: 'success', text: '索引、MEMORY.md 与 DASHBOARD.md 已重建。' }
        }
        if (command === 'capture') {
          const mode = (rest[0] ?? '').toLowerCase()
          if (!['off', 'heuristic', 'llm'].includes(mode)) return { kind: 'error', text: '用法：/memory capture off|heuristic|llm' }
          await store.setSetting('autoCapture', mode)
          return { kind: 'success', text: `自动捕获已切换为 ${mode}（本机运行时设置）。` }
        }
        if (command === 'recall') {
          const mode = (rest[0] ?? '').toLowerCase()
          if (!['off', 'trigger', 'always'].includes(mode)) return { kind: 'error', text: '用法：/memory recall off|trigger|always' }
          await store.setSetting('autoRecall', mode)
          return { kind: 'success', text: `动态召回已切换为 ${mode}（本机运行时设置）。` }
        }
        if (command === 'scope') {
          const scope = await store.resolveScopeArg('project', cwd)
          return {
            kind: 'success',
            text: `当前作用域：${scope.name}\n根目录：${scope.root}\nremote：${scope.remote ?? '-'}`,
          }
        }
        return { kind: 'error', text: `未知子命令：${command}\n\n${HELP}` }
      } catch (error) {
        return { kind: 'error', text: `执行失败：${truncateChars(String(error?.message ?? error), 400)}` }
      }
    },
  })
  return dispose
}
