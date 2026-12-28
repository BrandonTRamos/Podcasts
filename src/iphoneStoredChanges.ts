import type { createBookSync } from './iphoneBookSync'
import type { createSequenceSync } from './iphoneSequenceSync'
import type { NativeAudioState } from './native/audio'
import type { NativeBridge } from './native/bridge'
import { refusal } from './native/calls'
import type { StoredChange, StoredChanges, StoredSequence } from './native/changes'
import type { PlaybackLog, PlayerApp } from './services'

/** An answer from the phone's storage takes a moment. After this long, JavaScript was probably stopped meanwhile. */
const READING_LATE_MS = 5_000

/**
 * Takes the listening changes that native code stores on the phone: gives each
 * to the app once, and removes it once the backend has answered. It also keeps
 * what they say of each podcast's place in sequential playback.
 */
export function createStoredChanges(
  changes: NativeBridge['changes'],
  log: PlaybackLog,
  books: ReturnType<typeof createBookSync>,
  player: {
    app: () => PlayerApp | null
    checkAgain(): void
    sequences: () => ReturnType<typeof createSequenceSync> | undefined
    /** The app is about to be given this place for an episode. */
    placeGiven: (episodeId: string, position: number) => void
    /** A podcast's place in sequential playback is another, or gone. */
    placesChanged: () => void
    /** The app has been given all that was stored. */
    allTaken: () => void
  },
) {
  /** The stored changes that this app has been given, by their IDs. */
  let given = new Set<string>()
  const keeping = new Map<string, { podcastId: string; ids: Set<string> }>()
  /** Those of them that say what was taken from the queue: the queue that the app then tells takes account of them. */
  let knownTaken = new Set<string>()
  /** What native code last said of how many finished or taken episodes it has stored. */
  let finishedOrTaken = 0
  let bookChanges = 0
  let sequenceSeeks = 0
  const places = new Map<string, StoredSequence>()
  let selectedShow: string | undefined
  let readNumber = 0
  let activeReads = 0
  let placesRead = 0
  /** Those of the changes, and of any app's before it, that the backend has answered: they are to be removed from the phone. */
  const answered = new Set<string>()
  /** Goes up whenever what is being read may be out of date: changes were forgotten, or JavaScript may have been stopped. */
  let readingsOutdated = 0
  /** The last reading failed. Only the first in a row is worth a line. */
  let readingFails = false

  /**
   * Gives the app the changes stored on the phone that it hasn't had yet, each
   * with its own time. Each is removed from the phone once the backend has
   * answered. Once the app has them all, its place for the episode can be
   * taken up, and native code given its queue (`allTaken`): until then,
   * either could be older than what is stored.
   */
  async function takeChanges() {
    const to = player.app()
    const outdated = readingsOutdated
    const askedAt = Date.now()
    const reading = ++readNumber
    const owner = books.owner()
    if (!to || !owner) return
    let stored: StoredChanges
    activeReads++
    try {
      stored = await changes.read({ owner })
      readingFails = false
    } catch (error) {
      if (!readingFails) log.record(`stored changes not read: ${refusal(error)}`)
      readingFails = true
      if (to === player.app() && owner === books.owner()) player.checkAgain()
      return
    } finally {
      activeReads--
    }
    if (player.app() !== to || owner !== books.owner()) return
    // The page can still be hidden once JavaScript runs again, so being shown again isn't the only sign.
    if (readingsOutdated !== outdated || Date.now() - askedAt > READING_LATE_MS) return takeChanges()
    // Once no other read is in flight and this is the latest read, prune IDs that native storage has already removed.
    if (reading === readNumber && activeReads === 0 && (answered.size > 0 || given.size > 0 || knownTaken.size > 0)) {
      const present = new Set(stored.changes.map(({ id }) => id))
      for (const id of answered) if (!present.has(id)) answered.delete(id)
      for (const id of given) if (!present.has(id)) given.delete(id)
      for (const id of knownTaken) if (!present.has(id)) knownTaken.delete(id)
    }
    removeChanges(stored.changes.map(({ id }) => id).filter((id) => answered.has(id)))
    // In the order they were made. Sent after a later one to the same episode, even one to another field, a change
    // would lose to it. Native code never stores one as made before another that it has stored for that episode.
    const stale = player.sequences()?.staleSubscriptions(stored.changes)
    const available = stale?.size ? stored.changes.filter(c => !stale.has(c.podcastId)) : stored.changes
    const ordered = [...available].sort((a, b) => a.at - b.at)
    const pending = keepReached(ordered, to)
    for (const change of ordered) {
      if (change.kind === 'sequence' || change.kind === 'selection') continue
      if (change.owner === owner && !given.has(change.id) && !pending.has(change.episodeId)) give(change, to)
    }
    // Display only the newest decision per show. A delayed snapshot must
    // never undo a rewind, including two changes made in the same millisecond.
    if (reading > placesRead) {
      placesRead = reading
      player.sequences()?.sendPending(ordered, pending)
      selectedShow = available.find((c) => c.kind === 'selection' && c.owner === owner)?.podcastId
      const latest = new Map<string, StoredSequence>()
      for (const change of available) {
        if (change.kind === 'sequence' && change.owner === owner) latest.set(change.podcastId, change)
      }
      let placesChanged = false
      for (const change of latest.values()) {
        if (places.get(change.podcastId)?.id === change.id) continue
        if (change.sequenceState === 'cleared') {
          if (!places.delete(change.podcastId)) continue
        } else places.set(change.podcastId, change)
        placesChanged = true
      }
      if (placesChanged) player.placesChanged()
    }
    books.sendPending(ordered)
    // Synced book and sequence records are permanent offline copies, and
    // selection is local. Only outstanding work needs another journal read.
    if (ordered.some(change => change.kind === 'position' || change.kind === 'finished' ||
      change.kind === 'taken' || change.kind === 'reached' ||
      ((change.kind === 'book' || change.kind === 'sequence') && !change.synced))) player.checkAgain()
    player.allTaken()
  }

  /** Leave this episode's history in the journal until the listener owns its parent.
   * Other episodes and joining native playback never wait for a network round trip. */
  function keepReached(ordered: StoredChange[], to: PlayerApp) {
    const pending = new Set<string>()
    for (const change of ordered) {
      if (change.kind !== 'reached' || change.owner !== books.owner() || answered.has(change.id)) continue
      const { id, episodeId, podcastId } = change
      pending.add(episodeId)
      const previous = keeping.get(episodeId)
      if (previous) {
        previous.ids.add(id)
        continue
      }
      const attempt = { podcastId, ids: new Set([id]) }
      keeping.set(episodeId, attempt)
      void to.keepReached({ id: episodeId, podcastId }).catch(() => false).then(kept => {
        if (player.app() !== to || keeping.get(episodeId) !== attempt) return
        keeping.delete(episodeId)
        if (!kept || change.owner !== books.owner()) return
        for (const reached of attempt.ids) answered.add(reached)
        removeChanges([...attempt.ids])
        void takeChanges()
      })
    }
    return pending
  }

  /** Gives the app a stored change. A kind that only a later version of the app knows, since replaced by this one, stays stored. */
  function give(change: StoredChange, to: PlayerApp) {
    if (change.kind === 'book') {
      if (change.owner === books.owner()) {
        given.add(change.id)
        const { bookId, position, finished, at } = change
        to.bookChanged({ bookId, position, finished, at })
      }
      return
    }
    const { id, episodeId, podcastId } = change
    const episode = { id: episodeId, podcastId }
    const changedAt = new Date(change.at).toISOString()
    // Before the app is told: it may say what the queue is now before it returns.
    switch (change.kind) {
      case 'position':
      case 'finished': {
        const playedTo = { positionSeconds: change.position, ...(change.kind === 'finished' && { played: true as const }) }
        given.add(id)
        player.placeGiven(episodeId, change.position)
        to.saveListeningState(episode, playedTo, changedAt)
        break
      }
      case 'taken':
        given.add(id)
        knownTaken.add(id)
        to.takenFromQueue(episode, changedAt)
        break
      case 'reached': case 'selection': case 'sequence': // Taken care of in `takeChanges`.
      default: // Of a later version.
        return
    }
    void to.whenSaved(episodeId).then(() => {
      answered.add(id)
      removeChanges([id])
    })
  }

  /** Removes changes from the phone. Any that can't be are removed when they are next read. */
  function removeChanges(ids: string[]) {
    if (ids.length === 0) return
    changes.remove({ ids }).catch((error: unknown) => log.record(`stored changes not removed: ${refusal(error)}`))
  }

  return {
    takeChanges,
    /** Takes what is stored if native code reports that there is more of it. */
    reported(report: NativeAudioState) {
      // At once: they are to reach the backend before any change that the listener makes here.
      if (report.finishedOrTaken !== finishedOrTaken || report.bookChanges !== bookChanges ||
          report.sequenceSeeks !== sequenceSeeks) void takeChanges()
      sequenceSeeks = report.sequenceSeeks
      bookChanges = report.bookChanges
      finishedOrTaken = report.finishedOrTaken
    },
    /** What is being read may be out of date. */
    outdateReadings() {
      readingsOutdated++
    },
    knownTaken: () => [...knownTaken],
    /** The podcast whose sequential playback was last chosen. */
    selectedShow: () => selectedShow,
    /** Where sequential playback of a podcast has got to. */
    place: (podcastId: string) => places.get(podcastId),
    sequenceCleared(podcastId: string) {
      // The command has committed. Don't let an older read redisplay the card
      // while waiting for the next journal snapshot.
      placesRead = readNumber
      if (selectedShow === podcastId) selectedShow = undefined
      if (places.delete(podcastId)) player.placesChanged()
    },
    /** Forgets a podcast's changes stored on the phone. What is being read may have some of them. */
    forgetPodcast(podcastId: string) {
      for (const [id, attempt] of keeping) if (attempt.podcastId === podcastId) keeping.delete(id)
      readingsOutdated++
      const owner = books.owner()
      if (!owner) return
      if (places.delete(podcastId)) {
        if (selectedShow === podcastId) selectedShow = undefined
        player.placesChanged()
      }
      changes.forget({ podcastId, owner }).catch((error: unknown) => log.record(`stored changes not forgotten: ${refusal(error)}`))
    },
    /** Another app has been connected, which has been given nothing yet. */
    startOver() {
      places.clear()
      selectedShow = undefined
      keeping.clear()
      given = new Set()
      knownTaken = new Set()
    },
    forgetAccount() {
      places.clear()
      answered.clear()
      given.clear()
      knownTaken.clear()
      selectedShow = undefined
      readingsOutdated++
    },
  }
}
