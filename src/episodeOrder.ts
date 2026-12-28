import { timestamp } from '../amplify/data/latestEpisodes'
import { copiedPodcasts, readJson, writeJson } from './localCopy'
import type { DataApi, DeviceStorage, Episode, Observer, PlayableEpisode } from './services'

export type OrderedEpisode = Episode & { needsKeep?: true }

const key = (podcastId: string) => 'episodeOrder:' + podcastId

/** One complete snapshot per subscription, separate from the visible library and native journal. */
export function cachedEpisodeOrder(storage: DeviceStorage, podcastId: string) {
  const order = readJson<OrderedEpisode[]>(storage, key(podcastId))
  return Array.isArray(order) && order.every(e => e?.podcastId === podcastId && e.id && e.title && e.enclosureUrl)
    ? order : undefined
}

/** Restore from the complete order even when a library save is still pending. */
export function copiedSequence(storage: DeviceStorage, podcastId: string, episodeId: string) {
  const order = cachedEpisodeOrder(storage, podcastId)
  const podcast = copiedPodcasts(storage).find(({ id }) => id === podcastId)
  if (!order || !podcast) return
  const index = order.findIndex(episode => episode.id === episodeId)
  if (index < 0) return
  const playable = ({ id, title, enclosureUrl, durationSeconds, hasTranscript, needsKeep }: OrderedEpisode): PlayableEpisode => ({
    id, podcastId, title, enclosureUrl, durationSeconds, hasTranscript,
    podcastTitle: podcast.title, artworkUrl: podcast.artworkUrl,
    ...(needsKeep && { needsKeep }),
  })
  return { episode: playable(order[index]), following: order.slice(index + 1).map(playable) }
}

export function forgetEpisodeOrder(storage: DeviceStorage, podcastId: string) {
  storage.remove(key(podcastId))
}

/** Wait for both complete lists. No late page or live update can restart the player. */
export function loadEpisodeOrder(
  data: DataApi, storage: DeviceStorage, start: Episode, online: boolean, observer: Observer<OrderedEpisode[]>,
) {
  const { podcastId } = start
  let pending = true
  function fail() {
    if (!pending) return
    pending = false
    observer.error()
  }
  function deliver(order: OrderedEpisode[]) {
    if (!pending) return
    const index = order.findIndex(e => e.id === start.id)
    if (index < 0) return fail()
    pending = false
    if (online) writeJson(storage, key(podcastId), order)
    observer.next(order.slice(index + 1))
  }
  if (!online) {
    const cached = cachedEpisodeOrder(storage, podcastId)
    queueMicrotask(() => cached ? deliver(cached) : fail())
    return () => { pending = false }
  }

  let saved: Episode[] | undefined
  let archive: Episode[] | undefined
  function assemble() {
    if (!pending || !saved || !archive) return
    deliver(availableOrder(saved, archive, start))
  }
  const stop = data.observeEpisodes(podcastId, {
    next(episodes) { saved = episodes; assemble() },
    error: fail,
  }, { waitForLive: true })
  void data.episodeArchive(podcastId).then(episodes => {
    archive = episodes
    assemble()
  }, fail)
  return () => {
    pending = false
    stop()
  }
}

function availableOrder(saved: Episode[], archive: Episode[], start?: Episode) {
  const byId = new Map<string, OrderedEpisode>(saved.map(episode => [episode.id, episode]))
  if (start) byId.set(start.id, start)
  for (const episode of archive) {
    const local = byId.get(episode.id)
    byId.set(episode.id, local && !local.needsKeep
      ? { ...episode, hasTranscript: local.hasTranscript }
      : { ...episode, needsKeep: true })
  }
  // An archive can hold thousands of releases. Parse each date once and
  // keep the deterministic ID tie-break for equal and undated episodes.
  return Array.from(byId.values(), episode => ({ episode, at: timestamp(episode.publishedAt) }))
    .sort((a, b) => a.at - b.at || (a.episode.id < b.episode.id ? -1 : a.episode.id > b.episode.id ? 1 : 0))
    .map(({ episode }) => episode)
}

/** The saved list can announce 53 before 51. Only publish an offer after every feed page arrives. */
export function watchNewReleases(
  data: DataApi, storage: DeviceStorage, podcastId: string, boundary: string,
  offer: (following: OrderedEpisode[], current: OrderedEpisode) => void,
  unavailable: (saved?: Episode) => void = () => {},
) {
  let saved: Episode[] = []
  let known = new Set<string>()
  let closed = false
  let reading = false
  async function refresh() {
    reading = true
    const before = saved
    // Leave the last complete offer intact on failure. Coalesce arrivals while reading.
    const archive = await data.episodeArchive(podcastId).catch(() => undefined)
    reading = false
    if (closed) return
    if (before !== saved) return void refresh()
    if (!archive) return unavailable(saved.find(e => e.id === boundary))
    const order = availableOrder(saved, archive)
    const index = order.findIndex(e => e.id === boundary)
    if (index < 0) return unavailable()
    known = new Set(order.map(e => e.id))
    writeJson(storage, key(podcastId), order)
    offer(order.slice(index + 1), order[index])
  }
  const stop = data.observeEpisodes(podcastId, {
    next(episodes) {
      saved = episodes
      if (!reading && (!known.size || episodes.some(e => !known.has(e.id)))) void refresh()
    },
    error() {
      if (!closed) unavailable()
      closed = true
    },
  }, { waitForLive: true })
  return () => {
    closed = true
    stop()
  }
}
