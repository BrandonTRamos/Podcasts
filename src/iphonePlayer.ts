import { createSequenceSync } from './iphoneSequenceSync'
import { copiedSequence, forgetEpisodeOrder } from './episodeOrder'
import { copiedPodcasts } from './localCopy'
import type { createBookSync } from './iphoneBookSync'
import type { Command, NativeAudioState, NativeChapter, NativeLoaded } from './native/audio'
import type { NativeBridge } from './native/bridge'
import { overHttps, refusal } from './native/calls'
import type { StoredChange, StoredChanges, StoredSequence } from './native/changes'
import {
  isSkipSeconds,
  PLAY_ON_GRACE_MS,
  SAVE_INTERVAL_MS,
  storedSettings,
  storedSpeed,
  storeSetting,
  toSpeedStep,
} from './playerSettings'
import {
  type Chapter,
  type DeviceStorage,
  type LoadedState,
  NO_CHAPTERS,
  type PlayableEpisode,
  type PlaybackLog,
  type Player,
  type PlayerApp,
  type PlayerState,
  type SkipDirection,
  type UpcomingEpisode,
} from './services'

/** Tells this page's commands from any other's. Not `crypto.randomUUID`, which needs a secure page. */
const PAGE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let commandsGiven = 0

/** An answer from the phone's storage takes a moment. After this long, JavaScript was probably stopped meanwhile. */
const READING_LATE_MS = 5_000

/**
 * The chapters that native code reports for the loaded recording, as the app is
 * to have them. The same ones as `before` are kept as they were, as they come
 * with every report, about twice a second while playing.
 */
function embeddedChapters(read: NativeChapter[] | undefined, before: Chapter[]): Chapter[] {
  if (!read?.length) return NO_CHAPTERS
  const same = read.length === before.length &&
    read.every(({ start, title }, i) => start === before[i].start && title === before[i].title)
  return same ? before : read.map(({ start, title }) => ({ start, title }))
}

/** A stale command for one kind must never target the other, even with identical IDs. */
function nativeTarget(item: LoadedState) {
  return item.book ? { bookId: item.book.id } : { episodeId: item.episode.id }
}

/** Interpret the bridge's backward-compatible fields in one place. */
function playbackMode({ sequenceNext, caughtUp, stopsAfterCurrent }:
  Pick<NativeLoaded, 'sequenceNext' | 'caughtUp' | 'stopsAfterCurrent'>): LoadedState['mode'] {
  if (stopsAfterCurrent) return { kind: 'detached' }
  if (sequenceNext === undefined) return { kind: 'ordinary' }
  return { kind: 'sequence', next: sequenceNext, caughtUp: !!caughtUp }
}

/** The episode as native code is given it. Its artwork is for the lock screen. */
const forNative = (episode: PlayableEpisode): PlayableEpisode => ({
  ...episode,
  enclosureUrl: overHttps(episode.enclosureUrl),
  artworkUrl: episode.artworkUrl && overHttps(episode.artworkUrl),
})

/**
 * The iPhone app's player, built on native audio.
 *
 * Native code plays on while JavaScript is stopped, so its reports are the
 * truth. A control shows its effect here at once, and reports from before
 * native code had taken that command up are passed over (`Command`).
 *
 * iOS can end the web process alone, and the page then loads again beside
 * native audio that plays on. So, once connected, the player first asks what
 * is loaded and takes that up. What it is told to do meanwhile waits.
 *
 * Native code stores the listener's place on the phone as it moves, and that
 * is the only source of positions: one from here could be out of date. This
 * gives the app what is stored (`takeChanges`), each change with the time it
 * was made, every `SAVE_INTERVAL_MS`, and whenever JavaScript may have been
 * stopped.
 *
 * Native code holds the queue too, and moves on through it by itself. It
 * stores each episode that ends or is taken from the queue in the same way.
 * This gives it each new queue, but only once everything stored has been taken.
 *
 * Each time that it has an episode loaded, played or queued, it says where
 * the episode's stored copy is, if it has one, and native code plays that. At
 * launch, it first waits to know which episodes have one (`copiesKnown`).
 */
