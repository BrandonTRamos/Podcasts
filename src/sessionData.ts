import type { DataApi, Observer } from './services'

/** The transport checks credentials on each request. Also fence its answers,
 * including those queued before an unsubscribe, and stop live reads on exit. */
export function sessionData(data: DataApi, current: () => boolean, signal: AbortSignal, original: boolean): DataApi {
  const guard = () => {
    if (!current()) throw new Error('Inactive library')
  }
  const entries = Object.keys(data).map(name => {
    const method = (...args: unknown[]) => Reflect.apply(Reflect.get(data, name), data, args)
    if (!name.startsWith('observe')) return [name, async (...args: unknown[]) => {
      guard()
      if (!original && (name === 'listBookStates' || name === 'saveBookState')) throw new Error('Books unavailable')
      const result: unknown = await method(...args)
      guard()
      return result
    }]
    return [name, (...args: unknown[]) => {
      const observer = args.pop() as Observer<unknown>
      if (!current()) {
        queueMicrotask(() => observer.error())
        return () => {}
      }
      const stop = method(...args, {
        next(value: unknown) { if (current()) observer.next(value) },
        error() { if (current()) observer.error() },
      }) as () => void
      signal.addEventListener('abort', stop, { once: true })
      return () => {
        signal.removeEventListener('abort', stop)
        if (!signal.aborted) stop()
      }
    }]
  })
  return Object.fromEntries(entries) as DataApi
}
