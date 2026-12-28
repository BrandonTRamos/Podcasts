import { isInProgress } from './episodes'
import type { DataApi, Episode, Observer, QueueSnapshot, SavedEpisodeState } from './services'

export type StateObservations = Pick<DataApi, 'observeEpisodeStates' | 'observeQueue' | 'observeInProgress'>

interface StateEvents {
  next(state: SavedEpisodeState, deleted?: boolean): void
  error(): void
}

interface Source {
  subscribe(events: StateEvents): () => void
  list(which: 'queue' | 'inProgress' | string[], active: () => boolean): Promise<SavedEpisodeState[]>
  episodes(ids: string[]): Promise<(Episode | null)[]>
}

/** One library owns one set of live create, update and delete subscriptions.
 * Filtering live events at the server would miss an episode leaving the queue. */
export function stateObservations(source: Source): StateObservations {
  const inFlight = new Map<string, Promise<Episode | null>>()
  function fetchEpisodes(missing: SavedEpisodeState[]) {
    const ids = missing.map(state => state.episodeId)
    const fresh = ids.filter(id => !inFlight.has(id))
    // Queue and In Progress can overlap. Share outstanding lookups and fetch
    // metadata in small groups, even for a library with many unfinished shows.
    for (let i = 0; i < fresh.length; i += 20) {
      const group = fresh.slice(i, i + 20)
      const pending = source.episodes(group)
      group.forEach((id, index) => {
        const result = pending.then(episodes => episodes[index]).finally(() => {
          if (inFlight.get(id) === result) inFlight.delete(id)
        })
        inFlight.set(id, result)
      })
    }
    return Promise.all(ids.map(id => inFlight.get(id)!))
  }

  let events = new Set<StateEvents>()
  let disconnect: (() => void) | undefined

  function listen(watch: StateEvents) {
    const group = events
    group.add(watch)
    if (!disconnect) {
      disconnect = source.subscribe({
        next: (state, deleted) => group.forEach(listener => listener.next(state, deleted)),
        error() {
          // A late error from an earlier connection cannot close its replacement.
          if (events !== group) return
          close()
          for (const listener of [...group]) listener.error()
          group.clear()
        },
      })
    }
    return () => {
      group.delete(watch)
      if (group.size === 0 && events === group) close()
    }
  }

  function close() {
    inFlight.clear()
    events = new Set()
    const stop = disconnect
    disconnect = undefined
    stop?.()
  }

  // One screen can open dozens of watches together. List their states in
  // bounded groups, but still give each podcast its own complete offline copy.
  interface Request {
    id: string
    active: boolean
    loaded(states: SavedEpisodeState[]): void
    error(): void
  }
  const pending = new Set<Request>()
  function flush() {
    const batch = [...pending]
    pending.clear()
    const ids = [...new Set(batch.map(request => request.id))]
    // Keep the filter expression bounded even for a very large In Progress list.
    for (let i = 0; i < ids.length; i += 50) {
      const group = ids.slice(i, i + 50)
      const byShow = new Map(group.map(id => [id, [] as SavedEpisodeState[]]))
      const requests = batch.filter(request => byShow.has(request.id))
      const active = () => requests.some(request => request.active)
      void source.list(group, active).then(states => {
        for (const state of states) byShow.get(state.podcastId)?.push(state)
        for (const request of requests) if (request.active) request.loaded(byShow.get(request.id)!)
      }, () => {
        for (const request of requests) if (request.active) request.error()
      })
    }
  }

  function observeEpisodeStates(id: string, observer: Observer<SavedEpisodeState[]>) {
    const latest = new Map<string, SavedEpisodeState>()
    const deleted = new Set<string>()
    let synced = false
    const deliver = () => observer.next([...latest.values()].filter(state => !deleted.has(state.episodeId)))
    const request: Request = {
      id, active: true, error: () => observer.error(),
      loaded(states) {
        // Live updates can arrive between pages. At equal times prefer the
        // event, including a deletion, over a row from the earlier listing.
        for (const state of states) {
          const live = latest.get(state.episodeId)
          if (live && Date.parse(live.updatedAt) >= Date.parse(state.updatedAt)) continue
          latest.set(state.episodeId, state)
          deleted.delete(state.episodeId)
        }
        synced = true
        deliver()
      },
    }
    const stop = listen({
      next(state, removed) {
        if (state.podcastId !== id) return
        const before = latest.get(state.episodeId)
        if (before && Date.parse(before.updatedAt) > Date.parse(state.updatedAt)) return
        latest.set(state.episodeId, state)
        if (removed) deleted.add(state.episodeId)
        else deleted.delete(state.episodeId)
        if (synced) deliver()
      },
      error: request.error,
    })
    if (!pending.size) queueMicrotask(flush)
    pending.add(request)
    return () => {
      request.active = false
      pending.delete(request)
      stop()
    }
  }

  return {
    observeEpisodeStates,
    observeQueue: observer => observeChosenStates('queue', state => state.queueOrder !== null, observer),
    observeInProgress: observer => observeChosenStates('inProgress', isInProgress, {
      next: ({ entries }) => observer.next(entries),
      error: () => observer.error(),
    }),
  }

  /**
   * Every episode whose listening state `chosen` picks, with its details and
   * state: all of them once `list` has fetched them, then again whenever any
   * device saves a state that joins, leaves or changes among them. Each
   * delivery is the whole set, with `asOf` as for `QueueSnapshot`.
   *
   * Not observeQuery with a filter: its live updates are filtered too, so it
   * would miss an episode leaving. Instead the chosen states are listed, and
   * every state change is watched and sorted here.
   */
  function observeChosenStates(
    which: 'queue' | 'inProgress',
    chosen: (state: SavedEpisodeState) => boolean,
    observer: Observer<QueueSnapshot>,
  ): () => void {
    /** The latest state seen of each episode, chosen or not, so an older event cannot undo a newer one. */
    const latest = new Map<string, SavedEpisodeState>()
    const episodes = new Map<string, Episode>()
    /** Its state was deleted, or its episode is gone with its podcast: left out until its state changes again. */
    const leftOut = new Set<string>()
    /** The latest save any live event has shown; null until the first. */
    let asOf: string | null = null
    let synced = false
    let closed = false
    const fail = () => {
      if (!closed) observer.error()
    }

    const shown = (state: SavedEpisodeState) => chosen(state) && !leftOut.has(state.episodeId)

    /** Keeps the state if it is the newest seen. Returns whether it changes what is shown. */
    function take(state: SavedEpisodeState, deleted = false, listing = false): boolean {
      const current = latest.get(state.episodeId)
      if (current && (Date.parse(current.updatedAt) > Date.parse(state.updatedAt) ||
          (listing && current.updatedAt === state.updatedAt))) return false
      const wasShown = current !== undefined && shown(current)
      latest.set(state.episodeId, state)
      if (deleted) leftOut.add(state.episodeId)
      else leftOut.delete(state.episodeId)
      return wasShown || shown(state)
    }

    const showing = () => [...latest.values()].filter(shown)

    /** Sends the whole set, once the details of every episode in it have been fetched. */
    async function deliver(snapshotAsOf: string | null) {
      let missing = showing().filter((state) => !episodes.has(state.episodeId))
      while (missing.length) {
        const found = await fetchEpisodes(missing)
        if (closed) return
        missing.forEach(({ episodeId }, i) => {
          const episode = found[i]
          if (episode) episodes.set(episodeId, episode)
          else leftOut.add(episodeId)
        })
        missing = showing().filter((state) => !episodes.has(state.episodeId))
      }
      if (closed) return
      observer.next({
        entries: showing().map((state) => ({ state, episode: episodes.get(state.episodeId)! })),
        asOf: snapshotAsOf,
      })
    }

    function onEvent(state: SavedEpisodeState, deleted = false) {
      if (asOf === null || Date.parse(state.updatedAt) > Date.parse(asOf)) asOf = state.updatedAt
      if (take(state, deleted) && synced) deliver(asOf).catch(fail)
    }
    const stop = listen({ next: onEvent, error: fail })
    source.list(which, () => !closed)
      .then((states) => {
        if (closed) return
        for (const state of states) take(state, false, true)
        synced = true
        // A fresh fetch: it takes account of every save so far.
        return deliver(null)
      })
      .catch(fail)

    return () => {
      closed = true
      stop()
    }
  }
}
