import { isStored } from './downloads'
import { copiedPodcasts } from './localCopy'
import { overHttps, refusal } from './native/calls'
import type { NativeDownload, NativeDownloads, NativeDownloadsEvent } from './native/downloads'
import type { Device, DownloadFailure, Downloads, DownloadsService, DownloadState, Episode } from './services'

/** The iPhone app's downloads service. */
export interface IphoneDownloads extends DownloadsService {
  /** Resolves once native code has said what is stored, or that it can't. Until then, no episode has a stored copy. */
  copiesKnown(): Promise<void>
  bindAccount(owner: string | undefined, adoptLegacy?: boolean): Promise<void>
  clear(owner: string): Promise<void>
}

/**
 * The iPhone app's downloads service, built on native downloads.
 *
 * iOS fetches the files, and native code keeps them and what there is to know
 * of them, so what it reports is the truth. What is asked for shows at once,
 * over anything reported before native code has taken it up. As JavaScript is
 * stopped in the background, it asks for the state on each return.
 *
 * Each opening by the same listener shows their downloads: only why one
 * could not be started is forgotten.
 *
 * iOS carries on by itself after a dropped connection. If it gives up, the
 * download is interrupted. It is then resumed from what iOS kept: at once,
 * if it got further than it ever had, as it may well get further again, and
 * otherwise when the app is next opened or the network returns. If what iOS
 * kept proves to be no use, it starts again at once, from nothing. Opening
 * the app also resumes those cut off by closing it, once iOS has had time to
 * report on them. Only an open app does any of this, as iOS puts off what is
 * started in the background.
 *
 * A file comes straight from its host, whichever that is: the cross-origin rule
 * that some hosts fail binds only a page's own fetches.
 */
export function createIphoneDownloads(
  native: NativeDownloads,
  device: Pick<Device, 'storage' | 'playbackLog' | 'isOnline' | 'watchConnectivity'>,
): IphoneDownloads {
  let current = libraryDownloads(native, device)
  return {
    copiesKnown: () => current.copiesKnown,
    open: () => current.open(),
    async clear(owner) {
      current.close()
      current = libraryDownloads(native, device)
      await native.clear({ owner })
    },
    async bindAccount(owner, adoptLegacy) {
      if (!adoptLegacy && owner && current.owner === owner) {
        current.refreshCopies()
        return
      }
      if (current.owner) {
        current.close()
        current = libraryDownloads(native, device)
      }
      const { binding } = await native.bindAccount({ owner, adoptLegacy })
      if (owner) current.bind(owner, binding)
    },
  }
}

