import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

test('client bundle registers the memory command view with locale', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  let definition = null
  const sandbox = {
    window: { __ModuleLoader__: { load: (value) => { definition = value } } },
    console,
  }
  vm.runInNewContext(source, sandbox)
  assert.equal(definition.id, 'dsh-normal-memory')
  assert.equal(typeof definition.factory, 'function')

  const React = {
    createElement: () => null,
    Fragment: Symbol('Fragment'),
    Component: class { constructor(props) { this.props = props; this.state = {} } },
    useState: value => [value, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useMemo: fn => fn(),
  }
  const plugin = definition.factory(() => React)
  assert.deepEqual([...plugin.inject], ['slots', 'locale'])

  const effects = []
  const locales = []
  const slots = []
  const ctx = {
    effect(fn) { effects.push(fn); fn(); return () => {} },
    locale: { register(ns, dictionaries) { locales.push({ ns, dictionaries }); return () => {} } },
    slots: {
      inject(name, callback) { slots.push({ name, definition: callback() }); return () => {} },
      register(options, component) { return { options, component } },
    },
  }
  plugin.apply(ctx)
  assert.equal(effects.length, 1)
  assert.equal(locales.length, 1)
  assert.equal(locales[0].ns, 'dsh-normal-memory')
  assert.ok(locales[0].dictionaries.zh)
  assert.equal(slots.length, 1)
  assert.equal(slots[0].name, 'conversation.chat.commandview')
  assert.equal(slots[0].definition.options.key, 'memory')
  assert.equal(slots[0].definition.options.locale, 'dsh-normal-memory')
  assert.equal(typeof slots[0].definition.component, 'function')
})
