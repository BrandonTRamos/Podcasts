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
    const byId = new Map<string, OrderedEpisode>(saved.map(episode => [episode.id, episode]))
    byId.set(start.id, start)
    for (const episode of archive) {
      const local = byId.get(episode.id)
      byId.set(episode.id, local && !local.needsKeep
        ? { ...episode, hasTranscript: local.hasTranscript }
        : { ...episode, needsKeep: true })
    }
    const order = [...byId.values()].sort((a, b) =>
      timestamp(a.publishedAt) - timestamp(b.publishedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    deliver(order)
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
