import { useLayoutEffect, useState } from 'react'
import { type ScreenSnapshot, type ScreenTransition, screenTransition } from './motion'
import { type History, rootOf, topOf } from './screenHistory'
import type { LeftOffsets } from './ScreenStage'

/** How the screen now showing took the place of the one before: which way it moves in, and whether it opens where it was left. */
export function useScreenChange(history: History, showingNowPlaying: boolean, move: 'open' | 'back' | 'tab') {
  // In memory only, as the app keeps the Latest filter: a launch starts afresh, and signing out forgets both.
  const [leftAt] = useState<LeftOffsets>(() => new Map())

  const top = topOf(history)
  const screenKey = showingNowPlaying ? 'now-playing' : top.key
  const snapshot: ScreenSnapshot = {
    nowPlayingOpen: showingNowPlaying,
    screenName: top.screen.name,
    tab: rootOf(history),
    fromNowPlaying: top.fromNowPlaying,
    move,
  }
  const [nav, setNav] = useState<{
    key: string
    entry: string
    snapshot: ScreenSnapshot
    transition: ScreenTransition
    returning: boolean
  }>({
    key: screenKey,
    entry: top.key,
    snapshot,
    transition: 'none',
    returning: false,
  })
  if (screenKey !== nav.key) {
    // Now playing also closes by itself, when nothing is left to play.
    const closedNowPlaying = nav.snapshot.nowPlayingOpen && !showingNowPlaying && nav.entry === top.key
    setNav({
      key: screenKey,
      entry: top.key,
      snapshot,
      transition: screenTransition(nav.snapshot, closedNowPlaying ? { ...snapshot, move: 'back' } : snapshot),
      returning: move === 'back' || closedNowPlaying,
    })
  }
  useLayoutEffect(() => {
    if (history.length === 1 && !showingNowPlaying) leftAt.clear()
  }, [history, showingNowPlaying, leftAt])

  return { screenKey, transition: nav.transition, returning: nav.returning, leftAt }
}
