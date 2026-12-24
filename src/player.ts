import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Player, PlayerApp, PlayerState } from './services'

/**
 * Connects the app to its player for the life of the calling component.
 * `app` is taken once, so later values are ignored.
 *
 * Only Now Playing draws the live position. Other screens use saved listening
 * state for progress, so a native clock tick needn't redraw an episode list.
 * Opening Now Playing reads the current position immediately.
 */
export function usePlayer(player: Player, app: PlayerApp) {
  const [firstApp] = useState(app)
  const snapshots = useMemo(() => playerSnapshots(player), [player])
  const state = useSyncExternalStore(player.subscribe, snapshots.controls)
  useEffect(() => player.connect(firstApp), [player, firstApp])
  return { state, position: snapshots.position }
}

/** Only the seek bar needs every tick. Hold its last position while the page is hidden. */
function playerSnapshots(player: Player) {
  let controls = player.getState()
  let position = controls.episode || controls.book ? controls.position : 0
  return {
    controls() {
      const current = player.getState()
      if (current !== controls && !onlyPositionMoved(controls, current)) {
        controls = current
        position = current.episode || current.book ? current.position : 0
      }
      return controls
    },
    position() {
      const current = player.getState()
      if ((current.episode || current.book) && document.visibilityState !== 'hidden') position = current.position
      return position
    },
  }
}

/** Whether nothing differs between the two states but how far the same episode has played. */
function onlyPositionMoved(from: PlayerState, to: PlayerState): boolean {
  if ((!from.episode && !from.book) || (!to.episode && !to.book)) return false
  return (
    from.episode === to.episode &&
    from.book === to.book &&
    from.mode.kind === to.mode.kind &&
    from.mode.next === to.mode.next &&
    (from.mode.kind !== 'sequence' || (to.mode.kind === 'sequence' && from.mode.caughtUp === to.mode.caughtUp)) &&
    from.playing === to.playing &&
    from.loading === to.loading &&
    from.duration === to.duration &&
    from.failed === to.failed &&
    from.undoSkip === to.undoSkip &&
    from.offerPublisher === to.offerPublisher &&
    from.bookProblem === to.bookProblem &&
    from.bookFinished === to.bookFinished &&
    from.speed === to.speed &&
    from.skip === to.skip &&
    from.voiceBoost === to.voiceBoost &&
    from.smartSpeed === to.smartSpeed &&
    from.embeddedChapters === to.embeddedChapters
  )
}
