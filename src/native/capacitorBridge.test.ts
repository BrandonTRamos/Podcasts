import { describe, expect, it, vi } from 'vitest'
import registration from '../../ios/App/App/TinCanViewController.swift?raw'
import { capacitorBridge } from './capacitorBridge'

// JavaScript and Swift name each other's methods and events in strings, which
// neither compiler checks: a name only one side knows fails on a phone alone.
// This compares the names. It doesn't check what is sent with them.

const sources = import.meta.glob<string>('../../ios/App/App/*Plugin.swift', { query: '?raw', import: 'default', eager: true })

const all = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].map(([, name]) => name).sort()

/** What each Swift plugin says of itself, by the name JavaScript asks for it by. */
const swift = Object.fromEntries(
  Object.values(sources).map((source) => [
    all(source, /\bjsName = "(\w+)"/g).join(),
    {
      class: all(source, /^@objc\((\w+)\)$/gm).join(),
      methods: all(source, /CAPPluginMethod\(name: "(\w+)"/g),
      handlers: all(source, /@objc func (\w+)\(_ call: CAPPluginCall\)/g),
      events: [...new Set(all(source, /notifyListeners\("(\w+)"/g))],
    },
  ]),
)

/** What JavaScript asked of each plugin, by the name it asked for it by. */
const asked = vi.hoisted(() => ({}) as Record<string, { methods: Set<string>; events: Set<string> }>)
vi.mock('@capacitor/core', () => ({
  registerPlugin: (name: string) => {
    const plugin = (asked[name] ??= { methods: new Set(), events: new Set() })
    return new Proxy(
      {},
      {
        get: (_, method) => {
          if (typeof method !== 'string') return undefined
          if (method !== 'addListener') {
            return async () => {
              plugin.methods.add(method)
              return {}
            }
          }
          return async (event: string) => {
            plugin.events.add(event)
            return { remove: async () => {} }
          }
        },
      },
    )
  },
}))

describe('the native bridge', () => {
  it('asks each Swift plugin for the methods and events it has, and for all of them', async () => {
    for (const part of Object.values(capacitorBridge())) {
      for (const call of Object.values(part) as ((options: object) => unknown)[]) await call({})
    }
    const javascript = Object.fromEntries(
      Object.entries(asked).map(([name, plugin]) => [name, { methods: [...plugin.methods].sort(), events: [...plugin.events].sort() }]),
    )

    expect(Object.keys(javascript)).toContain('Audio')
    expect(javascript).toEqual(Object.fromEntries(Object.entries(swift).map(([name, { methods, events }]) => [name, { methods, events }])))
  })

  it('has a Swift method behind every name a plugin lists, and lists every one', () => {
    for (const plugin of Object.values(swift)) expect(plugin.handlers, plugin.class).toEqual(plugin.methods)
  })

  it('is given every plugin when the app opens', () => {
    expect(all(registration, /registerPluginInstance\((\w+)\(\)\)/g)).toEqual(Object.values(swift).map((plugin) => plugin.class).sort())
  })
})
