import { createSequenceSync } from './iphoneSequenceSync'
import { copiedSequence, forgetEpisodeOrder } from './episodeOrder'
import { copiedPodcasts } from './localCopy'
import type { createBookSync } from './iphoneBookSync'
import { createCommands, forNative } from './iphoneCommands'
import { createQueueSync } from './iphoneQueueSync'
import { createStoredChanges } from './iphoneStoredChanges'
import type { NativeAudioState, NativeChapter, NativeLoaded } from './native/audio'
import type { NativeBridge } from './native/bridge'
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
} from './services'

/**
 * The chapters that native code reports for the loaded recording, as the app is
 * to have them. The same ones as `before` are kept as they were, as they come
 * with every report, about twice a second while playing. The bridge reuses
 * the array between changes. Other sources can send a fresh equivalent list.
 */
function embeddedChapters(read: NativeChapter[] | undefined, before: Chapter[]): Chapter[] {
  if (!read?.length) return NO_CHAPTERS
  const same = read === before || read.length === before.length &&
    read.every(({ start, title }, i) => start === before[i].start && title === before[i].title)
  return same ? before : read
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
 * gives the app what is stored (`iphoneStoredChanges.ts`), each change with
 * the time it was made, every `SAVE_INTERVAL_MS` while playing or retrying,
 * and whenever JavaScript may have been stopped.
 *
 * Native code holds the queue too, and moves on through it by itself. It
 * stores each episode that ends or is taken from the queue in the same way.
 * This gives it each new queue, but only once everything stored has been taken
 * (`iphoneQueueSync.ts`).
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
  skipStorage: DeviceStorage,
): Player & { bindAccount(owner?: string): Promise<void> } {
  let storage = device.storage
  let podcast = storedSettings(storage, skipStorage)
  let bookSpeed = storedSpeed(storage, 'bookSpeed')
  let state: PlayerState = { episode: null, ...podcast }
  const listeners = new Set<() => void>()
  let app: PlayerApp | null = null
  /** What waits to be done once native audio has been joined; null when it has. */
  let waiting: (() => void)[] | null = null
  /** What was last taken up of the loaded episode, and the command it was from; null until something is. */
  let last: { command: string | undefined; playing: boolean; position: number } | null = null
  /** The episode has played since it was loaded, as far as this page knows. */
  let hasPlayed = false
  /** The file's own length, once native code knows it. Only this bounds a seek: the feed's can be wrong. */
  let fileDuration: number | null = null
  /** The app's place for the loaded episode, as last taken account of: any other has come from elsewhere. */
  let knownPlace: number | null = null
  let selection = 0
  let sequences: ReturnType<typeof createSequenceSync> | undefined
  const discarded = new Set<string>()
  /** Runs out when an episode that had played has been silent for long enough to show as loading. */
  let graceTimer: ReturnType<typeof setTimeout> | null = null

  let checks: ReturnType<typeof setInterval> | undefined
  let pausedMove = false

  const commands = createCommands(audio, log, heard)
  const { send } = commands
  const stored = createStoredChanges(changes, log, books, {
    app: () => app,
    checkAgain,
    sequences: () => sequences,
    placeGiven(episodeId, position) {
      if (episodeId === state.episode?.id) knownPlace = position
    },
    placesChanged: () => listeners.forEach((listener) => listener()),
    allTaken() {
      adopt()
      queue.giveQueue()
    },
  })
  const { takeChanges } = stored
  const queue = createQueueSync(audio, send, { joined: () => !waiting, knownTaken: stored.knownTaken, checkAgain })

  function bookPreferences() {
    return { speed: bookSpeed, skip: podcast.skip, smartSpeed: false, voiceBoost: false }
  }

  function set(next: PlayerState) {
    if (next.episode?.id !== state.episode?.id) log.loaded(next.episode?.id ?? null)
    state = next
    if ((next.episode || next.book) && next.playing) checkAgain()
    listeners.forEach((listener) => listener())
  }

  function update(patch: Partial<Omit<LoadedState, 'episode' | 'book'>>) {
    if (state.episode || state.book) set({ ...state, ...patch })
  }

  /** Takes up what native code reports, unless it is from before the last command. */
  function heard(report: NativeAudioState) {
    if (!app || waiting || commands.isOutdated(report)) return
    take(report)
  }

  function take(report: NativeAudioState) {
    selection = report.selection
    queue.reported(report)
    stored.reported(report)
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
      offerPublisher: loaded.offerPublisher,
      undoSkip: loaded.undoSkip,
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

  function load(episode: PlayableEpisode, startAt: number, intent: 'cue' | 'play' | 'seek' | 'publisher', following?: PlayableEpisode[], caughtUp = false, expectedSelection?: number) {
    const play = intent !== 'cue'
    const publisher = intent === 'publisher'
    const localCopy = publisher ? null : localCopyOf(episode.id)
    const position = publisher ? 0 : Math.max(startAt, 0)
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
        ...(publisher && { publisher }),
        ...(intent === 'seek' && { manualSeek: true }),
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

  function watchPausedMove() {
    if (state.episode && !state.playing) {
      // The native five-second checkpoint can land just after an existing
      // read. Keep one complete interval after that read for a paused move.
      pausedMove = checks !== undefined
      checkAgain()
    }
  }

  function seekTo(seconds: number, relativeSeconds?: number) {
    if (!state.episode && !state.book) return
    const target = nativeTarget(state)
    const position = Math.min(Math.max(seconds, 0), fileDuration ?? (state.book?.duration || Infinity))
    watchPausedMove()
    update({ position })
    void send('seek', (command) => audio.seek({ ...command, ...target, position, relativeSeconds }))
  }

  function stepBy(seconds: number) {
    if (state.episode || state.book) seekTo(state.position + seconds, state.episode ? seconds : undefined)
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

  function discardPodcast(podcastId: string) {
    discarded.add(podcastId)
    if (state.episode?.podcastId === podcastId) stop()
    stored.forgetPodcast(podcastId)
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

  /** Leave a quiet library alone. A final read after playback catches the
   * last native checkpoint. A failed read, write or queue handoff rearms it. */
  function checkAgain() {
    if (!app || checks !== undefined) return
    checks = setInterval(() => {
      if (!pausedMove && !((state.episode || state.book) && state.playing)) stopChecking()
      pausedMove = false
      void takeChanges()
    }, SAVE_INTERVAL_MS)
  }

  function stopChecking() {
    clearInterval(checks)
    checks = undefined
    pausedMove = false
  }

  /**
   * Takes what is stored as the app goes to the background and as it comes
   * back, when it also asks where native audio has got to, and every so often
   * in between, or in the background if iOS lets JavaScript run there.
   */
  function watchPage() {
    const takeStored = () => void takeChanges()
    const visibilityChanged = () => {
      if (document.visibilityState !== 'hidden') stored.outdateReadings()
      void takeChanges()
      if (document.visibilityState !== 'hidden') audio.getState().then(heard, () => {})
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pagehide', takeStored)
    return () => {
      stopChecking()
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pagehide', takeStored)
    }
  }

  return {
    refreshBookStates: () => void books.refresh(),
    connect(newApp) {
      app = newApp
      const reread = () => {
        stored.outdateReadings()
        void takeChanges()
      }
      sequences = createSequenceSync(changes, newApp, books.owner, reread, copiedPodcasts(device.storage), discardPodcast)
      const stopBookSync = books.connect(reread)
      discarded.clear()
      stored.startOver()
      queue.startOver()
      void newApp.whenQueueKnown().then(() => {
        if (app !== newApp) return
        queue.isKnown()
        void takeChanges()
      })
      const acts: (() => void)[] = []
      waiting = acts
      // They may have been chosen since the player was last connected.
      storage = device.storage
      podcast = storedSettings(storage, skipStorage)
      bookSpeed = storedSpeed(storage, 'bookSpeed')
      set({ ...state, ...podcast })
      // Before asking for the state, so that no change after that is missed.
      const stopListening = audio.onState(heard)
      const joinWith = (report: NativeAudioState | null) => {
        // Disconnected meanwhile.
        if (waiting !== acts) return
        waiting = null
        queue.joinedNative()
        if (report) take(report)
        sendSpeed()
        sendSkip()
        sendAudioEffects()
        // A surviving player is authoritative. On a cold launch the journal can
        // be several episodes ahead of the last screen or ordinary history.
        const selectedShow = stored.selectedShow()
        if (report && !report.loaded && selectedShow) {
          const place = stored.place(selectedShow)
          const order = place && copiedSequence(storage, selectedShow, place.episodeId)
          if (order) {
            const caughtUp = place.sequenceState === 'caughtUp'
            load(order.episode, place.position, 'cue', caughtUp ? [] : order.following, caughtUp)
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
        queue.empty()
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
    play(episode, startAt = 0, intent) {
      whenJoined(() => {
        if (intent !== 'publisher' && state.episode && state.episode.id === episode.id && state.mode.kind === 'ordinary') {
          if (intent === 'seek') seekTo(startAt)
          playOn()
          return
        }
        load(episode, startAt, intent ?? 'play')
      })
    },
    syncSequences: podcasts => sequences?.receive(podcasts),
    sequencePlace: (podcastId) => stored.place(podcastId),
    clearSequence: podcastId => whenJoined(() => {
      const owner = books.owner()
      if (!owner) return
      const to = app
      void send('clearSequence', command => audio.clearSequence({ ...command, owner, podcastId })).then(done => {
        if (!done || app !== to || books.owner() !== owner) return
        stored.sequenceCleared(podcastId)
        void takeChanges()
      })
    }),
    continueInOrder: (episode, following) => whenJoined(() => {
      const place = stored.place(episode.podcastId)
      if (place?.episodeId !== episode.id) return
      // The card may still show the previous episode while native changes are in transit.
      if (state.episode && state.episode.podcastId === episode.podcastId && state.mode.kind === 'sequence') {
        if (!state.mode.caughtUp) playOn()
      } else load(episode, place.position, 'play', following, false, selection)
    }),
    selection: () => selection,
    playInOrder: (episode, following, expected = selection) =>
      whenJoined(() => load(episode, 0, 'play', following, false, expected)),
    restoreInOrder(episode, following) {
      if (!app || state.episode || state.book || stored.selectedShow() !== episode.podcastId) return
      const place = stored.place(episode.podcastId)
      if (place?.episodeId !== episode.id) return
      const caughtUp = place.sequenceState === 'caughtUp'
      load(episode, place.position, 'cue', caughtUp ? [] : following, caughtUp, selection)
    },
    cue: (episode) =>
      whenJoined(() => {
        // Not from where the app asked: changes may have been taken since. One that has since finished starts over.
        const selectedShow = stored.selectedShow()
        if (discarded.has(episode.podcastId) || (selectedShow && stored.place(selectedShow))) return
        if (!state.episode && !state.book) load(episode, app?.resumeFrom(episode.id) ?? 0, 'cue')
      }),
    resume: () => whenJoined(playOn),
    undoSkip: token => whenJoined(() => {
      if (!state.episode || token !== state.undoSkip) return
      watchPausedMove()
      update({ undoSkip: undefined })
      void send('undoSkip', command => audio.undoSkip({ ...command, token })).then(takeChanges)
    }),
    playPublisher: () => whenJoined(() => {
      if (!state.episode || !state.failed || !state.offerPublisher) return
      const episodeId = state.episode.id
      hasPlayed = false
      void send('play', command => audio.play({ ...command, episodeId, publisher: true, localCopy: null }))
    }),
    pause: () =>
      whenJoined(() => {
        if ((!state.episode && !state.book) || state.failed) return
        silent(false)
        update({ playing: false, loading: false })
        void send('pause', audio.pause)
      }),
    seekTo: (seconds) => whenJoined(() => seekTo(seconds)),
    skipBack: () => whenJoined(() => stepBy(-state.skip.back)),
    skipForward: () => whenJoined(() => stepBy(state.skip.forward)),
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
      queue.setUpcoming(next)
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
      storeSetting(skipStorage, 'skip', state.skip)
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
      stored.forgetPodcast(podcastId)
    },
    async bindAccount(owner) {
      storage = device.storage
      if (!owner) {
        app = null
        stored.forgetAccount()
        waiting = null
        queue.forget()
        forget()
      }
      await audio.bindAccount({ command: commands.next(), owner })
    },
  }
}
