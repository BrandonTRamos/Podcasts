import { useLayoutEffect, useState } from 'react'
import { type ScreenSnapshot, type ScreenTransition, screenTransition } from './motion'
import type { LeftOffsets } from './ScreenStage'
import { BACK_LABELS, type Screen, tabOf } from './screens'

/** How the screen now showing took the place of the one before: which way it moves in, and whether it opens where it was left. */
export function useScreenChange(screen: Screen, showingNowPlaying: boolean) {
  /** The next screen to show is one the listener is going back to, rather than opening. */
  const [goBack, setGoBack] = useState(false)
  // In memory only, as the app keeps the Latest filter: a launch starts afresh, and signing out forgets both.
  const [leftAt] = useState<LeftOffsets>(() => new Map())

  const screenKey = showingNowPlaying
    ? 'now-playing'
    : screen.name === 'podcast'
      ? `podcast:${screen.podcastId}`
      : screen.name === 'preview'
        ? `preview:${screen.podcast.feedUrl}`
        : screen.name === 'episode'
          ? `episode:${screen.episode.id}`
          : screen.name

  const snapshot: ScreenSnapshot = {
    nowPlayingOpen: showingNowPlaying,
    screenName: screen.name,
    tab: tabOf(screen),
    fromNowPlaying: screen.name === 'episode' ? screen.fromNowPlaying : undefined,
  }
  const [nav, setNav] = useState<{
    key: string
    screen: Screen
    snapshot: ScreenSnapshot
    transition: ScreenTransition
    returning: boolean
  }>({
    key: screenKey,
    screen,
    snapshot,
    transition: 'none',
    returning: false,
  })
  if (screenKey !== nav.key) {
    // Now playing also closes by itself, when nothing is left to play.
    const closedNowPlaying = nav.snapshot.nowPlayingOpen && !showingNowPlaying && nav.screen === screen
    setNav({
      key: screenKey,
      screen,
      snapshot,
      transition: screenTransition(nav.snapshot, snapshot),
      returning: goBack || closedNowPlaying,
    })
    setGoBack(false)
  }
  useLayoutEffect(() => {
    // A tab's own screen, or Settings, has none under it to go back to.
    if (Object.hasOwn(BACK_LABELS, screenKey)) leftAt.clear()
  }, [screenKey, leftAt])

  return {
    screenKey,
    transition: nav.transition,
    returning: nav.returning,
    leftAt,
    /** Says that the next screen is gone back to. */
    goingBack: () => setGoBack(true),
  }
}