// Keep the handles given to an old library separate. Even a delayed unsubscribe
// or a retry waiting on removal must never touch the next listener's files.
function libraryDownloads(
  native: NativeDownloads,
  device: Pick<Device, 'storage' | 'playbackLog' | 'isOnline' | 'watchConnectivity'>,
) {
  let binding: string | undefined
  let owner: string | undefined
  let copiesKnown = Promise.resolve()
  let stop = () => {}
  const log = device.playbackLog
  let latest = -1
  let settled = false
  let reported = new Map<string, { episode: Episode; state: DownloadState; url?: string }>()
  const none: DownloadState = { status: 'none' }
  /** Being started: what native code reports of these may be from before it was asked. */
  const starting = new Map<string, { episode: Episode; state: DownloadState }>()
  /** Why each that could not be started wasn't. */
  const refused = new Map<string, DownloadFailure>()
  /** Being removed, each with what settles once that is done. */
  const removing = new Map<string, Promise<void>>()
  /** The most that iOS has kept of each on giving up, in bytes. */
  const furthest = new Map<string, number>()
  const listeners = new Set<() => void>()
  const files = new Set<() => void>()
  const rows = new Map<string, Set<() => void>>()
  let version = 0
  let filesVersion = 0
  let reading: Promise<void> | undefined
  let missed: Extract<NativeDownloadsEvent, { progress: unknown }> | undefined
  let watching = false
  /** The app has been opened, or the network has returned, and what was interrupted is still to be resumed. */
  let toResume = false
  /** The last reading failed. Only the first in a row is worth a line. */
  let readingFails = false

  function changed(progress?: string[]) {
    version++
    const notify = (listener: () => void) => listener()
    if (progress) {
      for (const id of progress) rows.get(id)?.forEach(notify)
    } else {
      filesVersion++
      files.forEach(notify)
      for (const row of rows.values()) row.forEach(notify)
    }
    listeners.forEach(notify)
  }

  function get(episodeId: string): DownloadState {
    const download = starting.get(episodeId) ?? reported.get(episodeId)
    if (download) return download.state
    const reason = refused.get(episodeId)
    return reason ? (FAILED_STATES[reason] ?? FAILED_STATES.other) : none
  }

  /** Takes up what native code reports, unless it is from before what it last reported. */
  function take(state: NativeDownloadsEvent) {
    if (!binding || state.binding !== binding || state.version < latest) return
    if ('progress' in state) {
      if (latest < state.since) {
        // A new page or missed event needs the complete set before it can
        // interpret byte counts. Never let progress hide a late completion.
        if (!missed || missed.version < state.version) missed = state
        if (!reading) void refresh(false)
        return
      }
      latest = state.version
      const moved: string[] = []
      for (const { id, bytes, total } of state.progress) {
        const file = reported.get(id)
        if (file?.state.status !== 'downloading') continue
        if (file.state.bytes === bytes && file.state.total === (total ?? null)) continue
        file.state = { status: 'downloading', bytes, total: total ?? null }
        moved.push(id)
      }
      if (moved.length) changed(moved)
      return
    }
    const before = reported
    latest = state.version
    settled = state.settled
    reported = new Map()
    for (const download of state.downloads) {
      const { episode, url } = download
      const nextState = stateOf(download)
      const prev = before.get(episode.id)?.state
      reported.set(episode.id, { episode, url, state: prev && sameDownloadState(prev, nextState) ? prev : nextState })
    }
    changed()
    if (canStart() && device.isOnline()) {
      for (const { episode, status, bytes, startAgain } of state.downloads) {
        if (status !== 'interrupted' || before.get(episode.id)?.state.status !== 'downloading') continue
        const most = furthest.get(episode.id) ?? 0
        if (!startAgain && bytes <= most) continue
        furthest.set(episode.id, Math.max(bytes, most))
        resume(episode)
      }
    }
    resumeOnceSettled()
  }

  const canStart = () => watching && document.visibilityState === 'visible'

  function refresh(opening = true) {
    if (!binding) return Promise.resolve()
    const request = native.read({ binding }).then(
      (state) => {
        if (!binding) return
        readingFails = false
        // Only now: what was reported before may have been settled for the last time that the app was opened.
        if (opening) toResume = true
        take(state)
        // It may have been out of date, and then nothing was done with it.
        resumeOnceSettled()
      },
      (error: unknown) => {
        if (!binding) return
        if (!readingFails) log.record(`downloads not read: ${refusal(error)}`)
        readingFails = true
      },
    ).finally(() => {
      if (reading !== request) return
      reading = undefined
      const update = missed
      missed = undefined
      if (!binding || !update || update.version <= latest || readingFails) return
      if (update.since <= latest) take(update)
      else if (opening) void refresh(false)
    })
    reading = request
    return request
  }

  /** A download resumed before iOS has reported on it could be fetched again for nothing, or lose what iOS kept. */
  function resumeOnceSettled() {
    if (!toResume || !settled || !canStart()) return
    toResume = false
    for (const { episode, state } of reported.values()) if (state.status === 'interrupted') resume(episode)
  }

  /** Not if it is being removed: asked for then, it would be downloaded afresh, and only the listener asks for that. */
  function resume(episode: Episode) {
    if (!removing.has(episode.id)) download(episode)
  }

  function download(episode: Episode) {
    if (!binding) return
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
        binding,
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
          if (!binding) return
          const reason = refusal(error)
          log.record(`download not started: ${reason} episode=${id}`)
          refused.set(id, reason === 'NO_SPACE' ? 'noSpace' : 'other')
        },
      )
      .finally(changed)
  }

  function remove(episodeId: string): Promise<void> {
    if (!binding) return Promise.resolve()
    const already = removing.get(episodeId)
    if (already) return already
    const done = native
      .remove({ binding, episodeId })
      .then(take, (error: unknown) => {
        if (binding) log.record(`download not removed: ${refusal(error)} episode=${episodeId}`)
      })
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

  const downloads: Downloads = {
    get,
    localCopy: (episodeId) => (removing.has(episodeId) ? null : (reported.get(episodeId)?.url ?? null)),
    download,
    list() {
      const files = new Map(reported)
      for (const [id, item] of starting) if (!files.has(id)) files.set(id, item)
      return [...files].flatMap(([episodeId, { episode }]) => {
        const state = get(episodeId)
        return isStored(state) ? [{ episodeId, episode, state }] : []
      })
    },
    remove,
    async removePodcast(podcastId) {
      await copiesKnown
      const all = [...reported.values(), ...starting.values()].map(({ episode }) => episode)
      const ids = all.filter((episode) => episode.podcastId === podcastId).map(({ id }) => id)
      await Promise.all(ids.map(remove))
    },

    watchDevice() {
      watching = true
      resumeOnceSettled()
      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') void refresh()
      }
      document.addEventListener('visibilitychange', onVisibilityChange)
      const stopWatching = device.watchConnectivity(() => {
        if (!device.isOnline()) return
        toResume = true
        resumeOnceSettled()
      })
      return () => {
        watching = false
        document.removeEventListener('visibilitychange', onVisibilityChange)
        stopWatching()
      }
    },

    subscribe(listener, id) {
      const group = id === undefined ? listeners : (rows.get(id) ?? new Set<() => void>())
      if (id !== undefined) rows.set(id, group)
      group.add(listener)
      return () => {
        group.delete(listener)
        if (id !== undefined && !group.size) rows.delete(id)
      }
    },
    getVersion: () => version,
    subscribeFiles(listener) {
      files.add(listener)
      return () => void files.delete(listener)
    },
    getFilesVersion: () => filesVersion,
  }

  return {
    get owner() { return owner },
    get copiesKnown() { return copiesKnown },
    refreshCopies() { copiesKnown = refresh() },
    bind(listener: string, id: string) {
      owner = listener
      binding = id
      stop = native.onState(take)
      copiesKnown = refresh()
    },
    close() {
      binding = undefined
      stop()
      reported.clear()
      starting.clear()
      refused.clear()
      changed()
    },
    open() {
      refused.clear()
      return downloads
    },
  }
}

