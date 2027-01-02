import { useCallback, useMemo, useRef, useState } from 'react'
import type { LibraryView } from './LibraryScreen'
import {
  type EpisodePreview, type History, labelOf, opened, type OpenedScreen, type PodcastChoices, podcastScreen,
  replaced, rootOf, type Screen, startAt, topOf, withoutPodcasts,
} from './screenHistory'
import { storedView, useKeptView } from './screens'
import { type DeviceStorage, type DirectoryPodcast, type Episode, type Player, type PlayerState, previewPodcastId } from './services'
import type { Tab } from './TabBar'
import { useScreenChange } from './useScreenChange'

type NowPlayingOpen = boolean | 'book'

interface Navigation {
  history: History
  /** Now playing takes the place of the current screen; closing it goes back there. */
  nowPlaying: NowPlayingOpen
  move: 'open' | 'back' | 'tab'
}

// Only native audio can restore a book. Keep no book metadata in the screen snapshot.
function shows(nowPlaying: NowPlayingOpen, { episode, book }: Pick<PlayerState, 'episode' | 'book'>) {
  return nowPlaying === 'book' ? !!book : nowPlaying && !!(episode || book)
}

const scrollToTop = () => {
  if (window.scrollY !== 0) window.scrollTo(0, 0)
}

/**
 * Owns where the listener is: the history of screens opened from a tab, and
 * whether now playing covers it. The actions keep their identity.
 */
export function useNavigation({ storage, player, playerState, podcastTitle }: {
  storage: DeviceStorage
  player: Player
  playerState: Pick<PlayerState, 'episode' | 'book'>
  podcastTitle: (podcastId: string) => string | undefined
}) {
  // iOS closes an app left in the background whenever it likes, and loads it
  // afresh when the listener comes back: it then opens where they were.
  const [restored] = useState(() => storedView(storage))
  const [nav, setNav] = useState<Navigation>(() => ({
    history: restored?.history ?? startAt('latest'),
    nowPlaying: restored?.nowPlayingOpen && restored.bookLoaded ? 'book' : restored?.nowPlayingOpen ?? false,
    move: 'open',
  }))
  // Here rather than on the library, so the library opens on the same view on coming back to it.
  const [libraryView, setLibraryView] = useState<LibraryView>(restored?.libraryView ?? 'podcasts')
  // Actions may follow one another before the next render, or arrive late.
  const latest = useRef(nav)

  const actions = useMemo(() => {
    const change = (next: Partial<Navigation>) => {
      latest.current = { ...latest.current, ...next }
      setNav(latest.current)
    }
    const loaded = () => shows(true, player.getState())

    /** Opens a screen over this one. From now playing, going back reopens now playing. */
    function open(screen: OpenedScreen) {
      const { history, nowPlaying } = latest.current
      const next = opened(history, screen, shows(nowPlaying, player.getState()))
      if (next.move !== 'top') return change({ history: next.history, nowPlaying: false, move: next.move })
      // Already showing, it is no new screen, to start at its top by itself.
      change({ history: next.history, nowPlaying: false, move: 'open' })
      scrollToTop()
    }

    return {
      open,
      openPodcast: (podcastId: string) => open(podcastScreen(podcastId)),
      openPreview: (podcast: DirectoryPodcast) => open({ name: 'preview', podcast }),
      openEpisode: (episode: Episode, preview?: EpisodePreview) =>
        open(preview ? { name: 'episode', episode, preview } : { name: 'episode', episode }),
      openSettings: () => open({ name: 'settings' }),
      /** Starts a new history at the tab. */
      openTab(tab: Tab) {
        const { history, nowPlaying } = latest.current
        const there = history.length === 1 && rootOf(history) === tab && !shows(nowPlaying, player.getState())
        if (there) scrollToTop()
        change({ history: there ? history : startAt(tab), nowPlaying: false, move: 'tab' })
      },
      /** Goes back to where the top screen was opened from. */
      goBack() {
        const { history } = latest.current
        if (history.length === 1) return
        change({
          history: history.slice(0, -1),
          nowPlaying: topOf(history).fromNowPlaying && loaded(),
          move: 'back',
        })
      },
      openNowPlaying: () => change({ nowPlaying: true, move: 'open' }),
      openBookNowPlaying: () => change({ nowPlaying: 'book', move: 'open' }),
      closeNowPlaying: () => change({ nowPlaying: false, move: 'back' }),
      /** Changes what the top screen holds, such as a podcast's choices. */
      update(edit: (screen: OpenedScreen) => OpenedScreen) {
        const { history } = latest.current
        if (history.length === 1) return
        const top = topOf(history)
        change({ history: [...history.slice(0, -1), { ...top, screen: edit(top.screen as OpenedScreen) }] })
      },
      /** Puts the podcast in the place of its preview. */
      subscribed(feedUrl: string, podcastId: string) {
        const isPreview = (screen: Screen) => screen.name === 'preview' && screen.podcast.feedUrl === feedUrl
        change({ history: replaced(latest.current.history, isPreview, () => podcastScreen(podcastId)), move: 'open' })
      },
      /** Drops every screen about the podcast, and about the previews it was subscribed from. */
      forgetPodcast(podcastId: string, feedUrls: readonly string[] = []) {
        const { history } = latest.current
        const kept = withoutPodcasts(history, new Set([podcastId, ...feedUrls.map(previewPodcastId)]))
        if (kept !== history) change({ history: kept, move: 'back' })
      },
    }
  }, [player])

  const choose = useCallback(
    (choices: Partial<PodcastChoices>) =>
      actions.update((screen) => (screen.name === 'podcast' ? { ...screen, ...choices } : screen)),
    [actions],
  )

  const { history } = nav
  const top = topOf(history)
  const under = history.at(-2)
  const showingNowPlaying = shows(nav.nowPlaying, playerState)
  useKeptView({ history, nowPlayingOpen: showingNowPlaying, libraryView }, storage, player)
  const stage = useScreenChange(history, showingNowPlaying, nav.move)

  const backLabel = !under
    ? ''
    : top.fromNowPlaying && shows(true, playerState)
      ? 'Now Playing'
      : labelOf(under.screen, { libraryView, podcastTitle, above: top.screen })

  return {
    ...actions,
    restored,
    /** The screen on top of the history, even while now playing covers it. */
    screen: top.screen,
    /** The tab the history starts at. */
    tab: rootOf(history),
    /** Whether the tab's own screen is on top, with nothing to go back to. */
    atRoot: !under,
    /** For the top screen's Back button. */
    back: { backLabel, onBack: actions.goBack },
    showingNowPlaying,
    libraryView,
    setLibraryView,
    /** Changes the choices of the podcast on top. */
    choose,
    stage,
  }
}
