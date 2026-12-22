import { useEffect } from 'react'
import { type ListeningStore, resumePosition } from './listening'
import type { Device, PlayableEpisode, Player } from './services'

/** Keeps listening state in step with the listener's other devices for as long as the app is open. */
export function useCurrentListening({ listening, player, device, trackedLoaded, onForeground }: {
  listening: ListeningStore
  player: Player
  device: Device
  /** The episode loaded, unless it is a preview's. */
  trackedLoaded: PlayableEpisode | null
  /** The app is showing again. Must not change between renders. */
  onForeground: () => void
}) {
  // The queue is kept current for as long as the app is open, so the player
  // is told of an episode queued on another device in time to move on to it.
  useEffect(() => listening.watchQueue(), [listening])

  // Keep the loaded episode's state current wherever the listener is, so a
  // position saved on another device reaches it. Preview episodes are ephemeral
  // and never observed in the backend.
  const loadedPodcast = trackedLoaded?.podcastId
  const loadedId = trackedLoaded?.id ?? null
  useEffect(() => loadedPodcast === undefined ? undefined : listening.watch(loadedPodcast), [listening, loadedPodcast])
  useEffect(() => {
    if (loadedId === null) return
    let last: number | null | undefined = undefined
    const adoptIfChanged = () => {
      const next = resumePosition(listening.get(loadedId))
      if (next !== last) {
        last = next
        if (next !== null) player.adoptSavedPosition(loadedId, next)
      }
    }
    adoptIfChanged()
    return listening.subscribe(adoptIfChanged)
  }, [listening, player, loadedId])

  // Changes made offline, in this launch or an earlier one, go to the backend
  // as soon as it may be reachable.
  useEffect(() => {
    listening.sendUnsynced()
    return device.watchConnectivity(() => {
      if (device.isOnline()) listening.sendUnsynced()
    })
  }, [listening, device])

  // Live updates can be missed while the app is in the background (iOS
  // suspends it), so catch up on what other devices saved when it comes back.
  useEffect(() => {
    const refreshIfVisible = () => {
      if (document.visibilityState === 'visible') {
        listening.refresh()
        onForeground()
      }
    }
    document.addEventListener('visibilitychange', refreshIfVisible)
    return () => document.removeEventListener('visibilitychange', refreshIfVisible)
  }, [listening, onForeground])
}
