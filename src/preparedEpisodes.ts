import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DataApi, DownloadState, Episode } from './services'

const EMPTY: ReadonlyMap<string, number> = new Map()
const REFRESH_MS = 5 * 60_000
const NEW_EPISODES_MS = 2_000
const DEADLINE_MS = 20_000

export interface PreparedEpisodes {
  ready: ReadonlyMap<string, number>
  newEpisodes(): void
}

/** Refresh after approved access, so the returning app has finished renewing its session. */
export function usePreparedEpisodes(read: DataApi['preparedEpisodes'], approval?: number): PreparedEpisodes {
  const [index, setIndex] = useState(EMPTY)
  if ((!read || !approval) && index !== EMPTY) setIndex(EMPTY)
  const schedule = useRef<() => void>(undefined)
  const newEpisodes = useCallback(() => schedule.current?.(), [])

  useEffect(() => {
    if (!read || !approval) return
    let closed = false
    let busy = false
    let queued = false
    let timer: number | undefined
    let deadline: number | undefined
    const refresh = async () => {
      if (closed || document.visibilityState === 'hidden') return
      if (busy) {
        queued = true
        return
      }
      busy = true
      const timeout = new Promise<typeof EMPTY>(resolve => {
        deadline = window.setTimeout(() => resolve(EMPTY), DEADLINE_MS)
      })
      const result = await Promise.race([read(), timeout]).catch(() => EMPTY)
      if (closed) return
      window.clearTimeout(deadline)
      // A poll often returns the same markers. Preserve the snapshot so
      // the library and its expiry timer can stay untouched.
      setIndex(current => {
        if (current.size !== result.size) return result
        for (const [id, expires] of result) if (current.get(id) !== expires) return result
        return current
      })
      busy = false
      if (queued) {
        queued = false
        schedule.current?.()
      }
    }
    // Coalesce new releases arriving in a burst across subscriptions.
    schedule.current = () => {
      timer ??= window.setTimeout(() => {
        timer = undefined
        void refresh()
      }, NEW_EPISODES_MS)
    }
    void refresh()
    const poll = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      closed = true
      schedule.current = undefined
      window.clearTimeout(timer)
      window.clearTimeout(deadline)
      window.clearInterval(poll)
    }
  }, [read, approval])

  // Cloud availability can expire between polls. A verified download remains playable.
  useEffect(() => {
    if (!index.size) return
    let next = Infinity
    for (const expires of index.values()) next = Math.min(next, expires * 1000)
    const timer = window.setTimeout(() => {
      const now = Date.now() / 1000
      setIndex(current => new Map([...current].filter(([, expires]) => expires > now)))
    }, Math.min(2_147_483_647, Math.max(0, next - Date.now())))
    return () => window.clearTimeout(timer)
  }, [index])

  return useMemo(() => ({ ready: index, newEpisodes }), [index, newEpisodes])
}

/** Only subsequent live deliveries with new IDs need an extra refresh, including the first release of an empty feed. */
export function usePreparedReleases(episodes: Episode[] | null, prepared?: PreparedEpisodes) {
  const previous = useRef<Episode[] | null>(null)
  const refresh = prepared?.newEpisodes
  useEffect(() => {
    const before = previous.current
    previous.current = episodes
    if (!refresh || !before || !episodes?.length || before === episodes) return
    const known = new Set(before.map(episode => episode.id))
    if (episodes.some(episode => !known.has(episode.id))) refresh()
  }, [episodes, refresh])
}

export type AdFree = 'downloaded' | 'ready' | 'online'

export function adFreeStatus(prepared: PreparedEpisodes | undefined, id: string, download: DownloadState): AdFree | undefined {
  if (!prepared) return
  if (download.status === 'downloaded' && download.adFree) return 'downloaded'
  if ((prepared.ready.get(id) ?? 0) * 1000 <= Date.now()) return
  return download.status === 'downloaded' ? 'online' : 'ready'
}
