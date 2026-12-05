/** Visual candidate inbox: `/memory inbox` renders a checkable review panel. */
window.__ModuleLoader__.load({
  id: 'dsh-normal-memory',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo } = React
    const NS = 'dsh-normal-memory'

    const zh = {
      command: '记忆',
      running: '处理中…',
      title: '记忆',
      memories: '记忆',
      candidates: '候选记忆',
      refresh: '刷新',
      collapse: '收起',
      expand: '展开',
      selectAll: '全选',
      selected: '已选',
      items: '条',
      approve: '批准',
      archive: '删除（归档）',
      cancel: '取消',
      confirmArchive: '确认删除（归档）',
      archiveHint: '删除只会移到 archive/，不会永久删除；之后可以用 /memory restore 恢复。',
      empty: '还没有记忆。',
      emptyInbox: '候选箱是空的。',
      searchPlaceholder: '搜索标题、摘要、标签…',
      noResults: '没有匹配的记忆。',
      loading: '正在读取候选…',
      retry: '重试',
      read: '查看',
      edit: '编辑',
      save: '保存',
      close: '收起',
      titleLabel: '标题',
      bodyLabel: '正文',
      saveFailed: '保存失败',
      reviewFailed: '操作失败',
      approved: '已批准',
      archived: '已归档',
      saved: '已保存',
      untrusted: '不可信',
      noSelection: '先勾选记忆',
    }
    const en = {
      command: 'Memory',
      running: 'Working…',
      title: 'Memories',
      memories: 'Memories',
      candidates: 'Candidates',
      refresh: 'Refresh',
      collapse: 'Collapse',
      expand: 'Expand',
      selectAll: 'Select all',
      selected: 'Selected',
      items: 'items',
      approve: 'Approve',
      archive: 'Delete (archive)',
      cancel: 'Cancel',
      confirmArchive: 'Confirm delete (archive)',
      archiveHint: 'Deleting only moves the entry to archive/; nothing is permanently deleted. Restore with /memory restore.',
      empty: 'No memories yet.',
      emptyInbox: 'The candidate inbox is empty.',
      searchPlaceholder: 'Search title, summary, tags…',
      noResults: 'No matching memories.',
      loading: 'Loading candidates…',
      retry: 'Retry',
      read: 'View',
      edit: 'Edit',
      save: 'Save',
      close: 'Collapse',
      titleLabel: 'Title',
      bodyLabel: 'Body',
      saveFailed: 'Save failed',
      reviewFailed: 'Operation failed',
      approved: 'Approved',
      archived: 'Archived',
      saved: 'Saved',
      untrusted: 'untrusted',
      noSelection: 'Select memories first',
    }

    const S = {
      card: {
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)',
        padding: '12px 14px',
        margin: '8px 0',
        fontSize: '13px',
        lineHeight: 1.5,
      },
      header: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      title: { fontWeight: 600, fontSize: '14px' },
      badge: {
        display: 'inline-block',
        color: 'var(--dsw-alias-label-secondary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: '999px',
        padding: '0 7px',
        fontSize: '11px',
        lineHeight: '18px',
      },
      toolbar: {
        display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
        marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      actions: { display: 'flex', gap: '6px', marginLeft: 'auto', flexWrap: 'wrap' },
      button: {
        font: 'inherit', cursor: 'pointer', borderRadius: '7px', padding: '3px 9px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
      },
      primary: {
        font: 'inherit', cursor: 'pointer', borderRadius: '7px', padding: '3px 9px',
        border: '1px solid var(--dsw-alias-brand-primary)',
        background: 'var(--dsw-alias-brand-primary)', color: '#fff',
      },
      danger: {
        font: 'inherit', cursor: 'pointer', borderRadius: '7px', padding: '3px 9px',
        border: '1px solid var(--dsw-alias-state-error-primary)',
        background: 'transparent', color: 'var(--dsw-alias-state-error-primary)',
      },
      list: { listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'flex', flexDirection: 'column', gap: '8px' },
      row: {
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)',
        borderRadius: '9px', padding: '8px 10px',
        display: 'flex', alignItems: 'flex-start', gap: '8px',
      },
      checkbox: { marginTop: '3px', accentColor: 'var(--dsw-alias-brand-primary)' },
      rowMain: { flex: 1, minWidth: 0 },
      rowTitle: { fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' },
      rowMeta: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px', display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '2px' },
      rowSummary: { color: 'var(--dsw-alias-label-secondary)', marginTop: '4px', fontSize: '12px' },
      detail: { marginTop: '8px', borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: '8px' },
      body: {
        whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '6px 0 0',
        padding: '8px', borderRadius: '7px', background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)', fontSize: '12px', maxHeight: '280px', overflow: 'auto',
      },
      input: {
        width: '100%', boxSizing: 'border-box', font: 'inherit', padding: '5px 7px',
        borderRadius: '7px', border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
      },
      textarea: {
        width: '100%', boxSizing: 'border-box', font: 'inherit', padding: '6px 7px',
        borderRadius: '7px', border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-base)', color: 'var(--dsw-alias-label-primary)',
        minHeight: '110px', resize: 'vertical',
      },
      confirm: {
        marginTop: '10px', padding: '9px 10px', borderRadius: '8px',
        border: '1px solid var(--dsw-alias-state-warn-primary)',
        background: 'var(--dsw-alias-bg-layer-2)',
        display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap',
      },
      notice: { marginTop: '8px', color: 'var(--dsw-alias-state-success-primary)', fontSize: '12px' },
      error: { marginTop: '8px', color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', whiteSpace: 'pre-wrap' },
      muted: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px' },
    }

    async function api(path, options = {}) {
      const response = await fetch(path, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...options,
        headers: { ...(options.body ? { 'content-type': 'application/json' } : {}), ...(options.headers ?? {}) },
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`)
      return data
    }

    function keyOf(item) {
      return `${item.scope}:${item.id}`
    }

    function Button({ children, onClick, kind = 'normal', disabled = false, title }) {
      const style = kind === 'primary' ? S.primary : kind === 'danger' ? S.danger : S.button
      return h('button', {
        type: 'button', style, onClick, disabled, title,
        'aria-disabled': disabled || undefined,
        onMouseDown: event => { event.preventDefault() },
      }, children)
    }

    // Remix Icon (`add-line` / `subtract-line`, Apache-2.0), inlined to keep the
    // client bundle dependency-free and the glyph centered inside its button.
    const ICON_PATHS = {
      'add-line': 'M11 11V5H13V11H19V13H13V19H11V13H5V11H11Z',
      'subtract-line': 'M5 11V13H19V11H5Z',
    }

    function Icon({ name, size = 16 }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'currentColor',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      }, h('path', { d: ICON_PATHS[name] }))
    }

    function Badge({ children }) {
      return h('span', { style: S.badge }, children)
    }

    function CommandFallback({ node, t }) {
      const text = node.outcome?.text ?? (node.outcome === null ? t('running') : '')
      return h('div', { style: S.card },
        h('div', { style: S.header },
          h('strong', { style: S.title }, t('command')),
          h(Badge, null, node.name ?? 'memory'),
        ),
        text ? h('pre', { style: S.body }, text) : null,
      )
    }

    function MemoryPanel({ t, mode }) {
      const [items, setItems] = useState([])
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [selected, setSelected] = useState([])
      const [expanded, setExpanded] = useState('')
      const [editing, setEditing] = useState('')
      const [draft, setDraft] = useState({ title: '', body: '' })
      const [confirmArchive, setConfirmArchive] = useState(false)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState('')
      const [collapsed, setCollapsed] = useState(false)
      const [query, setQuery] = useState('')

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          const data = await api(mode === 'memories' ? '/normal-memory/api/memories' : '/normal-memory/api/inbox')
          setItems(data.items ?? [])
        } catch (cause) {
          setError(String(cause?.message ?? cause))
        } finally {
          setLoading(false)
        }
      }, [mode])

      useEffect(() => { void load() }, [load])

      const selectedItems = useMemo(
        () => items.filter(item => selected.includes(keyOf(item))),
        [items, selected],
      )
      const deleteAction = mode === 'memories' ? 'archive' : 'reject'
      const filteredItems = useMemo(() => {
        const needle = query.trim().toLowerCase()
        if (!needle) return items
        return items.filter(item => {
          const haystack = [item.title, item.summary, item.body, item.type, item.scope, ...(item.tags ?? [])]
            .filter(Boolean).join('\n').toLowerCase()
          return haystack.includes(needle)
        })
      }, [items, query])
      const allSelected = filteredItems.length > 0 && filteredItems.every(item => selected.includes(keyOf(item)))

      const toggle = (item) => {
        const key = keyOf(item)
        setSelected(current => current.includes(key) ? current.filter(value => value !== key) : [...current, key])
      }

      const toggleAll = () => {
        setSelected(allSelected ? [] : [...new Set([...selected, ...filteredItems.map(keyOf)])])
      }

      const applyReview = async (action) => {
        if (selectedItems.length === 0) {
          setError(t('noSelection'))
          return
        }
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const data = await api('/normal-memory/api/review', {
            method: 'POST',
            body: JSON.stringify({
              action,
              confirm: action === 'approve' ? undefined : true,
              items: selectedItems.map(item => ({ id: item.id, scope: item.scope })),
            }),
          })
          const succeeded = new Set((data.results ?? []).filter(entry => entry.ok).map(entry => `${entry.scope}:${entry.id}`))
          setItems(current => current.filter(item => !succeeded.has(keyOf(item))))
          setSelected([])
          setConfirmArchive(false)
          setNotice(action === 'approve' ? `${t('approved')} ${succeeded.size} ${t('items')}` : `${t('archived')} ${succeeded.size} ${t('items')}`)
        } catch (cause) {
          setError(`${t('reviewFailed')}: ${String(cause?.message ?? cause)}`)
        } finally {
          setBusy(false)
        }
      }

      const openEdit = (item) => {
        setEditing(keyOf(item))
        setExpanded(keyOf(item))
        setDraft({ title: item.title, body: item.body ?? '' })
        setNotice('')
      }

      const saveEdit = async (item) => {
        setBusy(true)
        setError('')
        try {
          const data = await api('/normal-memory/api/edit', {
            method: 'POST',
            body: JSON.stringify({
              id: item.id,
              scope: item.scope,
              title: draft.title,
              body: draft.body,
              tags: item.tags,
              type: item.type,
            }),
          })
          const updated = data.item
          setItems(current => current.map(value => keyOf(value) === keyOf(item) ? { ...value, ...updated } : value))
          setEditing('')
          setNotice(t('saved'))
        } catch (cause) {
          setError(`${t('saveFailed')}: ${String(cause?.message ?? cause)}`)
        } finally {
          setBusy(false)
        }
      }

      const header = h('div', { style: S.header },
        h('strong', { style: S.title }, mode === 'memories' ? t('memories') : t('candidates')),
        h(Badge, null, items.length),
        h(Button, { onClick: () => { void load() }, disabled: loading || busy }, t('refresh')),
        h('button', {
          type: 'button',
          style: {
            ...S.button,
            width: '26px', height: '26px', minWidth: '26px', padding: 0,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            lineHeight: 1, marginLeft: 'auto',
          },
          onClick: () => setCollapsed(value => !value),
          title: collapsed ? t('expand') : t('collapse'),
          'aria-label': collapsed ? t('expand') : t('collapse'),
          'aria-expanded': !collapsed,
        }, h(Icon, { name: collapsed ? 'add-line' : 'subtract-line' })),
      )

      if (collapsed) return h('div', { style: S.card }, header)
      if (loading) return h('div', { style: S.card }, header, h('div', { style: S.muted }, t('loading')))
      if (error && items.length === 0) {
        return h('div', { style: S.card }, header, h('div', { style: S.error }, error),
          h(Button, { onClick: () => { void load() } }, t('retry')))
      }

      return h('div', { style: S.card },
        header,
        h('input', {
          style: { ...S.input, marginTop: '10px' },
          value: query,
          placeholder: t('searchPlaceholder'),
          onChange: event => setQuery(event.target.value),
          'aria-label': t('searchPlaceholder'),
        }),
        h('div', { style: S.toolbar },
          h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: allSelected, onChange: toggleAll }),
            t('selectAll'),
          ),
          h('span', { style: S.muted }, `${t('selected')} ${selectedItems.length} ${t('items')}`),
          h('div', { style: S.actions },
            mode === 'inbox'
              ? h(Button, { kind: 'primary', onClick: () => { void applyReview('approve') }, disabled: busy || selectedItems.length === 0 }, t('approve'))
              : null,
            h(Button, { kind: 'danger', onClick: () => setConfirmArchive(true), disabled: busy || selectedItems.length === 0 }, t('archive')),
          ),
        ),
        items.length === 0
          ? h('div', { style: { ...S.muted, marginTop: '10px' } }, mode === 'memories' ? t('empty') : t('emptyInbox'))
          : filteredItems.length === 0
            ? h('div', { style: { ...S.muted, marginTop: '10px' } }, t('noResults'))
            : h('ul', { style: S.list }, filteredItems.map(item => {
              const key = keyOf(item)
              const checked = selected.includes(key)
              const open = expanded === key
              const isEditing = editing === key
              return h('li', { key, style: S.row },
                h('input', {
                  type: 'checkbox', checked, style: S.checkbox,
                  'aria-label': item.title,
                  onChange: () => toggle(item),
                }),
                h('div', { style: S.rowMain },
                  h('div', { style: S.rowTitle }, item.title),
                  h('div', { style: S.rowMeta },
                    h(Badge, null, item.scope),
                    h(Badge, null, item.type || 'reference'),
                    item.status && item.status !== 'verified' ? h(Badge, null, item.status) : null,
                    item.pin ? h(Badge, null, 'pin') : null,
                    item.core ? h(Badge, null, 'core') : null,
                    item.source?.kind ? h(Badge, null, item.source.kind) : null,
                    item.tags?.includes('untrusted') ? h(Badge, null, t('untrusted')) : null,
                  ),
                  h('div', { style: S.rowSummary }, item.summary),
                  open ? h('div', { style: S.detail },
                    isEditing
                      ? h('div', null,
                        h('div', { style: S.muted }, t('titleLabel')),
                        h('input', {
                          style: S.input, value: draft.title,
                          onChange: event => setDraft(value => ({ ...value, title: event.target.value })),
                        }),
                        h('div', { style: { ...S.muted, marginTop: '6px' } }, t('bodyLabel')),
                        h('textarea', {
                          style: S.textarea, value: draft.body,
                          onChange: event => setDraft(value => ({ ...value, body: event.target.value })),
                        }),
                        h('div', { style: { ...S.actions, marginTop: '6px' } },
                          h(Button, { onClick: () => { setEditing(''); }, disabled: busy }, t('cancel')),
                          h(Button, { kind: 'primary', onClick: () => { void saveEdit(item) }, disabled: busy }, t('save')),
                        ),
                      )
                      : h(React.Fragment, null,
                        h('pre', { style: S.body }, item.body ?? ''),
                        h('div', { style: { ...S.actions, marginTop: '6px' } },
                          h(Button, { onClick: () => openEdit(item), disabled: busy }, t('edit')),
                        ),
                      ),
                  ) : null,
                ),
                h('div', { style: { display: 'flex', gap: '6px' } },
                  h(Button, { onClick: () => { setExpanded(open ? '' : key); setEditing('') } }, open ? t('close') : t('read')),
                ),
              )
            })),
        confirmArchive ? h('div', { style: S.confirm },
          h('span', null, `${t('archiveHint')}`),
          h('div', { style: { ...S.actions, marginLeft: 'auto' } },
            h(Button, { onClick: () => setConfirmArchive(false), disabled: busy }, t('cancel')),
            h(Button, { kind: 'danger', onClick: () => { void applyReview(deleteAction) }, disabled: busy }, t('confirmArchive')),
          ),
        ) : null,
        notice ? h('div', { style: S.notice }, notice) : null,
        error ? h('div', { style: S.error }, error) : null,
      )
    }

    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }

      static getDerivedStateFromError(error) {
        return { error }
      }

      render() {
        if (this.state.error) {
          return h('div', { style: S.card },
            h('div', { style: S.error }, String(this.state.error?.message ?? this.state.error)),
          )
        }
        return this.props.children
      }
    }

    function MemoryCommandRow({ node, t }) {
      const sub = String(node.args ?? '').trim().split(/\s+/)[0]?.toLowerCase() ?? ''
      if (sub === 'list' || sub === 'manage') return h(PanelBoundary, null, h(MemoryPanel, { t, mode: 'memories' }))
      if (sub === 'inbox') return h(PanelBoundary, null, h(MemoryPanel, { t, mode: 'inbox' }))
      return h(PanelBoundary, null, h(CommandFallback, { node, t }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'normal-memory: locale')
        ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
          name: 'conversation.chat.commandview',
          key: 'memory',
          locale: NS,
        }, MemoryCommandRow))
      },
    }
  },
})