const FAILED_STATES: Record<DownloadFailure, DownloadState> = {
  unavailable: { status: 'failed', reason: 'unavailable' },
  noSpace: { status: 'failed', reason: 'noSpace' },
  other: { status: 'failed', reason: 'other' },
}

const LOST_STATE: DownloadState = { status: 'lost' }

function sameDownloadState(a: DownloadState, b: DownloadState): boolean {
  if (a === b) return true
  if (a.status !== b.status) return false
  switch (a.status) {
    case 'none':
    case 'lost':
      return true
    case 'downloaded':
      return a.bytes === (b as typeof a).bytes && a.adFree === (b as typeof a).adFree
    case 'failed':
      return a.reason === (b as typeof a).reason
    case 'interrupted':
      return a.unavailable === (b as typeof a).unavailable && a.bytes === (b as typeof a).bytes && a.total === (b as typeof a).total
    case 'downloading':
      return a.bytes === (b as typeof a).bytes && a.total === (b as typeof a).total
  }
}

function stateOf({ status, bytes, total, adFree, url, reason = 'other' }: NativeDownload): DownloadState {
  if (status === 'downloaded') return { status, bytes, ...(adFree === true && url && { adFree }) }
  if (status === 'lost') return LOST_STATE
  if (status === 'failed') return FAILED_STATES[reason] ?? FAILED_STATES.other
  if (status === 'interrupted' && reason === 'unavailable') return { status, bytes, total: total ?? null, unavailable: true }
  return { status, bytes, total: total ?? null }
}
