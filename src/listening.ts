import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { readJson, writeJson } from './localCopy'
import type { DataApi, DeviceStorage, Episode, EpisodeState, EpisodeStateChange, InProgressEpisode, SavedEpisodeState } from './services'

export type ListeningStatus = 'loading' | 'loaded' | 'failed'

/**
 * Where an episode should open: the saved position if it is part-played,
 * otherwise the beginning (a played episode starts over). Null if it has no
 * position to resume from.
 */
export function resumePosition(state: EpisodeState | undefined): number | null {
  return state && !state.played ? state.positionSeconds : null
}

/**
 * This device's copy of the listener's place in each episode, what they have
 * played, and the queue. Changes made here show at once and are saved in the
 * background; saves from other devices arrive through the data API. Each save
 * changes only the fields it names. Of two changes to an episode, the one made
 * later wins, wherever it was made and whenever it reached the backend.
 *
 * A change not yet saved, as one made offline, is kept on this device, through
 * relaunches, and sent again by `sendUnsynced` until the backend has it.
 *
 * The queue is the episodes whose state has a queue order, lowest first.
 * Editing it never waits on the network, so the player can be told of each
 * change as it is made, even while the app is in the background.
 */
export interface ListeningStore {
  /** The episode's state as this device knows it, or undefined if it has never been played. */
  get(episodeId: string): EpisodeState | undefined
  /**
   * Changes these fields of the episode's state here at once, and saves them.
   * The change is taken as made now, after every other, unless `changedAt`
   * (ISO 8601) says it was made earlier and is only now being reported: it
   * then goes among those not yet saved by that time.
   */
  update(episodeId: string, podcastId: string, change: EpisodeStateChange, changedAt?: string): void
  /**
   * Resolves once nothing changed here in the episode's state is still to
   * reach the backend: it has answered each change, won or lost, or the
   * podcast has been forgotten. Only then is a change certain to outlast the
   * app, as keeping it on this device can fail, or be done late.
   */
  whenSaved(episodeId: string): Promise<void>
  /** Keeps one podcast's episode states current. Returns a function that stops watching. */
  watch(podcastId: string): () => void
  /** Whether a watched podcast's states have arrived. */
  status(podcastId: string): ListeningStatus
  /**
   * Fetches every watched podcast's states, and the queue, afresh, catching
   * saves whose live update was missed, and sends changes not yet saved.
   */
  refresh(): void
  /** Sends every change made here that the backend does not have yet: the network may be back. */
  sendUnsynced(): void
  /** In Progress shares the same subscription lifetime as the queue and podcast states. */
  observeInProgress: DataApi['observeInProgress']
  /** Keeps the queue current, whatever podcasts it holds. Returns a function that stops watching. */
  watchQueue(): () => void
  /** Whether the watched queue has arrived. */
  queueStatus(): ListeningStatus
  /** Resolves once the watched queue has arrived, from this device's copy or the backend. Until then, some may be missing. */
  whenQueueKnown(): Promise<void>
  /** The queued episodes, in the order they will play. */
  queue(): Episode[]
  /** Queues the episode last, or first to play next. One already queued moves there. */
  enqueue(episode: Episode, where: QueuePlace): void
  /** Moves a queued episode to this place in the queue, counting from 0. */
  moveInQueue(episodeId: string, index: number): void
  /** Takes the episode off the queue, if it is on it. */
  dequeue(episodeId: string): void
  /**
   * Drops everything held for the podcast's episodes, queue places included,
   * once it has been unsubscribed from. Later changes to them, and saves of
   * them arriving from elsewhere, are ignored.
   */
  forgetPodcast(podcastId: string): void
  /** Calls the listener whenever anything in the store changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void
  /** Changes whenever anything in the store does. */
  getVersion(): number
}

/** A change made on this device that the backend does not have yet. */
interface LocalChange {
  podcastId: string
  change: EpisodeStateChange
  /** When the listener made it (ISO 8601). */
  changedAt: string
  /** It is on its way to the backend. */
  sending: boolean
}

