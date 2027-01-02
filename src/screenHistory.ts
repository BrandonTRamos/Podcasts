import type { LibraryView } from './LibraryScreen'
import { hasStrings } from './localCopy'
import type { PodcastView } from './PodcastScreen'
import type { PreviewEpisodeContext } from './previewSession'
import { type DirectoryPodcast, type Episode, isPreviewPodcast, previewPodcastId } from './services'
import type { Tab } from './TabBar'

// The screens the listener has opened, one over another, and the rules for
// moving among them. The first entry is always a tab's screen.

/** What the listener has chosen on one visit to a podcast's screen. */
export interface PodcastChoices {
  view: PodcastView
  search: string
  unplayedOnly: boolean
}

export type EpisodePreview = PreviewEpisodeContext & { showNotes: string | null }

/** A tab's own screen, where every history starts. */
export type TabScreen = { name: Tab }

/**
 * A screen opened over another. A new one needs its type here and its entry
 * in `KINDS`, then a branch that draws it in `SignedInApp`.
 */
export type OpenedScreen =
  | ({ name: 'podcast'; podcastId: string } & PodcastChoices)
  | { name: 'preview'; podcast: DirectoryPodcast }
  | {
      name: 'episode'
      episode: Episode
      /** Present for a preview episode: carries its in-memory show notes and podcast metadata. */
      preview?: EpisodePreview
    }
  | { name: 'settings' }

export type Screen = TabScreen | OpenedScreen

/** One visit to a screen. */
export interface HistoryEntry {
  /** Tells this visit from every other, even to the same screen. */
  key: string
  screen: Screen
  /** Opened from now playing, which going back reopens over the screen beneath. */
  fromNowPlaying: boolean
}

export type History = readonly HistoryEntry[]

/** The most entries kept, the tab's among them. */
const LIMIT = 10

const TAB_LABELS: Record<Tab, string> = {
  latest: 'Latest',
  library: 'Library',
  queue: 'Queue',
  search: 'Search',
  downloads: 'Downloads',
}

export const isTab = (name: unknown): name is Tab => typeof name === 'string' && Object.hasOwn(TAB_LABELS, name)

export const podcastScreen = (podcastId: string, choices: Partial<PodcastChoices> = {}): Extract<OpenedScreen, { name: 'podcast' }> => ({
  name: 'podcast', podcastId, view: 'episodes', search: '', unplayedOnly: false, ...choices,
})

/** What naming a screen may need to know. */
export interface Naming {
  libraryView: LibraryView
  podcastTitle: (podcastId: string) => string | undefined
  /** The screen above the one named. */
  above: Screen
}

interface Kind<S extends OpenedScreen> {
  /** Tells apart screens of this kind. Without it, there is one such screen. */
  id?: (screen: S) => string
  /** What Back calls this screen when it leads here. */
  label: (screen: S, naming: Naming) => string
  /** The podcast it is about, whose entries go on unsubscribing. */
  podcastOf?: (screen: S) => string
  /** Whether it holds a preview, which is never kept on the device. */
  isPreview?: (screen: S) => boolean
  /** Opened again from now playing while on top, it starts over and leads back to now playing. */
  reopensFromNowPlaying?: boolean
  /** Reads it back from what was kept. Without it, it is never kept. */
  restore?: (kept: Record<string, unknown>) => S | undefined
}

type KindOf<N extends OpenedScreen['name']> = Kind<Extract<OpenedScreen, { name: N }>>

export function isKeptEpisode(value: unknown): value is Episode {
  return hasStrings(value, 'id', 'podcastId', 'title', 'enclosureUrl') && !isPreviewPodcast(value.podcastId)
}

export const keptPodcastView = (value: unknown): PodcastView => (value === 'recentlyAdded' ? 'recentlyAdded' : 'episodes')

const KINDS: { [N in OpenedScreen['name']]: KindOf<N> } = {
  podcast: {
    id: ({ podcastId }) => podcastId,
    label: ({ podcastId }, { podcastTitle }) => podcastTitle(podcastId) ?? 'Podcast',
    podcastOf: ({ podcastId }) => podcastId,
    restore: (kept) => hasStrings(kept, 'podcastId') && !isPreviewPodcast(kept.podcastId)
      ? podcastScreen(kept.podcastId, {
          view: keptPodcastView(kept.view),
          search: typeof kept.search === 'string' ? kept.search : '',
          unplayedOnly: kept.unplayedOnly === true,
        })
      : undefined,
  },
  preview: {
    id: ({ podcast }) => podcast.feedUrl,
    // An episode of it carries the title its feed gave.
    label: ({ podcast }, { above }) =>
      (above.name === 'episode' && above.episode.podcastId === previewPodcastId(podcast.feedUrl) && above.preview?.podcastTitle) ||
      podcast.title,
    podcastOf: ({ podcast }) => previewPodcastId(podcast.feedUrl),
    isPreview: () => true,
  },
  episode: {
    id: ({ episode }) => episode.id,
    label: () => 'Episode',
    podcastOf: ({ episode }) => episode.podcastId,
    isPreview: ({ episode, preview }) => preview !== undefined || isPreviewPodcast(episode.podcastId),
    reopensFromNowPlaying: true,
    restore: ({ episode }) => (isKeptEpisode(episode) ? { name: 'episode', episode } : undefined),
  },
  settings: {
    label: () => 'Settings',
    restore: () => ({ name: 'settings' }),
  },
}

