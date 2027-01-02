import { useEffect, useRef } from 'react'
import type { LibraryView } from './LibraryScreen'
import { hasStrings, readJson, writeJson } from './localCopy'
import {
  entry, type History, isKeptEpisode, isTab, keptHistory, keptPodcastView, podcastScreen, restoredHistory, startAt,
} from './screenHistory'
import { type DeviceStorage, isPreviewEpisode, type Player } from './services'

/** Where the screens the listener was on are kept while the app is hidden, for a launch that follows. */
const VIEW_KEY = 'view'

/** Which screens the listener is on. */
export interface View {
  history: History
  nowPlayingOpen: boolean
  bookLoaded?: boolean
  libraryView: LibraryView
}

/** The history that leads where a screen kept by an earlier version, before histories, used to. */
function earlierHistory(value: unknown, podcastView: unknown): History | undefined {
  if (!hasStrings(value, 'name')) return undefined
  const { name, from } = value
  if (name === 'episode') {
    const { episode, fromNowPlaying } = value
    if (!isKeptEpisode(episode) || typeof fromNowPlaying !== 'boolean' || !hasStrings(from, 'name') || from.name === 'episode') {
      return undefined
    }
    const under = earlierHistory(from, podcastView)
    return under && [...under, entry({ name: 'episode', episode }, fromNowPlaying)]
  }
  if (name === 'podcast') {
    if (!hasStrings(value, 'podcastId') || (from !== undefined && from !== 'library' && from !== 'search')) return undefined
    return [...startAt(from ?? 'library'), entry(podcastScreen(value.podcastId, { view: keptPodcastView(podcastView) }))]
  }
  // Settings belonged to no tab then.
  if (name === 'settings') return [...startAt('latest'), entry({ name: 'settings' })]
  return isTab(name) ? startAt(name) : undefined
}

/**
 * The screens the listener was on when the app was last hidden, if it never
 * showed again: iOS closed it in the background, and this launch is the
 * listener coming back to it.
 */
export function storedView(storage: DeviceStorage): View | undefined {
  const view = readJson<Record<string, unknown>>(storage, VIEW_KEY)
  if (typeof view !== 'object' || view === null) return undefined
  const history = 'history' in view ? restoredHistory(view.history) : earlierHistory(view.screen, view.podcastView)
  if (!history) return undefined
  return {
    history,
    nowPlayingOpen: view.nowPlayingOpen === true,
    bookLoaded: view.bookLoaded === true,
    libraryView: view.libraryView === 'inProgress' || view.libraryView === 'audiobooks' ? view.libraryView : 'podcasts',
  }
}

/** Pull down on a podcast or a main tab except Search, which manages its own results. */
export const PULL_TO_REFRESH: ReadonlySet<string> = new Set(['library', 'latest', 'queue', 'downloads', 'podcast'])

/**
 * Keeps the screens the listener is on for a launch that follows, for
 * `storedView`. Kept only while the app is hidden: one closed in plain sight
 * was closed by the listener, and opens on Latest. Nothing of a preview is kept.
 */
export function useKeptView(current: View, storage: DeviceStorage, player: Player) {
  const view = useRef(current)
  useEffect(() => {
    view.current = current
  })
  useEffect(() => {
    const keepWhileHidden = () => {
      if (document.visibilityState === 'hidden') {
        const { book, episode } = player.getState()
        const { history, nowPlayingOpen } = view.current
        writeJson(storage, VIEW_KEY, {
          ...view.current,
          history: keptHistory(history),
          nowPlayingOpen: nowPlayingOpen && !(episode && isPreviewEpisode(episode)),
          ...(book ? { bookLoaded: true } : {}),
        })
      } else storage.remove(VIEW_KEY)
    }
    // Showing now, so what an earlier launch kept has served.
    keepWhileHidden()
    document.addEventListener('visibilitychange', keepWhileHidden)
    return () => document.removeEventListener('visibilitychange', keepWhileHidden)
  }, [storage, player])
}