/** Where changes not yet saved are kept on the device, with the details of episodes they queue. */
const UNSYNCED_KEY = 'unsynced'

interface StoredUnsynced {
  changes: { episodeId: string; podcastId: string; change: EpisodeStateChange; changedAt: string }[]
  episodes: Episode[]
}

/** A first launch without a migration receipt can have accumulated edits
 * before adoption. Keep both journals in device-time order, once per edit. */
export function mergePending(previous: string, current: string) {
  const old: StoredUnsynced = JSON.parse(previous)
  const owned: StoredUnsynced = JSON.parse(current)
  const all = [...old.changes, ...owned.changes]
  const changes = [...new Map(all.map((entry) => [JSON.stringify(entry), entry])).values()]
  changes.sort((a, b) => Date.parse(a.changedAt) - Date.parse(b.changedAt))
  const episodes = [...new Map([...old.episodes, ...owned.episodes].map((episode) => [episode.id, episode])).values()]
  return JSON.stringify({ changes, episodes } satisfies StoredUnsynced)
}

export function createListeningStore(
  data: Pick<DataApi, 'observeEpisodeStates' | 'saveEpisodeState' | 'observeQueue' | 'observeInProgress'>,
  storage: DeviceStorage,
): ListeningStore {
  /** As last saved, by any device. */
  const saved = new Map<string, { state: EpisodeState; at: number }>()
  /** Changes made here, oldest first, laid over what was saved. */
  const local = new Map<string, LocalChange[]>()
  /** Cached merged state for episodes with pending local changes, preserving reference identity across reads. */
  const merged = new Map<string, EpisodeState>()
  const watches = new Map<string, { watchers: number; status: ListeningStatus; stop: () => void }>()
  // A tab change unmounts one list before the next receives its cached
  // episodes. Keep the live watches through that handoff, using one cleanup
  // for the whole group. Refresh and leaving the library release them at once.
  let release: ReturnType<typeof setTimeout> | undefined
  function releaseUnused() {
    clearTimeout(release)
    release = undefined
    for (const [id, watch] of watches) {
      if (watch.watchers) continue
      watch.stop()
      watches.delete(id)
    }
  }
  /** Details of every episode that has been queued, here or elsewhere, to show and play it. */
  const episodes = new Map<string, Episode>()
  const inProgress = new Set<{ observer: Parameters<DataApi['observeInProgress']>[0]; stop: () => void }>()
  const queueWatch = { watchers: 0, status: 'loading' as ListeningStatus, stop: () => {} }
  const listeners = new Set<() => void>()
  /** Podcasts unsubscribed from: nothing more is kept or saved for their episodes. */
  const forgotten = new Set<string>()
  let version = 0

  // Changes made in an earlier launch that never reached the backend.
  const unsynced = readJson<StoredUnsynced>(storage, UNSYNCED_KEY)
  for (const { episodeId, podcastId, change, changedAt } of unsynced?.changes ?? []) {
    local.set(episodeId, [...(local.get(episodeId) ?? []), { podcastId, change, changedAt, sending: false }])
  }
  for (const episode of unsynced?.episodes ?? []) episodes.set(episode.id, episode)

  function changed() {
    version++
    listeners.forEach((listener) => listener())
  }

  /** Resolves once this is so. */
  function when(isSo: () => boolean): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        if (!isSo()) return
        listeners.delete(check)
        resolve()
      }
      listeners.add(check)
      check()
    })
  }

  /** Keeps the changes not yet saved on the device, with the details of any episode they queue. */
  function storeUnsynced() {
    const changes: StoredUnsynced['changes'] = []
    const queued: Episode[] = []
    for (const [episodeId, entries] of local) {
      for (const { podcastId, change, changedAt } of entries) changes.push({ episodeId, podcastId, change, changedAt })
      const episode = episodes.get(episodeId)
      if (episode) queued.push(episode)
    }
    if (changes.length) writeJson(storage, UNSYNCED_KEY, { changes, episodes: queued } satisfies StoredUnsynced)
    else storage.remove(UNSYNCED_KEY)
  }

  /** Keeps whichever of the two saves is later. Returns whether `saved` changed. */
  function keepLatest({ updatedAt, ...state }: SavedEpisodeState): boolean {
    if (forgotten.has(state.podcastId)) return false
    const current = saved.get(state.episodeId)
    const at = Date.parse(updatedAt)
    if (current && current.at > at) return false
    // Older local copies predate Recently Added.
    state.addedAt ??= null
    if (
      current &&
      current.at === at &&
      current.state.podcastId === state.podcastId &&
      current.state.positionSeconds === state.positionSeconds &&
      current.state.played === state.played &&
      current.state.queueOrder === state.queueOrder &&
      current.state.addedAt === state.addedAt
    ) {
      return false
    }
    saved.set(state.episodeId, { state, at })
    merged.delete(state.episodeId)
    return true
  }

  function observe(podcastId: string) {
    return data.observeEpisodeStates(podcastId, {
      next(states) {
        let didChange = false
        for (const state of states) {
          if (keepLatest(state)) didChange = true
        }
        const watch = watches.get(podcastId)
        if (watch && watch.status !== 'loaded') {
          watch.status = 'loaded'
          didChange = true
        }
        if (didChange) changed()
      },
      error() {
        const watch = watches.get(podcastId)
        if (watch && watch.status === 'loading') {
          watch.status = 'failed'
          changed()
        }
      },
    })
  }

  function observeQueue() {
    return data.observeQueue({
      next({ entries, asOf }) {
        // Each delivery is the whole queue, so one queued as last saved but
        // missing from it has since left, unless that save is newer than the
        // delivery (its own update is still on the way). When it left is
        // unknown, so its time stays.
        const queued = new Set(entries.map(({ episode }) => episode.id))
        const before = asOf === null ? Infinity : Date.parse(asOf)
        for (const [episodeId, { state, at }] of saved) {
          if (state.queueOrder !== null && !queued.has(episodeId) && at <= before) {
            saved.set(episodeId, { at, state: { ...state, queueOrder: null } })
            merged.delete(episodeId)
          }
        }
        for (const { episode, state } of entries) {
          episodes.set(episode.id, episode)
          keepLatest(state)
        }
        queueWatch.status = 'loaded'
        changed()
      },
      error() {
        if (queueWatch.status === 'loading') queueWatch.status = 'failed'
        changed()
      },
    })
  }

  function get(episodeId: string): EpisodeState | undefined {
    const changes = local.get(episodeId)
    if (!changes) return saved.get(episodeId)?.state
    const cached = merged.get(episodeId)
    if (cached) return cached
    const base = saved.get(episodeId)?.state
    let state = base ?? {
      episodeId,
      podcastId: changes[0].podcastId,
      positionSeconds: 0,
      played: false,
      queueOrder: null,
      addedAt: null,
    }
    for (const { change } of changes) state = { ...state, ...change }
    merged.set(episodeId, state)
    return state
  }

  function update(episodeId: string, podcastId: string, change: EpisodeStateChange, changedAt?: string) {
    if (forgotten.has(podcastId)) return
    const entries = local.get(episodeId) ?? []
    // One made now goes last, whatever the clock says. One made earlier goes
    // after those made by then: laid over a later one, it would undo it here,
    // and sent after one, it would lose to it, even one to another field.
    const place =
      changedAt === undefined
        ? entries.length
        : entries.findLastIndex((other) => Date.parse(other.changedAt) <= Date.parse(changedAt)) + 1
    const entry: LocalChange = { podcastId, change, changedAt: changedAt ?? new Date().toISOString(), sending: false }
    const later = entries.slice(place)
    // A change whose every field a later one sets again is outdone by it
    // either way, so it need not be sent, unless it is already on its way.
    const outdone = (one: LocalChange, by: LocalChange) => Object.keys(one.change).every((field) => field in by.change)
    if (later.some((other) => outdone(entry, other))) return
    const earlier = entries.slice(0, place).filter((other) => other.sending || !outdone(other, entry))
    local.set(episodeId, [...earlier, entry, ...later])
    merged.delete(episodeId)
    storeUnsynced()
    changed()
    sendNext(episodeId)
  }

  /**
   * Sends the episode's oldest change waiting, unless one of its changes is
   * already on its way, then the next once that is saved. One at a time,
   * oldest first: the backend keeps the latest change to the whole state, so
   * a later change landing first would make an earlier one lose, even one to
   * another field. Once saved, or outdone by a later change, what the backend
   * holds replaces the change; if it can't be sent, it and those after it wait.
   */
  function sendNext(episodeId: string) {
    const entries = local.get(episodeId)
    if (!entries?.length || entries.some((entry) => entry.sending)) return
    const [entry] = entries
    entry.sending = true
    data.saveEpisodeState(episodeId, entry.podcastId, entry.change, entry.changedAt).then(
      (result) => {
        const rest = local.get(episodeId)?.filter((other) => other !== entry)
        if (rest?.length) local.set(episodeId, rest)
        else local.delete(episodeId)
        merged.delete(episodeId)
        keepLatest(result)
        storeUnsynced()
        changed()
        sendNext(episodeId)
      },
      () => {
        entry.sending = false
      },
    )
  }

  function sendUnsynced() {
    for (const episodeId of [...local.keys()]) sendNext(episodeId)
  }

  /** Queued episodes with their places, in order. */
  function queued(): { episode: Episode; order: number }[] {
    const entries: { episode: Episode; order: number }[] = []
    // Only episodes with details can be queued. The listening history can be
    // thousands of entries longer than the queue.
    for (const [episodeId, episode] of episodes) {
      const order = get(episodeId)?.queueOrder
      if (order != null) entries.push({ episode, order })
    }
    return entries.sort((a, b) => a.order - b.order || a.episode.id.localeCompare(b.episode.id))
  }

  function placeInQueue(episode: Episode, order: number) {
    episodes.set(episode.id, episode)
    update(episode.id, episode.podcastId, { queueOrder: order })
  }

  /** Puts the episode at this index among the others, numbering the whole queue afresh if there is no room between its neighbours. */
  function moveTo(episode: Episode, index: number) {
    const others = queued().filter((entry) => entry.episode.id !== episode.id)
    const at = Math.min(Math.max(index, 0), others.length)
    const before = others[at - 1]?.order
    const after = others[at]?.order
    const order =
      before === undefined ? (after === undefined ? 1 : after - 1) : after === undefined ? before + 1 : (before + after) / 2
    if (order !== before && order !== after) {
      placeInQueue(episode, order)
      return
    }
    const renumbered = others.map((entry) => entry.episode)
    renumbered.splice(at, 0, episode)
    renumbered.forEach((each, i) => placeInQueue(each, i + 1))
  }

  function dequeue(episodeId: string) {
    const state = get(episodeId)
    if (state && state.queueOrder !== null) update(episodeId, state.podcastId, { queueOrder: null })
  }

  return {
    get,
    update,

    whenSaved: (episodeId) => when(() => !local.has(episodeId)),

    watch(podcastId) {
      const existing = watches.get(podcastId)
      if (existing) existing.watchers++
      else {
        const watch = { watchers: 1, status: 'loading' as ListeningStatus, stop: () => {} }
        watches.set(podcastId, watch)
        watch.stop = observe(podcastId)
      }
      let stopped = false
      return () => {
        const watch = watches.get(podcastId)
        if (stopped || !watch) return
        stopped = true
        if (--watch.watchers === 0) {
          if (!queueWatch.watchers || watch.status === 'failed') {
            watch.stop()
            watches.delete(podcastId)
          } else release ??= setTimeout(releaseUnused, 250)
        }
      }
    },

    status: (podcastId) => watches.get(podcastId)?.status ?? 'loading',

    sendUnsynced,

    refresh() {
      sendUnsynced()
      releaseUnused()
      // Close every consumer of the shared connection before opening any
      // of them again. The old socket may have died during suspension.
      for (const watch of watches.values()) watch.stop()
      for (const watch of inProgress) watch.stop()
      if (queueWatch.watchers > 0) queueWatch.stop()
      for (const [podcastId, watch] of watches) watch.stop = observe(podcastId)
      for (const watch of inProgress) watch.stop = data.observeInProgress(watch.observer)
      if (queueWatch.watchers > 0) queueWatch.stop = observeQueue()
    },

    observeInProgress(observer) {
      const watch = { observer, stop: data.observeInProgress(observer) }
      inProgress.add(watch)
      return () => {
        if (inProgress.delete(watch)) watch.stop()
      }
    },

    watchQueue() {
      if (queueWatch.watchers++ === 0) {
        queueWatch.status = 'loading'
        queueWatch.stop = observeQueue()
      }
      let stopped = false
      return () => {
        if (stopped) return
        stopped = true
        if (--queueWatch.watchers === 0) {
          queueWatch.stop()
          releaseUnused()
        }
      }
    },

    queueStatus: () => queueWatch.status,
    whenQueueKnown: () => when(() => queueWatch.status === 'loaded'),
    queue: () => queued().map(({ episode }) => episode),

    enqueue(episode, where) {
      moveTo(episode, where === 'next' ? 0 : Infinity)
    },

    moveInQueue(episodeId, index) {
      const episode = episodes.get(episodeId)
      if (episode && get(episodeId)?.queueOrder != null) moveTo(episode, index)
    },

    dequeue,

    forgetPodcast(podcastId) {
      forgotten.add(podcastId)
      for (const [episodeId, { state }] of saved) {
        if (state.podcastId === podcastId) {
          saved.delete(episodeId)
          merged.delete(episodeId)
        }
      }
      for (const [episodeId, changes] of local) {
        if (changes[0].podcastId === podcastId) {
          local.delete(episodeId)
          merged.delete(episodeId)
        }
      }
      for (const [episodeId, episode] of episodes) if (episode.podcastId === podcastId) episodes.delete(episodeId)
      storeUnsynced()
      changed()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    getVersion: () => version,
  }
}

