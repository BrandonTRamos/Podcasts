import { followingEpisodes } from './episodes'
import type { DataApi, Device, DeviceStorage, Episode, Observer, PlayableEpisode, Podcast, QueueSnapshot } from './services'

/** Where the copy of each observed list is kept in device storage. */
const COPY_PREFIX = 'copy:'

/**
 * The data API, with a copy of what it last showed kept on this device so the
 * library renders with no network: the podcasts, their categories, each podcast's episodes once
 * opened, the latest episodes, listening state and the queue.
 *
 * Each observation shows the copy at once, if there is one, then what the
 * backend says, which replaces the copy. When the backend can't be reached
 * the copy stands, with no error, and the observation starts again by itself
 * once the device is back online, or the app returns to the foreground while
 * online (the browser can think it online when nothing is reachable). With no
 * copy, the error passes through as before, and the observation still starts
 * again later in the same way.
 *
 * Everything else, writes included, goes straight to the backend.
 */
export function withLocalCopy(
  data: DataApi,
  device: Pick<Device, 'storage' | 'isOnline' | 'watchConnectivity'>,
  current: () => boolean = () => true,
): DataApi {
  const { storage } = device

  function observeWithCopy<T>(
    key: string,
    observe: (observer: Observer<T>) => () => void,
    observer: Observer<T>,
    /** What of a value to keep: by default, all of it. */
    toCopy: (value: T) => T = (value) => value,
    waitForLive = false,
  ): () => void {
    const copy = waitForLive ? undefined : readJson<T>(storage, COPY_PREFIX + key)
    let closed = false
    let delivered = false
    let stopLive: (() => void) | null = null
    let stopWaiting: (() => void) | null = null

    // A tick later, as a fresh observation would answer.
    if (copy !== undefined) {
      queueMicrotask(() => {
        if (closed || delivered) return
        delivered = true
        observer.next(copy)
      })
    }

    function startLive() {
      if (!current()) {
        if (!delivered && copy === undefined) queueMicrotask(() => { if (!closed && !delivered) observer.error() })
        waitForNetwork()
        return
      }
      stopLive = observe({
        next(value) {
          if (closed || !current()) return
          delivered = true
          writeJson(storage, COPY_PREFIX + key, toCopy(value))
          observer.next(value)
        },
        error() {
          if (closed) return
          stopLive?.()
          stopLive = null
          if (!delivered && copy === undefined) observer.error()
          waitForNetwork()
        },
      })
    }

    function waitForNetwork() {
      stopWaiting?.()
      const retry = () => {
        if (closed || !current() || !device.isOnline() || document.visibilityState === 'hidden') return
        stopWaiting?.()
        stopWaiting = null
        startLive()
      }
      const stopWatching = device.watchConnectivity(retry)
      document.addEventListener('visibilitychange', retry)
      stopWaiting = () => {
        stopWatching()
        document.removeEventListener('visibilitychange', retry)
      }
    }

    startLive()
    return () => {
      closed = true
      stopLive?.()
      stopWaiting?.()
    }
  }

  return {
    ...data,
    observePodcasts: (observer) => observeWithCopy('podcasts', data.observePodcasts, observer),
    observeCategories: (observer) => observeWithCopy('categories', data.observeCategories, observer),
    observeEpisodes: (podcastId, observer, options) =>
      observeWithCopy(`episodes:${podcastId}`, (o) => data.observeEpisodes(podcastId, o), observer, undefined, options?.waitForLive),
    observeLatestEpisodes: (observer) => observeWithCopy('latest', data.observeLatestEpisodes, observer),
    observeEpisodeStates: (podcastId, observer) =>
      observeWithCopy(`states:${podcastId}`, (o) => data.observeEpisodeStates(podcastId, o), observer),
    observeQueue: (observer) => observeWithCopy('queue', data.observeQueue, observer, copyOfQueue),
  }
}

/** Rebuild the paused native order from the same account's saved library, even when offline. */
export function copiedSequence(storage: DeviceStorage, podcastId: string, episodeId: string) {
  const saved = readJson<Episode[]>(storage, `${COPY_PREFIX}episodes:${podcastId}`)
  const podcast = copiedPodcasts(storage).find(({ id }) => id === podcastId)
  if (!podcast || !Array.isArray(saved)) return
  const start = saved.find((episode) => episode.podcastId === podcastId && episode.id === episodeId)
  if (!start) return
  const playable = ({ id, title, enclosureUrl, durationSeconds, hasTranscript }: Episode): PlayableEpisode => ({
    id, podcastId, title, enclosureUrl, durationSeconds, hasTranscript,
    podcastTitle: podcast.title, artworkUrl: podcast.artworkUrl,
  })
  return { episode: playable(start), following: followingEpisodes(start, saved).map(playable) }
}

/** The library's podcasts, as this device last saw them. */
export function copiedPodcasts(storage: DeviceStorage): Podcast[] {
  const podcasts = readJson<Podcast[]>(storage, `${COPY_PREFIX}podcasts`)
  return Array.isArray(podcasts) ? podcasts : []
}

/**
 * A queue snapshot as kept. It may be shown long after it was taken, so it
 * claims to take account only of the saves it shows: none later. An episode
 * that left the queue before them is still known to have left.
 */
function copyOfQueue(snapshot: QueueSnapshot): QueueSnapshot {
  let asOf = snapshot.asOf ?? new Date(0).toISOString()
  for (const { state } of snapshot.entries) if (Date.parse(state.updatedAt) > Date.parse(asOf)) asOf = state.updatedAt
  return { entries: snapshot.entries, asOf }
}

export function readJson<T>(storage: DeviceStorage, key: string): T | undefined {
  try {
    const stored = storage.get(key)
    return stored === null ? undefined : (JSON.parse(stored) as T)
  } catch {
    return undefined
  }
}

/** Stores the value, if there is room: without it, the copy is just older. */
export function writeJson(storage: DeviceStorage, key: string, value: unknown) {
  try {
    storage.set(key, JSON.stringify(value))
  } catch {
    // Out of space, or storage is unavailable.
  }
}