const kindOf = (screen: OpenedScreen) => KINDS[screen.name] as Kind<OpenedScreen>
const isTabScreen = (screen: Screen): screen is TabScreen => isTab(screen.name)

function identity(screen: Screen): string {
  if (isTabScreen(screen)) return screen.name
  const id = kindOf(screen).id?.(screen)
  return id === undefined ? screen.name : `${screen.name}:${id}`
}

const same = (a: HistoryEntry | undefined, b: Screen) => a !== undefined && identity(a.screen) === identity(b)

let visits = 0
export function entry(screen: Screen, fromNowPlaying = false): HistoryEntry {
  return { key: `${identity(screen)}#${++visits}`, screen, fromNowPlaying }
}

export const startAt = (tab: Tab): History => [entry({ name: tab })]
export const topOf = (history: History) => history[history.length - 1]
export const rootOf = (history: History) => history[0].screen.name as Tab

function limited(history: History): History {
  return history.length <= LIMIT ? history : [history[0], ...history.slice(history.length - LIMIT + 1)]
}

/** Neighbours that are the same screen become one, the lower. */
function joined(history: History): History {
  const kept: HistoryEntry[] = []
  for (const each of history) if (!same(kept.at(-1), each.screen)) kept.push(each)
  return kept
}

export type Move = 'open' | 'back' | 'top'

/** Where opening `screen` leads. The screen on top is shown from its top, and the one directly underneath is gone back to. */
export function opened(history: History, screen: OpenedScreen, fromNowPlaying: boolean): { history: History; move: Move } {
  const top = topOf(history)
  if (same(top, screen)) {
    if (fromNowPlaying && kindOf(screen).reopensFromNowPlaying) {
      return { history: [...history.slice(0, -1), entry(screen, true)], move: 'open' }
    }
    return { history, move: 'top' }
  }
  if (same(history.at(-2), screen)) return { history: history.slice(0, -1), move: 'back' }
  return { history: limited([...history, entry(screen, fromNowPlaying)]), move: 'open' }
}

/** Puts `screen` in the place of every entry that `matches`, keeping where each leads back to. */
export function replaced(history: History, matches: (screen: Screen) => boolean, screen: () => OpenedScreen): History {
  return joined(history.map((each) => (matches(each.screen) ? entry(screen(), each.fromNowPlaying) : each)))
}

/** Drops every entry about any of these podcasts. */
export function withoutPodcasts(history: History, podcastIds: ReadonlySet<string>): History {
  const kept = history.filter(({ screen }) => {
    const id = isTabScreen(screen) ? undefined : kindOf(screen).podcastOf?.(screen)
    return id === undefined || !podcastIds.has(id)
  })
  return kept.length === history.length ? history : joined(kept)
}

/** What Back calls `screen`. */
export function labelOf(screen: Screen, naming: Naming): string {
  if (!isTabScreen(screen)) return kindOf(screen).label(screen, naming)
  return screen.name === 'library' && naming.libraryView === 'inProgress' ? 'In Progress' : TAB_LABELS[screen.name]
}

/** The history as it may be kept on the device: one holding a preview becomes Search. */
export function keptHistory(history: History): object[] {
  if (history.some(({ screen }) => !isTabScreen(screen) && kindOf(screen).isPreview?.(screen))) return [{ name: 'search' }]
  return history
    .filter(({ screen }) => isTabScreen(screen) || kindOf(screen).restore)
    .map(({ screen, fromNowPlaying }) => (fromNowPlaying ? { ...screen, fromNowPlaying } : screen))
}

/** A history read back, or undefined if it makes no sense. */
export function restoredHistory(kept: unknown): History | undefined {
  if (!Array.isArray(kept) || !hasStrings(kept[0], 'name') || !isTab(kept[0].name)) return undefined
  const history = [...startAt(kept[0].name)]
  for (const each of kept.slice(1) as unknown[]) {
    if (!hasStrings(each, 'name') || !Object.hasOwn(KINDS, each.name)) return undefined
    const kind = KINDS[each.name as OpenedScreen['name']] as Kind<OpenedScreen>
    if (each.name === 'preview' ||
      (each.name === 'episode' && hasStrings(each.episode, 'podcastId') && isPreviewPodcast(each.episode.podcastId))) {
      return startAt('search')
    }
    if (!kind.restore) return undefined
    const screen = kind.restore(each)
    if (!screen) return undefined
    history.push(entry(screen, each.fromNowPlaying === true))
  }
  return limited(history)
}