/** Where `enqueue` puts an episode: at the end, or first to play next. */
export type QueuePlace = 'last' | 'next'

/** Keeps a podcast's episode states current while the calling component is mounted, and re-renders it when they change. */
export function useEpisodeStates(store: ListeningStore, podcastId: string | null): ListeningStatus {
  useSyncExternalStore(store.subscribe, store.getVersion)
  useEffect(() => (podcastId === null ? undefined : store.watch(podcastId)), [store, podcastId])
  return podcastId === null ? 'loading' : store.status(podcastId)
}

/**
 * Keeps the listening state of several podcasts' episodes current, as
 * `useEpisodeStates` does for one: failed if any failed, loading while any is.
 * A podcast joining or leaving the list starts or stops only its own watch.
 */
export function useEpisodeStatesOfEach(
  store: ListeningStore,
  items: readonly (Episode | InProgressEpisode)[] | null,
): ListeningStatus {
  useSyncExternalStore(store.subscribe, store.getVersion)
  const ids = useMemo(() => new Set(items?.map((item) => ('episode' in item ? item.episode : item).podcastId).sort()), [items])
  const watching = useRef(new Map<string, () => void>())

  useEffect(() => {
    for (const [podcastId, stop] of watching.current) {
      if (!ids.has(podcastId)) {
        stop()
        watching.current.delete(podcastId)
      }
    }
    for (const podcastId of ids) {
      if (!watching.current.has(podcastId)) watching.current.set(podcastId, store.watch(podcastId))
    }
  }, [store, ids])

  useEffect(() => {
    const current = watching.current
    return () => {
      current.forEach((stop) => stop())
      current.clear()
    }
  }, [store])

  let status: ListeningStatus = 'loaded'
  for (const id of ids) {
    const current = store.status(id)
    if (current === 'failed') return 'failed'
    if (current === 'loading') status = current
  }
  return status
}
