import { registerPlugin } from '@capacitor/core'

/** Capacitor proxies accept an options object even for a zero-argument call.
 * Keep the immutable capability on the plugin instance, not on mutable globals. */
export function scopedPlugin<T extends object>(name: string, generation: string): T {
  const plugin = registerPlugin<T>(name)
  return new Proxy(plugin, {
    get(target, key) {
      const call = Reflect.get(target, key) as (...args: unknown[]) => unknown
      if (key === 'addListener') {
        return (event: string, listener: (value: unknown) => void) =>
          call(event, (value: { generation?: string }) => {
            if (value.generation === generation) listener(value)
          })
      }
      return (options?: object) => call({ ...options, generation })
    },
  })
}
