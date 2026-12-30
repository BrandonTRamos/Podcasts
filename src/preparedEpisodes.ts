import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdRemovalJobs, DataApi, DownloadState, Episode } from './services'

const EMPTY: ReadonlyMap<string, number> = new Map()
const REFRESH_MS = 5 * 60_000
const NEW_EPISODES_MS = 2_000
const DEADLINE_MS = 20_000

type Progress = 'existing' | 'checking' | 'requesting' | 'queued' | 'processing' | 'unavailable' | 'failed'
interface QueueState {
  active: boolean
  jobs: ReadonlyMap<string, Progress>
}
const IDLE: QueueState = { active: false, jobs: new Map() }

export interface PreparedEpisodes {
  jobs?: QueueState['jobs']
  request?: (id: string) => void
  ready: ReadonlyMap<string, number>
  newEpisodes(): void
}

/** Refresh after approved access, so the returning app has finished renewing its session. */
export function usePreparedEpisodes(
  read: DataApi['preparedEpisodes'], approval?: number,
  { adRemovalJobs, requestAdRemoval }: Pick<DataApi, 'adRemovalJobs' | 'requestAdRemoval'> = {},
): PreparedEpisodes {
  const [queue, setQueue] = useState(IDLE)
  if ((!read || !approval) && queue !== IDLE) setQueue(IDLE)
  const submit = useRef<(id: string) => void>(undefined)
  const request = useCallback((id: string) => submit.current?.(id), [])
  const [index, setIndex] = useState(EMPTY)
  if ((!read || !approval) && index !== EMPTY) setIndex(EMPTY)
  const refreshNow = useRef<() => void>(undefined)
  const schedule = useRef<() => void>(undefined)
  const newEpisodes = useCallback(() => schedule.current?.(), [])

  // Renewing approval refreshes the index but must not orphan a request
  // that is still awaiting admission for the same signed-in library.
  const revision = useRef(0)
  const enabled = !!read && !!approval
  useEffect(() => {
    if (!enabled || !requestAdRemoval) return
    let closed = false
    const sending = new Set<string>()
    function mark(id: string, status: Progress) {
      revision.current++
      setQueue(current => ({ ...current, jobs: new Map(current.jobs).set(id, status) }))
    }
    submit.current = id => {
      if (closed || sending.has(id)) return
      sending.add(id)
      mark(id, 'requesting')
      let deadline: number
      const timeout = new Promise<never>((_, reject) => {
        deadline = window.setTimeout(() => reject(new Error('Request timed out')), 30_000)
      })
      void Promise.race([requestAdRemoval(id), timeout]).then(result => {
        if (!closed) mark(id, result === 'existing' ? 'checking' : result)
      }).catch(() => {
        if (!closed) mark(id, 'failed')
      }).finally(() => {
        window.clearTimeout(deadline)
        sending.delete(id)
        if (!closed) newEpisodes()
      })
    }
    return () => {
      closed = true
      submit.current = undefined
    }
  }, [enabled, requestAdRemoval, newEpisodes])

  useEffect(() => {
    if (!read || !approval) return
    let closed = false
    let busy = false
    let queued = false
    let timer: number | undefined
    let deadline: number | undefined
    let statusDeadline: number | undefined
    const refresh = async () => {
      if (closed || document.visibilityState === 'hidden') return
      if (busy) {
        queued = true
        return
      }
      busy = true
      const before = revision.current
      // A completed job is removed after publication. Read the ready index
      // second so disappearance alone never counts as a successful edit.
      let work: AdRemovalJobs | undefined
      if (adRemovalJobs) {
        const timeout = new Promise<undefined>(resolve => {
          statusDeadline = window.setTimeout(resolve, 5_000)
        })
        work = await Promise.race([adRemovalJobs(), timeout]).catch(() => undefined)
        if (closed) return
        window.clearTimeout(statusDeadline)
      }
      // Keep the full independent deadline for the existing ready index.
      const timeout = new Promise<undefined>(resolve => {
        deadline = window.setTimeout(resolve, DEADLINE_MS)
      })
      const ready = await Promise.race([read(), timeout]).catch(() => undefined)
      if (closed) return
      window.clearTimeout(deadline)
      if (adRemovalJobs && before === revision.current) {
        setQueue(current => reconcile(current, work, ready))
      }
      const result = ready ?? EMPTY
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
    refreshNow.current = () => void refresh()
    void refresh()
    const poll = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      closed = true
      refreshNow.current = undefined
      schedule.current = undefined
      window.clearTimeout(timer)
      window.clearTimeout(statusDeadline)
      window.clearTimeout(deadline)
      window.clearInterval(poll)
    }
  }, [read, approval, adRemovalJobs])

  const pending = [...queue.jobs.values()].some(status => status === 'queued' || status === 'processing' || status === 'checking')
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => refreshNow.current?.(), 15_000)
    return () => window.clearInterval(timer)
  }, [pending])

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

  const allowed = queue.active && requestAdRemoval ? request : undefined
  return useMemo(() => ({ ready: index, newEpisodes, jobs: queue.jobs, request: allowed }),
    [index, newEpisodes, queue.jobs, allowed])
}

function reconcile(current: QueueState, work?: AdRemovalJobs, ready?: typeof EMPTY): QueueState {
  if (!work) return { active: false, jobs: current.jobs }
  const jobs = new Map<string, Progress>(work.jobs)
  for (const [id, status] of current.jobs) {
    if (jobs.has(id) || ready?.has(id)) continue
    if (ready && status === 'checking') {
      jobs.set(id, 'existing')
      continue
    }
    const ended = ready && (status === 'queued' || status === 'processing')
    jobs.set(id, ended ? 'failed' : status)
  }
  if (current.active === work.active && current.jobs.size === jobs.size &&
    [...jobs].every(([id, status]) => current.jobs.get(id) === status)) return current
  return { active: work.active, jobs }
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

export type AdFree = Progress | 'downloaded' | 'ready' | 'online'

export function adFreeStatus(prepared: PreparedEpisodes | undefined, id: string, download: DownloadState): AdFree | undefined {
  if (!prepared) return
  if (download.status === 'downloaded' && download.adFree) return 'downloaded'
  if ((prepared.ready.get(id) ?? 0) * 1000 <= Date.now()) return prepared.jobs?.get(id)
  return download.status === 'downloaded' ? 'online' : 'ready'
}