export function createIphonePlayer(
  { audio, changes }: Pick<NativeBridge, 'audio' | 'changes'>,
  log: PlaybackLog,
  copiesKnown: () => Promise<void>,
  books: ReturnType<typeof createBookSync>,
  device: { storage: DeviceStorage },
): Player & { bindAccount(owner?: string): Promise<void> } {
  let storage = device.storage
  let podcast = storedSettings(storage)
  let bookSpeed = storedSpeed(storage, 'bookSpeed')
  let state: PlayerState = { episode: null, ...podcast }
  const listeners = new Set<() => void>()
  let app: PlayerApp | null = null
  /** The last command given, until one is not done: what native code reports then is taken as it comes. */
  let lastCommand: string | null = null
  /** What waits to be done once native audio has been joined; null when it has. */
  let waiting: (() => void)[] | null = null
  /** What it was last told of the upcoming queue. */
  let upcoming: readonly UpcomingEpisode[] = []
  /** Native code hasn't been given that yet. */
  let queueIsNew = false
  /** The app knows what is queued. Until then, what it says is upcoming may lack some of it. */
  let queueIsKnown = false
  /** Native code still has a queue from before this page, or may have. That is better than one the app doesn't know. */
  let hasEarlierQueue = false
  /** What was last taken up of the loaded episode, and the command it was from; null until something is. */
  let last: { command: string | undefined; playing: boolean; position: number } | null = null
  /** The episode has played since it was loaded, as far as this page knows. */
  let hasPlayed = false
  /** The file's own length, once native code knows it. Only this bounds a seek: the feed's can be wrong. */
  let fileDuration: number | null = null
  /** The app's place for the loaded episode, as last taken account of: any other has come from elsewhere. */
  let knownPlace: number | null = null
  /** The stored changes that this app has been given, by their IDs. */
  let given = new Set<string>()
  const keeping = new Map<string, { podcastId: string; ids: Set<string> }>()
  /** Those of them that say what was taken from the queue: the queue that the app then tells takes account of them. */
  let knownTaken = new Set<string>()
  /** What native code last said of how many finished or taken episodes it has stored. */
  let finishedOrTaken = 0
  let bookChanges = 0
  let sequenceSeeks = 0
  let selection = 0
  let sequences: ReturnType<typeof createSequenceSync> | undefined
  const places = new Map<string, StoredSequence>()
  const discarded = new Set<string>()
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
  /** Runs out when an episode that had played has been silent for long enough to show as loading. */
  let graceTimer: ReturnType<typeof setTimeout> | null = null

  function bookPreferences() {
    return { speed: bookSpeed, skip: podcast.skip, smartSpeed: false, voiceBoost: false }
  }

  function set(next: PlayerState) {
    if (next.episode?.id !== state.episode?.id) log.loaded(next.episode?.id ?? null)
    state = next
    listeners.forEach((listener) => listener())
  }

  function update(patch: Partial<Omit<LoadedState, 'episode' | 'book'>>) {
    if (state.episode || state.book) set({ ...state, ...patch })
  }

  /** Gives native code a command. Resolves to whether it has been taken up. */
  function send(name: string, call: (options: Command) => Promise<NativeAudioState>): Promise<boolean> {
    const command = `${PAGE}-${++commandsGiven}`
    lastCommand = command
    return call({ command }).then(
      (report) => {
        heard(report)
        return true
      },
      (error: unknown) => {
        log.record(`native ${name} not done: ${refusal(error)}`)
        // No report will name it, so show what native code is really doing.
        if (lastCommand === command) {
          lastCommand = null
          audio.getState().then(heard, () => {})
        }
        return false
      },
    )
  }

  /** Takes up what native code reports, unless it is from before the last command. */
  function heard(report: NativeAudioState) {
    if (!app || waiting || (lastCommand !== null && report.command !== lastCommand)) return
    take(report)
  }

  function take(report: NativeAudioState) {
    selection = report.selection
    if (report.queued === 0) hasEarlierQueue = false
    // At once: they are to reach the backend before any change that the listener makes here.
    if (report.finishedOrTaken !== finishedOrTaken || report.bookChanges !== bookChanges ||
        report.sequenceSeeks !== sequenceSeeks) void takeChanges()
    sequenceSeeks = report.sequenceSeeks
    bookChanges = report.bookChanges
    finishedOrTaken = report.finishedOrTaken
    show(report)
  }

  function show({ command, loaded }: NativeAudioState) {
    if (!loaded) {
      if (state.episode || state.book) forget()
      return
    }
    const { status, position, duration, chapters } = loaded
    const playing = status === 'playing' || status === 'waiting'
    // Native code has moved on to it or this page didn't load it, or it plays on as the one asked for wasn't loaded.
    const joining = loaded.book ? state.book?.id !== loaded.book.id : state.episode?.id !== loaded.episode.id
    const before = joining ? null : last
    const previousChapters = !joining && (state.episode || state.book) ? state.embeddedChapters : NO_CHAPTERS
    const failed = status === 'failed'
    const failedBefore = !joining && (state.episode || state.book) && state.failed
    last = { command, playing, position }
    if (joining) joined(loaded)
    if (status === 'playing') hasPlayed = true
    fileDuration = duration ?? null
    set({
      ...(loaded.book
        ? { episode: null, book: joining ? loaded.book : state.book ?? loaded.book }
        : { episode: joining ? loaded.episode : state.episode ?? loaded.episode }),
      playing,
      position,
      duration: fileDuration ?? (loaded.book ? loaded.book.duration || null : loaded.episode.durationSeconds),
      loading: silent(status === 'waiting'),
      failed,
      bookProblem: loaded.bookProblem,
      bookFinished: loaded.bookFinished,
      mode: playbackMode(loaded),
      ...(loaded.book ? bookPreferences() : podcast),
      embeddedChapters: embeddedChapters(chapters, previousChapters),
    })
    if (failed && !failedBefore) {
      const reason = loaded.book ? loaded.bookProblem : loaded.error
      log.record(`player failed at ${position.toFixed(1)}: ${reason ?? 'no reason given'}`)
    }
    // It moved with no command to move it, as the lock screen's controls do.
    const movedByItself = before !== null && before.command === command && before.position !== position
    if (joining || (!playing && (before?.playing || movedByItself))) void takeChanges()
  }

  /** The player takes up an episode that native code has loaded, in place of any it showed. */
  function joined({ status, position }: NativeLoaded) {
    silent(false)
    hasPlayed = false
    knownPlace = position
    log.record(`player joined native audio, ${status} at ${position.toFixed(1)}`)
  }

  /**
   * Whether an episode shown as playing is to show as loading, now that it is
   * silent or not. One that had played usually carries on within a moment,
   * and a flash of loading would only be noise.
   */
  function silent(isSilent: boolean): boolean {
    if (isSilent && hasPlayed && !((state.episode || state.book) && state.loading)) {
      graceTimer ??= setTimeout(() => {
        graceTimer = null
        update({ loading: true })
      }, PLAY_ON_GRACE_MS)
      return false
    }
    if (graceTimer !== null) clearTimeout(graceTimer)
    graceTimer = null
    return isSilent
  }

  /**
   * Gives the app the changes stored on the phone that it hasn't had yet, each
   * with its own time. Each is removed from the phone once the backend has
   * answered. Once the app has them all, its place for the episode can be
   * taken up (`adopt`), and native code given its queue (`giveQueue`): until
   * then, either could be older than what is stored.
   */
  async function takeChanges() {
    const to = app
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
      return
    } finally {
      activeReads--
    }
    if (app !== to || owner !== books.owner()) return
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
    const stale = sequences?.staleSubscriptions(stored.changes)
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
      sequences?.sendPending(ordered, pending)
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
      if (placesChanged) listeners.forEach((listener) => listener())
    }
    books.sendPending(ordered)
    adopt()
    giveQueue()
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
        if (app !== to || keeping.get(episodeId) !== attempt) return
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
        if (episodeId === state.episode?.id) knownPlace = change.position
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

  /** Gives native code the queue, if it has changed. Only `takeChanges` is to do this, once it has taken them all. */
  function giveQueue() {
    if (waiting || !queueIsNew || (hasEarlierQueue && !queueIsKnown)) return
    queueIsNew = false
    const queue = upcoming.map(({ episode, startAt, localCopy }) => ({
      episode: forNative(episode),
      position: Math.max(startAt, 0),
      localCopy,
    }))
    void send('setQueue', (command) => audio.setQueue({ ...command, queue, known: [...knownTaken] })).then((done) => {
      if (!done) queueIsNew = true
    })
  }

  /** Removes changes from the phone. Any that can't be are removed when they are next read. */
  function removeChanges(ids: string[]) {
    if (ids.length === 0) return
    changes.remove({ ids }).catch((error: unknown) => log.record(`stored changes not removed: ${refusal(error)}`))
  }

  /**
   * Moves a paused episode to its place as the app has it, if that has come
   * from elsewhere. Not while the page is hidden: as JavaScript starts again,
   * it is first given what was read before it was stopped.
   */
  function adopt() {
    if (!app || waiting || !state.episode || state.mode.kind !== 'ordinary' || state.playing || state.failed) return
    if (document.visibilityState === 'hidden') return
    const position = app.resumeFrom(state.episode.id)
    if (position === null || position === knownPlace) return
    const episodeId = state.episode.id
    knownPlace = position
    update({ position })
    void send('adopt', (command) => audio.adopt({ ...command, episodeId, position }))
  }

  function forget() {
    silent(false)
    last = null
    set({
      episode: null,
      ...podcast,
    })
  }

  function whenJoined(act: () => void) {
    if (!app) return
    if (waiting) waiting.push(act)
    else act()
  }

  function localCopyOf(episodeId: string): string | null {
    return app?.localCopyOf(episodeId) ?? null
  }

  function load(episode: PlayableEpisode, startAt: number, play: boolean, following?: PlayableEpisode[], caughtUp = false, expectedSelection?: number) {
    const localCopy = localCopyOf(episode.id)
    const position = Math.max(startAt, 0)
    silent(false)
    last = null
    hasPlayed = false
    fileDuration = null
    knownPlace = app?.resumeFrom(episode.id) ?? null
    set({
      episode,
      playing: play,
      mode: playbackMode({ caughtUp, sequenceNext: following && (following[0]?.title ?? null) }),
      position,
      duration: episode.durationSeconds,
      loading: play,
      failed: false,
      ...podcast,
      embeddedChapters: NO_CHAPTERS,
    })
    // Only sequential playback carries the subscription into native checkpoints.
    const subscription = sequences?.subscription(episode.podcastId)
    const item = (value: PlayableEpisode) => forNative(following ? { ...value, subscription } : value)
    // Native code has then stored where the one before got to.
    void send('load', (command) =>
      audio.load({
        ...command, episode: item(episode), position, play, localCopy, expectedSelection,
        ...(following && { following: following.map(item) }),
        ...(caughtUp && { caughtUp }),
      }),
    ).then(takeChanges)
  }

  function playOn() {
    if ((!state.episode && !state.book) || state.playing) return
    if (state.failed) hasPlayed = false
    const target = nativeTarget(state)
    const localCopy = state.episode ? localCopyOf(state.episode.id) : null
    update({ playing: true, loading: silent(true), failed: false })
    void send('play', (command) => audio.play({ ...command, ...target, localCopy }))
  }

  function seekTo(seconds: number) {
    if (!state.episode && !state.book) return
    const target = nativeTarget(state)
    const position = Math.min(Math.max(seconds, 0), fileDuration ?? (state.book?.duration || Infinity))
    update({ position })
    void send('seek', (command) => audio.seek({ ...command, ...target, position }))
  }

  function stop() {
    if (!state.episode && !state.book) return
    const target = nativeTarget(state)
    forget()
    void send('stop', (command) => audio.stop({ ...command, ...target })).then(takeChanges)
  }

  /** Even if it has not been joined yet, so this page doesn't know of anything loaded. */
  function stopWhateverIsLoaded() {
    forget()
    void send('stop', audio.stop)
  }

  /** Forgets what is stored on the phone: a podcast's changes, or every one. What is being read may have some of it. */
  function forgetStored(which: { podcastId?: string }) {
    readingsOutdated++
    const owner = books.owner()
    if (!owner) return
    if (which.podcastId && places.delete(which.podcastId)) {
      if (selectedShow === which.podcastId) selectedShow = undefined
      listeners.forEach((listener) => listener())
    }
    changes.forget({ ...which, owner }).catch((error: unknown) => log.record(`stored changes not forgotten: ${refusal(error)}`))
  }

  function discardPodcast(podcastId: string) {
    discarded.add(podcastId)
    if (state.episode?.podcastId === podcastId) stop()
    for (const [id, attempt] of keeping) if (attempt.podcastId === podcastId) keeping.delete(id)
    forgetStored({ podcastId })
    forgetEpisodeOrder(storage, podcastId)
    app?.subscriptionEnded(podcastId)
  }

  function sendSpeed() {
    const { speed } = state
    void send('setSpeed', (command) => audio.setSpeed({ ...command, speed }))
  }

  /** Native code skips by these from the lock screen, while JavaScript is stopped. */
  function sendSkip() {
    void send('setSkip', (command) => audio.setSkip({ ...command, ...state.skip }))
  }

  function sendAudioEffects() {
    const { voiceBoost, smartSpeed } = podcast
    void send('setAudioEffects', (command) => audio.setAudioEffects({ ...command, voiceBoost, smartSpeed }))
  }

  /**
   * Takes what is stored as the app goes to the background and as it comes
   * back, when it also asks where native audio has got to, and every so often
   * in between, or in the background if iOS lets JavaScript run there.
   */
  function watchPage() {
    const takeStored = () => void takeChanges()
    const visibilityChanged = () => {
      if (document.visibilityState !== 'hidden') readingsOutdated++
      void takeChanges()
      if (document.visibilityState !== 'hidden') audio.getState().then(heard, () => {})
    }
    const timer = setInterval(takeStored, SAVE_INTERVAL_MS)
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pagehide', takeStored)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pagehide', takeStored)
    }
  }

  return {
    refreshBookStates: () => void books.refresh(),
    connect(newApp) {
      app = newApp
      const reread = () => {
        readingsOutdated++
        void takeChanges()
      }
      sequences = createSequenceSync(changes, newApp, books.owner, reread, copiedPodcasts(device.storage), discardPodcast)
      const stopBookSync = books.connect(reread)
      places.clear()
      discarded.clear()
      selectedShow = undefined
      keeping.clear()
      given = new Set()
      knownTaken = new Set()
      queueIsKnown = false
      void newApp.whenQueueKnown().then(() => {
        if (app !== newApp) return
        queueIsKnown = true
        void takeChanges()
      })
      const acts: (() => void)[] = []
      waiting = acts
      // They may have been chosen since the player was last connected.
      storage = device.storage
      podcast = storedSettings(storage)
      bookSpeed = storedSpeed(storage, 'bookSpeed')
      set({ ...state, ...podcast })
      // Before asking for the state, so that no change after that is missed.
      const stopListening = audio.onState(heard)
      const joinWith = (report: NativeAudioState | null) => {
        // Disconnected meanwhile.
        if (waiting !== acts) return
        waiting = null
        hasEarlierQueue = true
        if (report) take(report)
        sendSpeed()
        sendSkip()
        sendAudioEffects()
        // A surviving player is authoritative. On a cold launch the journal can
        // be several episodes ahead of the last screen or ordinary history.
        if (report && !report.loaded && selectedShow) {
          const place = places.get(selectedShow)
          const order = place && copiedSequence(storage, selectedShow, place.episodeId)
          if (order) {
            const caughtUp = place.sequenceState === 'caughtUp'
            load(order.episode, place.position, false, caughtUp ? [] : order.following, caughtUp)
          } else if (place) newApp.orderMissing(selectedShow)
        }
        acts.forEach((act) => act())
      }
      // First, so that what waits, such as an episode to load, starts from the place last stored, in its stored copy if
      // it has one.
      Promise.all([takeChanges(), copiesKnown()])
        .then(() => audio.getState())
        .then(joinWith, () => joinWith(null))
      const stopWatchingPage = watchPage()
      return () => {
        waiting = null
        stopListening()
        stopWatchingPage()
        stopBookSync()
        sequences?.disconnect()
        sequences = undefined
        stopWhateverIsLoaded()
        // Without waiting for what is stored to be taken, as an empty one brings nothing back.
        void send('setQueue', (command) => audio.setQueue({ ...command, queue: [], known: [] }))
        upcoming = []
        queueIsNew = false
        app = null
      }
    },

    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },

    openBook(book, { place, play }) {
      whenJoined(() => {
        const owner = books.owner()
        if (!owner) return
        if (state.book?.id === book.id) {
          if (play) playOn()
          return
        }
        silent(false)
        last = null
        hasPlayed = false
        fileDuration = null
        knownPlace = null
        set({
          episode: null,
          book,
          mode: { kind: 'ordinary' },
          playing: false,
          // Show the shelf's last reading until native audio answers with the latest durable place.
          position: place?.position ?? 0,
          bookFinished: place?.finished,
          duration: book.duration || null,
          loading: false,
          failed: false,
          ...bookPreferences(),
          embeddedChapters: NO_CHAPTERS,
        })
        void send('loadBook', (command) => audio.loadBook({ ...command, book, owner, speed: bookSpeed })).then(takeChanges)
        if (play) playOn()
      })
    },
    play(episode, startAt = 0) {
      whenJoined(() => {
        if (state.episode && state.episode.id === episode.id && state.mode.kind === 'ordinary') {
          playOn()
          return
        }
        load(episode, startAt, true)
      })
    },
    syncSequences: podcasts => sequences?.receive(podcasts),
    sequencePlace: (podcastId) => places.get(podcastId),
    clearSequence: podcastId => whenJoined(() => {
      const owner = books.owner()
      if (!owner) return
      const to = app
      void send('clearSequence', command => audio.clearSequence({ ...command, owner, podcastId })).then(done => {
        if (!done || app !== to || books.owner() !== owner) return
        // The command has committed. Don't let an older read redisplay the card
        // while waiting for the next journal snapshot.
        placesRead = readNumber
        if (selectedShow === podcastId) selectedShow = undefined
        if (places.delete(podcastId)) listeners.forEach(listener => listener())
        void takeChanges()
      })
    }),
    continueInOrder: (episode, following) => whenJoined(() => {
      const place = places.get(episode.podcastId)
      if (place?.episodeId !== episode.id) return
      // The card may still show the previous episode while native changes are in transit.
      if (state.episode && state.episode.podcastId === episode.podcastId && state.mode.kind === 'sequence') {
        if (!state.mode.caughtUp) playOn()
      } else load(episode, place.position, true, following, false, selection)
    }),
    selection: () => selection,
    playInOrder: (episode, following, expected = selection) =>
      whenJoined(() => load(episode, 0, true, following, false, expected)),
    restoreInOrder(episode, following) {
      if (!app || state.episode || state.book || selectedShow !== episode.podcastId) return
      const place = places.get(selectedShow)
      if (place?.episodeId !== episode.id) return
      const caughtUp = place.sequenceState === 'caughtUp'
      load(episode, place.position, false, caughtUp ? [] : following, caughtUp, selection)
    },
    cue: (episode) =>
      whenJoined(() => {
        // Not from where the app asked: changes may have been taken since. One that has since finished starts over.
        if (discarded.has(episode.podcastId) || (selectedShow && places.has(selectedShow))) return
        if (!state.episode && !state.book) load(episode, app?.resumeFrom(episode.id) ?? 0, false)
      }),
    resume: () => whenJoined(playOn),
    pause: () =>
      whenJoined(() => {
        if ((!state.episode && !state.book) || state.failed) return
        silent(false)
        update({ playing: false, loading: false })
        void send('pause', audio.pause)
      }),
    seekTo: (seconds) => whenJoined(() => seekTo(seconds)),
    skipBack: () => whenJoined(() => (state.episode || state.book) && seekTo(state.position - state.skip.back)),
    skipForward: () => whenJoined(() => (state.episode || state.book) && seekTo(state.position + state.skip.forward)),
    skipToNext: () =>
      whenJoined(() => {
        // As it is now: what is taken first can say that native code has moved on from it already.
        const episodeId = state.episode?.id
        if (episodeId === undefined) return
        // The entire sequence is already native. Waiting for a queue refresh here could
        // send Next after plain Play has taken over the same episode.
        if (state.episode && state.mode.kind === 'sequence') {
          void send('next', (command) => audio.next({ ...command, episodeId }))
          return
        }
        // Once native code has the latest queue, if that can be given.
        const from = app
        void takeChanges().then(() => {
          if (app === from) void send('next', (command) => audio.next({ ...command, episodeId }))
        })
      }),
    setUpcoming(next) {
      upcoming = next
      queueIsNew = true
      whenJoined(() => void takeChanges())
    },

    setSpeed(requested) {
      if (!Number.isFinite(requested)) return
      const speed = toSpeedStep(requested)
      if (state.book) bookSpeed = speed
      else podcast.speed = speed
      storeSetting(storage, state.book ? 'bookSpeed' : 'speed', speed)
      set({ ...state, speed })
      whenJoined(sendSpeed)
    },
    setSkip(direction: SkipDirection, seconds) {
      if (!isSkipSeconds(seconds)) return
      podcast.skip = { ...state.skip, [direction]: seconds }
      set({ ...state, skip: podcast.skip })
      storeSetting(storage, 'skip', state.skip)
      whenJoined(sendSkip)
    },
    setVoiceBoost(enabled) {
      if (state.book) return
      podcast.voiceBoost = enabled
      set({ ...state, voiceBoost: enabled })
      storeSetting(storage, 'voiceBoost', enabled)
      whenJoined(sendAudioEffects)
    },
    setSmartSpeed(enabled) {
      if (state.book) return
      podcast.smartSpeed = enabled
      set({ ...state, smartSpeed: enabled })
      storeSetting(storage, 'smartSpeed', enabled)
      whenJoined(sendAudioEffects)
    },

    adoptSavedPosition: () => whenJoined(() => void takeChanges()),
    stop: () => whenJoined(stop),
    forgetPodcast(podcastId) {
      sequences?.forget(podcastId)
      for (const [id, attempt] of keeping) if (attempt.podcastId === podcastId) keeping.delete(id)
      forgetStored({ podcastId })
    },
    async bindAccount(owner) {
      storage = device.storage
      if (!owner) {
        app = null
        places.clear()
        answered.clear()
        given.clear()
        knownTaken.clear()
        selectedShow = undefined
        waiting = null
        upcoming = []
        queueIsNew = false
        readingsOutdated++
        forget()
      }
      const command = `${PAGE}-${++commandsGiven}`
      lastCommand = command
      await audio.bindAccount({ command, owner })
    },
  }
}
