import { setTimeout as delay } from 'node:timers/promises'
import { Throttled, Transient } from './appServer.ts'
import { analyzeClip, preflight, startThread, type Server } from './astra.ts'
import { parseDetections, reconcile, type Window } from './candidates.ts'

export interface ClipOptions {
  concurrency?: number
  signal?: AbortSignal
  acquire?: () => (() => void) | undefined
  throttle?: () => void
  retry?: () => void
  reserve?: (duration: number) => void
}

export function clipLimit(value = 6) {
  if (!Number.isSafeInteger(value) || value < 1 || value > 16) throw new Error('Invalid clip concurrency')
  return value
}

// Standalone analyses share a process limit. Scheduled jobs use journal-backed
// slots instead, so overlapping polls on the same installation share it too.
let active = 0
function localSlot(limit: number) {
  if (active >= limit) return
  active++
  return () => { active-- }
}

export async function runClips(
  prepare: (signal: AbortSignal) => Promise<Window[]>,
  encode: (window: Window, index: number, signal: AbortSignal) => Promise<string>,
  connect: (signal: AbortSignal) => Server | Promise<Server>,
  beforeClip: ((duration: number) => Promise<void>) | undefined,
  options: ClipOptions,
) {
  const limit = clipLimit(options.concurrency)
  const acquire = options.acquire ?? (() => localSlot(limit))
  const abort = new AbortController()
  const signal = options.signal ? AbortSignal.any([abort.signal, options.signal]) : abort.signal
  const results: ReturnType<typeof parseDetections>[] = []
  let windows: Window[] = []
  let next = 0

  async function worker(first: boolean) {
    let release: (() => void) | undefined
    let server: Server | undefined
    let closing: Promise<void> | undefined
    function disconnect() {
      if (server) closing = Promise.resolve(server.close())
      server = undefined
    }
    async function retry<T>(action: () => Promise<T>): Promise<T> {
      for (let attempt = 0; ; attempt++) {
        signal.throwIfAborted()
        try {
          return await action()
        } catch (error) {
          if (!(error instanceof Transient) || attempt >= 2 || signal.aborted) throw error
          disconnect()
          await closing
          options.retry?.()
          await delay(1000 * 2 ** attempt * (0.5 + Math.random()), undefined, { signal })
        }
      }
    }
    async function session() {
      if (server) return { server, thread: await startThread(server) }
      server = await connect(signal)
      signal.throwIfAborted()
      return { server, thread: await preflight(server) }
    }
    signal.addEventListener('abort', disconnect, { once: true })
    try {
      // The leading worker preflights before fetching any audio. Other lanes
      // take spare slots only. Never wait for a whole batch of permits.
      do {
        signal.throwIfAborted()
        if (!first && next >= windows.length) return
        release = acquire()
        if (!release) await delay(250, undefined, { signal })
      } while (!release)
      let initial: Awaited<ReturnType<typeof session>> | undefined
      if (first) {
        initial = await retry(session)
        signal.throwIfAborted()
        windows = await prepare(signal)
      }
      while (next < windows.length) {
        signal.throwIfAborted()
        const index = next++
        if (index === 0) {
          for (let i = 1; i < Math.min(limit, windows.length); i++) peers.push(guarded(false))
        }
        const window = windows[index]
        const path = await encode(window, index, signal)
        const response = await retry(async () => {
          const current = initial ?? await session()
          initial = undefined
          signal.throwIfAborted()
          await beforeClip?.(window.duration)
          signal.throwIfAborted()
          // A sibling may have failed during the approval reads. No await
          // between the budget reservation and sending the turn.
          options.reserve?.(window.duration)
          return analyzeClip(current.server, current.thread, path, window.duration, window.endsRecording)
        })
        results[index] = parseDetections(response, window.duration)
      }
    } catch (error) {
      abort.abort(error)
      if (error instanceof Throttled) options.throttle?.()
    } finally {
      signal.removeEventListener('abort', disconnect)
      disconnect()
      try {
        await closing
      } finally {
        release?.()
      }
    }
  }

  const peers: Promise<void>[] = []
  function guarded(first: boolean) {
    return worker(first).catch(error => abort.abort(error))
  }
  await guarded(true)
  await Promise.all(peers)
  signal.throwIfAborted()
  return reconcile(windows, results)
}
