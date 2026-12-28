import { forNative, type Send } from './iphoneCommands'
import type { NativeAudioState } from './native/audio'
import type { NativeBridge } from './native/bridge'
import type { UpcomingEpisode } from './services'

/** Gives native code the upcoming queue, which it then moves on through by itself. */
export function createQueueSync(
  audio: NativeBridge['audio'],
  send: Send,
  player: {
    /** Native audio has been joined. */
    joined: () => boolean
    /** The stored changes that the queue the app tells takes account of, by their IDs. */
    knownTaken: () => string[]
    checkAgain(): void
  },
) {
  /** What it was last told of the upcoming queue. */
  let upcoming: readonly UpcomingEpisode[] = []
  /** Native code hasn't been given that yet. */
  let queueIsNew = false
  /** The app knows what is queued. Until then, what it says is upcoming may lack some of it. */
  let queueIsKnown = false
  /** Native code still has a queue from before this page, or may have. That is better than one the app doesn't know. */
  let hasEarlierQueue = false

  /**
   * Gives native code the queue, if it has changed. Only `takeChanges`
   * (`iphoneStoredChanges.ts`) is to do this, once it has taken them all.
   */
  function giveQueue() {
    if (!player.joined() || !queueIsNew || (hasEarlierQueue && !queueIsKnown)) return
    queueIsNew = false
    const queue = upcoming.map(({ episode, startAt, localCopy }) => ({
      episode: forNative(episode),
      position: Math.max(startAt, 0),
      localCopy,
    }))
    void send('setQueue', (command) => audio.setQueue({ ...command, queue, known: player.knownTaken() })).then((done) => {
      if (!done) {
        queueIsNew = true
        player.checkAgain()
      }
    })
  }

  /** Forgets what it was told, and leaves native code's queue as it is. */
  function forget() {
    upcoming = []
    queueIsNew = false
  }

  return {
    giveQueue,
    forget,
    setUpcoming(next: readonly UpcomingEpisode[]) {
      upcoming = next
      queueIsNew = true
    },
    /** Another app has been connected, and may not know its queue yet. */
    startOver() {
      queueIsKnown = false
    },
    isKnown() {
      queueIsKnown = true
    },
    joinedNative() {
      hasEarlierQueue = true
    },
    reported({ queued }: NativeAudioState) {
      if (queued === 0) hasEarlierQueue = false
    },
    /** Without waiting for what is stored to be taken, as an empty one brings nothing back. */
    empty() {
      void send('setQueue', (command) => audio.setQueue({ ...command, queue: [], known: [] }))
      forget()
    },
  }
}
