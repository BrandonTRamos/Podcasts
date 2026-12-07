import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Player, PlayerApp, PlayerState } from './services'

/**
 * Connects the app to its player for the life of the calling component.
 * `app` is taken once, so later values are ignored.
 *
 * The state returned stands still while the app is hidden, but for changes
 * other than the position moving on: nothing is drawn then, and rendering the
 * app several times a second behind a locked screen only costs battery.
 */
export function usePlayer(player: Player, app: PlayerApp): PlayerState {
  const [firstApp] = useState(app)
  const shown = useMemo(() => stateWhileVisible(player), [player])
  const state = useSyncExternalStore(shown.subscribe, shown.getState)
  useEffect(() => player.connect(firstApp), [player, firstApp])
  return state
}

/** Whether nothing differs between the two states but how far the same episode has played. */
function onlyPositionMoved(from: PlayerState, to: PlayerState): boolean {
  if (!from.episode || !to.episode) return false
  return (
    from.episode === to.episode &&
    from.playing === to.playing &&
    from.loading === to.loading &&
    from.duration === to.duration &&
    from.failed === to.failed &&
    from.speed === to.speed &&
    from.skip === to.skip &&
    from.embeddedChapters === to.embeddedChapters
  )
}

/**
 * The player's state as there is any use in drawing it: while the app is
 * hidden, it stays as it was until something other than the position changes,
 * and catches up when the app shows again.
 */
function stateWhileVisible(player: Player): Pick<Player, 'getState' | 'subscribe'> {
  let shown = player.getState()
  return {
    getState() {
      const current = player.getState()
      if (current === shown) return shown
      if (document.visibilityState === 'hidden' && onlyPositionMoved(shown, current)) return shown
      shown = current
      return shown
    },
    subscribe(listener) {
      const unsubscribe = player.subscribe(listener)
      document.addEventListener('visibilitychange', listener)
      return () => {
        unsubscribe()
        document.removeEventListener('visibilitychange', listener)
      }
    },
  }
}
