import { useEffect, useRef } from 'react'
import type { LibraryView } from './LibraryScreen'
import { hasStrings, readJson, writeJson } from './localCopy'
import type { PodcastView } from './PodcastScreen'
import { type PreviewEpisodeContext, sanitiseViewForStorage } from './previewSession'
import { type DeviceStorage, type DirectoryPodcast, type Episode, isPreviewPodcast, type Player } from './services'
import type { Tab } from './TabBar'

/** Where the screens the listener was on are kept while the app is hidden, for a launch that follows. */
const VIEW_KEY = 'view'

/** Which screens the listener is on. */
export interface View {
  screen: Screen
  nowPlayingOpen: boolean
  bookLoaded?: boolean
  libraryView: LibraryView
  podcastView: PodcastView
}

function isMainScreen(value: unknown): value is MainScreen {
  if (!hasStrings(value, 'name')) return false
  const { name, from } = value
  if (name === 'podcast') {
    return hasStrings(value, 'podcastId') && (from === undefined || from === 'library' || from === 'search')
  }
  return hasNoneUnder(name)
}

/** A tab's own screen, or Settings: none is under it to go back to. */
export function hasNoneUnder(name: string): boolean {
  return Object.hasOwn(BACK_LABELS, name)
}

function isScreen(value: unknown): value is Screen {
  if (!hasStrings(value, 'name') || value.name !== 'episode') return isMainScreen(value)
  const { episode, from, fromNowPlaying } = value
  return (
    hasStrings(episode, 'id', 'podcastId', 'title', 'enclosureUrl') &&
    !isPreviewPodcast(episode.podcastId) &&
    isMainScreen(from) &&
    typeof fromNowPlaying === 'boolean'
  )
}

/**
 * The screens the listener was on when the app was last hidden, if it never
 * showed again: iOS closed it in the background, and this launch is the
 * listener coming back to it.
 */
export function storedView(storage: DeviceStorage): View | undefined {
  const view = readJson<Partial<View>>(storage, VIEW_KEY)
  if (typeof view !== 'object' || view === null || !isScreen(view.screen)) return undefined
  return {
    screen: view.screen,
    nowPlayingOpen: view.nowPlayingOpen === true,
    bookLoaded: view.bookLoaded === true,
    libraryView: view.libraryView === 'inProgress' || view.libraryView === 'audiobooks' ? view.libraryView : 'podcasts',
    podcastView: view.podcastView === 'recentlyAdded' ? 'recentlyAdded' : 'episodes',
  }
}

/** The screen each tab opens. */
export const tabScreens: Record<Tab, Screen> = {
  library: { name: 'library' },
  latest: { name: 'latest' },
  queue: { name: 'queue' },
  downloads: { name: 'downloads' },
  search: { name: 'search' },
}

/** The screens that pulling down from the top refreshes: those a tab opens, but search, whose results are its own. */
export const PULL_TO_REFRESH: ReadonlySet<Screen['name']> = new Set(['library', 'latest', 'queue', 'downloads'])

/** A screen a tab or another screen leads to; an episode's own screen is opened over one of these. */
export type MainScreen =
  | { name: 'podcast'; podcastId: string; from?: 'library' | 'search' }
  | { name: 'preview'; podcast: DirectoryPodcast }
  | { name: Tab | 'settings' }

/** What an episode's back button calls the screen it returns to; a podcast or preview goes by its title. The library lists episodes in progress. */
export const BACK_LABELS: Record<Exclude<MainScreen['name'], 'podcast' | 'preview'>, string> = {
  latest: 'Latest episodes',
  library: 'In Progress',
  queue: 'Queue',
  search: 'Search',
  downloads: 'Downloads',
  settings: 'Settings',
}

export type EpisodePreview = PreviewEpisodeContext & { showNotes: string | null }

export type Screen =
  | MainScreen
  /**
   * One episode, with its show notes. Going back returns to the screen it was
   * opened from or, opened from now playing, to now playing over that screen.
   */
  | {
      name: 'episode'
      episode: Episode
      from: MainScreen
      fromNowPlaying: boolean
      /** Present for a preview episode: carries its in-memory show notes and podcast metadata. */
      preview?: EpisodePreview
    }

/** The screen this one was opened over, for an episode's; any other is its own. */
export function screenUnder(screen: Screen): MainScreen {
  return screen.name === 'episode' ? screen.from : screen
}

/**
 * The tab the current screen belongs to: a podcast belongs to Library (or
 * Search when opened from there), and an episode is where it was opened from.
 * Settings, opened from the top, is in none.
 */
export function tabOf(screen: Screen): Tab | null {
  const under = screenUnder(screen)
  return under.name === 'settings'
    ? null
    : under.name === 'preview'
      ? 'search'
      : under.name === 'podcast'
        ? under.from === 'search'
          ? 'search'
          : 'library'
        : under.name
}

/**
 * Keeps the screens the listener is on for a launch that follows, for
 * `storedView`. Kept only while the app is hidden: one closed in plain sight
 * was closed by the listener, and opens on Latest.
 */
export function useKeptView({ screen, nowPlayingOpen, libraryView, podcastView }: View, storage: DeviceStorage, player: Player) {
  const view = useRef<View>({ screen, nowPlayingOpen, libraryView, podcastView })
  useEffect(() => {
    view.current = { screen, nowPlayingOpen, libraryView, podcastView }
  }, [screen, nowPlayingOpen, libraryView, podcastView])
  useEffect(() => {
    const keepWhileHidden = () => {
      if (document.visibilityState === 'hidden') {
        const { book, episode } = player.getState()
        const snapshot = book ? { ...view.current, bookLoaded: true } : view.current
        writeJson(storage, VIEW_KEY, sanitiseViewForStorage(snapshot, episode, { name: 'search' }))
      } else storage.remove(VIEW_KEY)
    }
    // Showing now, so what an earlier launch kept has served.
    keepWhileHidden()
    document.addEventListener('visibilitychange', keepWhileHidden)
    return () => document.removeEventListener('visibilitychange', keepWhileHidden)
  }, [storage, player])
}
