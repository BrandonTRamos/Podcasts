import { isStored } from './downloads'
import { copiedPodcasts } from './localCopy'
import { overHttps, refusal } from './native/calls'
import type { NativeDownload, NativeDownloads, NativeDownloadsState } from './native/downloads'
import type { Device, DownloadFailure, Downloads, DownloadsService, DownloadState, Episode } from './services'

/** The iPhone app's downloads service. */
export interface IphoneDownloads extends DownloadsService {
  /** Resolves once native code has said what is stored, or that it can't. Until then, no episode has a stored copy. */
  known: Promise<void>
}

/**
 * The iPhone app's downloads service, built on native downloads.
 *
 * iOS fetches the files, and native code keeps them and what there is to know
 * of them, so what it reports is the truth. What is asked for shows at once,
 * over anything reported before native code has taken it up. As JavaScript is
 * stopped in the background, it asks for the state on each return.
 *
 * Each opening shows the same downloads, with any still running: only why one
 * could not be started is forgotten.
 *
 * iOS carries on by itself after a dropped connection. If it gives up, the
 * download is interrupted. It is then resumed from what iOS kept: at once,
 * if it got further than it ever had, as it may well get further again, and
 * otherwise when the app comes back or the network does. Only an open app
 * does that, as iOS puts off what is started in the background.
 *
 * A file comes straight from its host, whichever that is: the rule that makes
 * some block the web app is the browser's alone.
 */
export function createIphoneDownloads(
  native: NativeDownloads,
  device: Pick<Device, 'storage' | 'playbackLog' | 'isOnline' | 'watchConnectivity'>,
): IphoneDownloads {
  const log = device.playbackLog
  let reported: NativeDownloadsState = { version: -1, downloads: [] }
  /** Being started: what native code reports of these may be from before it was asked. */
  const starting = new Map<string, { episode: Episode; state: DownloadState }>()
  /** Why each that could not be started wasn't. */
  const refused = new Map<string, DownloadFailure>()
  /** Being removed, each with what settles once that is done. */
  const removing = new Map<string, Promise<void>>()
  /** The most that iOS has kept of each on giving up, in bytes. */
  const furthest = new Map<string, number>()
  const listeners = new Set<() => void>()
  let version = 0
  let watching = false
  /** The last reading failed. Only the first in a row is worth a line. */
  let readingFails = false

  function changed() {
    version++
    listeners.forEach((listener) => listener())
  }

  const find = (episodeId: string, { downloads } = reported) => downloads.find(({ episode }) => episode.id === episodeId)

  function get(episodeId: string): DownloadState {
    const asked = starting.get(episodeId)
    if (asked) return asked.state
    const download = find(episodeId)
    if (download) return stateOf(download)
    const reason = refused.get(episodeId)
    return reason ? { status: 'failed', reason } : { status: 'none' }
  }

  /** Takes up what native code reports, unless it is from before what it last reported. */
  function take(state: NativeDownloadsState) {
    if (state.version < reported.version) return
    const before = reported
    reported = state
    changed()
    if (!canStart() || !device.isOnline()) return
    for (const { episode, status, bytes } of state.downloads) {
      if (status !== 'interrupted' || find(episode.id, before)?.status !== 'downloading') continue
      if (bytes <= (furthest.get(episode.id) ?? 0)) continue
      furthest.set(episode.id, bytes)
      download(episode)
    }
  }

  const canStart = () => watching && document.visibilityState === 'visible'

  function refresh() {
    return native.read().then(
      (state) => {
        readingFails = false
        take(state)
      },
      (error: unknown) => {
        if (!readingFails) log.record(`downloads not read: ${refusal(error)}`)
        readingFails = true
      },
    )
  }

  function resumeInterrupted() {
    if (!canStart()) return
    for (const { episode, status } of reported.downloads) if (status === 'interrupted') download(episode)
  }

  function download(episode: Episode) {
    const { id } = episode
    const removal = removing.get(id)
    if (removal) {
      void removal.then(() => download(episode))
      return
    }
    const state = get(id)
    if (state.status === 'downloading' || state.status === 'downloaded') return
    const { bytes, total } = state.status === 'interrupted' ? state : { bytes: 0, total: null }
    refused.delete(id)
    starting.set(id, { episode, state: { status: 'downloading', bytes, total } })
    changed()
    const artworkUrl = copiedPodcasts(device.storage).find(({ id }) => id === episode.podcastId)?.artworkUrl ?? null
    native
      .start({
        episode,
        address: overHttps(episode.enclosureUrl),
        artworkUrl: artworkUrl && overHttps(artworkUrl),
      })
      .then(
        (after) => {
          starting.delete(id)
          take(after)
        },
        (error: unknown) => {
          starting.delete(id)
          const reason = refusal(error)
          log.record(`download not started: ${reason} episode=${id}`)
          refused.set(id, reason === 'NO_SPACE' ? 'noSpace' : 'other')
        },
      )
      .finally(changed)
  }

  function remove(episodeId: string): Promise<void> {
    const already = removing.get(episodeId)
    if (already) return already
    const done = native
      .remove({ episodeId })
      .then(take, (error: unknown) => log.record(`download not removed: ${refusal(error)} episode=${episodeId}`))
      .finally(() => {
        removing.delete(episodeId)
        refused.delete(episodeId)
        furthest.delete(episodeId)
        changed()
      })
    removing.set(episodeId, done)
    // At once, though the rest shows only once it has gone: the player must not be given the copy meanwhile.
    changed()
    return done
  }

  // Before asking for the state, so that no change after that is missed.
  native.onState(take)
  const known = refresh()

  const downloads: Downloads = {
    get,
    localCopy: (episodeId) => (removing.has(episodeId) ? null : (find(episodeId)?.url ?? null)),
    download,
    list() {
      const episodes = new Map(reported.downloads.map(({ episode }) => [episode.id, episode]))
      for (const [id, { episode }] of starting) if (!episodes.has(id)) episodes.set(id, episode)
      return [...episodes].flatMap(([episodeId, episode]) => {
        const state = get(episodeId)
        return isStored(state) ? [{ episodeId, episode, state }] : []
      })
    },
    remove,
    async removePodcast(podcastId) {
      await known
      const all = [...reported.downloads, ...starting.values()].map(({ episode }) => episode)
      const ids = all.filter((episode) => episode.podcastId === podcastId).map(({ id }) => id)
      await Promise.all(ids.map(remove))
    },

    watchDevice() {
      watching = true
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') void refresh().then(resumeInterrupted)
      }
      document.addEventListener('visibilitychange', onVisibilityChange)
      const stopWatching = device.watchConnectivity(() => {
        if (device.isOnline()) resumeInterrupted()
      })
      return () => {
        watching = false
        document.removeEventListener('visibilitychange', onVisibilityChange)
        stopWatching()
      }
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getVersion: () => version,
  }

  return {
    known,
    open() {
      refused.clear()
      return downloads
    },
  }
}

function stateOf({ status, bytes, total, reason = 'other' }: NativeDownload): DownloadState {
  if (status === 'downloaded') return { status, bytes }
  if (status === 'failed') return { status, reason }
  return { status, bytes, total: total ?? null }
}
