import type { Command, NativeAudioState, NativeEvent, NativeLoaded } from './native/audio'
import type { NativeBridge } from './native/bridge'
import type { StoredChanges } from './native/changes'
import {
  isSkipSeconds,
  PLAY_ON_GRACE_MS,
  SAVE_INTERVAL_MS,
  storedSkip,
  storedSpeed,
  storeSkip,
  storeSpeed,
  toSpeedStep,
} from './player'
import type {
  LoadedState,
  PlayableEpisode,
  PlaybackLog,
  Player,
  PlayerApp,
  PlayerState,
  SkipDirection,
  UpcomingEpisode,
} from './services'

/** Tells this page's commands from any other's. Not `crypto.randomUUID`, which needs a secure page. */
const PAGE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let commandsGiven = 0

/** An answer from the phone's storage takes a moment. After this long, JavaScript was probably stopped meanwhile. */
const READING_LATE_MS = 5_000

/** iOS refuses plain `http`, so this is asked for over `https`, as a browser asks for what is on a page that is. */
function overHttps(address: string): string {
  if (!/^http:/i.test(address) || !URL.canParse(address)) return address
  const url = new URL(address)
  url.protocol = 'https:'
  return url.href
}

/** The episode as native code is given it. Its artwork is for the lock screen. */
const forNative = (episode: PlayableEpisode): PlayableEpisode => ({
  ...episode,
  enclosureUrl: overHttps(episode.enclosureUrl),
  artworkUrl: episode.artworkUrl && overHttps(episode.artworkUrl),
})

/** Why a command was refused: Capacitor's code for it, if it gave one. Not its message, which could hold an address. */
function refusal(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : 'no reason given'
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
 * gives the app what is stored (`takeChanges`), each change with the time it
 * was made, when the web's player would save the position, and whenever
 * JavaScript may have been stopped.
 *
 * Native code holds the queue too, and moves on through it by itself. This
 * gives it each new queue, but only once everything stored has been taken. It
 * passes on to the app what native code says has ended or been taken from the
 * queue, with the times that happened. That doesn't outlast the app (ticket 11).
 *
 * Every episode is streamed: until ticket 13, stored copies are the web's,
 * which native code can't play.
 */
export function createIphonePlayer({ audio, changes }: Pick<NativeBridge, 'audio' | 'changes'>, log: PlaybackLog): Player {
  let state: PlayerState = { episode: null, speed: storedSpeed(), skip: storedSkip() }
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
  /** What was last taken up of the loaded episode, and the command it was from; null until something is. */
  let last: { command: string | undefined; playing: boolean; position: number } | null = null
  /** The episode has played since it was loaded, as far as this page knows. */
  let hasPlayed = false
  /** The file's own length, once native code knows it. Only this bounds a seek: the feed's can be wrong. */
  let fileDuration: number | null = null
  /** The app's place for the loaded episode, as last taken account of: any other has come from elsewhere. */
  let knownPlace: number | null = null
  /** The stored changes that this app has been given, by their IDs. */
  let taken = new Set<string>()
  /** What native code says has happened that this app has been told of, by their IDs. */
  let known = new Set<string>()
  /** Those of the changes, and of any app's before it, that the backend has answered: they are to be removed from the phone. */
  const answered = new Set<string>()
  /** Goes up whenever what is being read may be out of date: changes were forgotten, or JavaScript may have been stopped. */
  let readingsOutdated = 0
  /** The last reading failed. Only the first in a row is worth a line. */
  let readingFails = false
  /** Runs out when an episode that had played has been silent for long enough to show as loading. */
  let graceTimer: ReturnType<typeof setTimeout> | null = null

  function set(next: PlayerState) {
    if (next.episode?.id !== state.episode?.id) log.loaded(next.episode?.id ?? null)
    state = next
    listeners.forEach((listener) => listener())
  }

  function update(patch: Partial<Omit<LoadedState, 'episode'>>) {
    if (state.episode) set({ ...state, ...patch })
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
    show(report)
    report.events.forEach(happened)
  }

  function show({ command, loaded }: NativeAudioState) {
    if (!loaded) {
      if (state.episode) forget()
      return
    }
    const { episode, status, position, duration } = loaded
    const playing = status === 'playing' || status === 'waiting'
    // Native code has moved on to it or this page didn't load it, or it plays on as the one asked for wasn't loaded.
    const joining = state.episode?.id !== episode.id
    const before = joining ? null : last
    const failed = status === 'failed'
    const failedBefore = !joining && state.episode !== null && state.failed
    last = { command, playing, position }
    if (joining) joined(loaded)
    if (status === 'playing') hasPlayed = true
    fileDuration = duration ?? null
    set({
      episode: joining || !state.episode ? episode : state.episode,
      playing,
      position,
      duration: fileDuration ?? episode.durationSeconds,
      loading: silent(status === 'waiting'),
      failed,
      speed: state.speed,
      skip: state.skip,
    })
    if (failed && !failedBefore) {
      log.record(`player failed at ${position.toFixed(1)}: ${loaded.error ?? 'no reason given'}`)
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

  /** Tells the app, once, of something that native code did by itself, with the time it happened. */
  function happened(event: NativeEvent) {
    const to = app
    if (!to || known.has(event.id)) return
    // First: told of it, the app may say what the queue is now before it returns.
    known.add(event.id)
    const { id, episodeId, podcastId } = event
    const changedAt = new Date(event.at).toISOString()
    if (event.kind === 'finished') {
      if (episodeId === state.episode?.id) knownPlace = event.position
      to.saveListeningState({ id: episodeId, podcastId }, { positionSeconds: event.position, played: true }, changedAt)
    } else {
      to.takenFromQueue({ id: episodeId, podcastId }, changedAt)
    }
    void to.whenSaved(episodeId).then(() => send('eventsHandled', (command) => audio.eventsHandled({ ...command, ids: [id] })))
  }

  /**
   * Whether an episode shown as playing is to show as loading, now that it is
   * silent or not. One that had played usually carries on within a moment,
   * and a flash of loading would only be noise.
   */
  function silent(isSilent: boolean): boolean {
    if (isSilent && hasPlayed && !(state.episode && state.loading)) {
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
    if (!to) return
    let stored: StoredChanges
    try {
      stored = await changes.read()
      readingFails = false
    } catch (error) {
      if (!readingFails) log.record(`stored changes not read: ${refusal(error)}`)
      readingFails = true
      return
    }
    if (app !== to) return
    // The page can still be hidden once JavaScript runs again, so being shown again isn't the only sign.
    if (readingsOutdated !== outdated || Date.now() - askedAt > READING_LATE_MS) return takeChanges()
    removeChanges(stored.changes.map(({ id }) => id).filter((id) => answered.has(id)))
    for (const change of stored.changes) {
      // A later version of the app, since replaced by this one, may have stored kinds that this one doesn't know.
      if (taken.has(change.id) || change.kind !== 'position') continue
      taken.add(change.id)
      if (change.episodeId === state.episode?.id) knownPlace = change.position
      const episode = { id: change.episodeId, podcastId: change.podcastId }
      to.saveListeningState(episode, { positionSeconds: change.position }, new Date(change.at).toISOString())
      void to.whenSaved(change.episodeId).then(() => {
        answered.add(change.id)
        removeChanges([change.id])
      })
    }
    adopt()
    giveQueue()
  }

  /** Gives native code the queue, if it has changed. Only `takeChanges` is to do this, once it has taken them all. */
  function giveQueue() {
    if (waiting || !queueIsNew) return
    queueIsNew = false
    const queue = upcoming.map(({ episode, startAt }) => ({ episode: forNative(episode), position: Math.max(startAt, 0) }))
    void send('setQueue', (command) => audio.setQueue({ ...command, queue, known: [...known] })).then((done) => {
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
    if (!app || waiting || !state.episode || state.playing || state.failed) return
    if (document.visibilityState === 'hidden') return
    const position = app.resumeFrom(state.episode.id)
    if (position === null || position === knownPlace) return
    knownPlace = position
    update({ position })
    void send('adopt', (command) => audio.adopt({ ...command, position }))
  }

  function forget() {
    silent(false)
    last = null
    set({ episode: null, speed: state.speed, skip: state.skip })
  }

  function whenJoined(act: () => void) {
    if (waiting) waiting.push(act)
    else act()
  }

  function load(episode: PlayableEpisode, startAt: number, play: boolean) {
    const position = Math.max(startAt, 0)
    silent(false)
    last = null
    hasPlayed = false
    fileDuration = null
    knownPlace = app?.resumeFrom(episode.id) ?? null
    set({
      episode,
      playing: play,
      position,
      duration: episode.durationSeconds,
      loading: play,
      failed: false,
      speed: state.speed,
      skip: state.skip,
    })
    // Native code has then stored where the one before got to.
    void send('load', (command) => audio.load({ ...command, episode: forNative(episode), position, play })).then(takeChanges)
  }

  function playOn() {
    if (!state.episode || state.playing) return
    if (state.failed) hasPlayed = false
    update({ playing: true, loading: silent(true), failed: false })
    void send('play', audio.play)
  }

  function seekTo(seconds: number) {
    if (!state.episode) return
    const position = Math.min(Math.max(seconds, 0), fileDuration ?? Infinity)
    update({ position })
    void send('seek', (command) => audio.seek({ ...command, position }))
  }

  function stop() {
    if (!state.episode) return
    forget()
    void send('stop', audio.stop).then(takeChanges)
  }

  function sendSpeed() {
    const { speed } = state
    void send('setSpeed', (command) => audio.setSpeed({ ...command, speed }))
  }

  /** Native code skips by these from the lock screen, while JavaScript is stopped. */
  function sendSkip() {
    const { skip } = state
    void send('setSkip', (command) => audio.setSkip({ ...command, ...skip }))
  }

  /**
   * Takes what is stored as the app goes to the background and as it comes
   * back, when it also asks where native audio has got to, and every so often
   * in between, or in the background if iOS lets JavaScript run there.
   */
  function watchPage() {
    const visibilityChanged = () => {
      if (document.visibilityState !== 'hidden') readingsOutdated++
      void takeChanges()
      if (document.visibilityState !== 'hidden') audio.getState().then(heard, () => {})
    }
    const timer = setInterval(takeChanges, SAVE_INTERVAL_MS)
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pagehide', takeChanges)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pagehide', takeChanges)
    }
  }

  return {
    keepsPlace: true,

    connect(newApp) {
      app = newApp
      taken = new Set()
      known = new Set()
      const acts: (() => void)[] = []
      waiting = acts
      // They may have been chosen since the player was last connected.
      set({ ...state, speed: storedSpeed(), skip: storedSkip() })
      // Before asking for the state, so that no change after that is missed.
      const stopListening = audio.onState(heard)
      const joinWith = (report: NativeAudioState | null) => {
        // Disconnected meanwhile.
        if (waiting !== acts) return
        waiting = null
        if (report) take(report)
        sendSpeed()
        sendSkip()
        acts.forEach((act) => act())
      }
      // First, so that what waits, such as an episode to load, starts from the place last stored.
      takeChanges()
        .then(() => audio.getState())
        .then(joinWith, () => joinWith(null))
      const stopWatchingPage = watchPage()
      return () => {
        waiting = null
        stopListening()
        stopWatchingPage()
        // Even if it has not been joined yet, so this page doesn't know of anything loaded.
        forget()
        void send('stop', audio.stop)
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

    play(episode, startAt = 0) {
      whenJoined(() => {
        if (state.episode?.id === episode.id) {
          playOn()
          return
        }
        load(episode, startAt, true)
      })
    },
    cue: (episode, startAt) =>
      whenJoined(() => {
        // Changes may have been taken since this was asked for.
        if (!state.episode) load(episode, app?.resumeFrom(episode.id) ?? startAt, false)
      }),
    resume: () => whenJoined(playOn),
    pause: () =>
      whenJoined(() => {
        if (!state.episode || state.failed) return
        silent(false)
        update({ playing: false, loading: false })
        void send('pause', audio.pause)
      }),
    seekTo: (seconds) => whenJoined(() => seekTo(seconds)),
    skipBack: () => whenJoined(() => state.episode && seekTo(state.position - state.skip.back)),
    skipForward: () => whenJoined(() => state.episode && seekTo(state.position + state.skip.forward)),
    skipToNext: () =>
      whenJoined(() => {
        // Once native code has the latest queue, if that can be given.
        void takeChanges().then(() => send('next', audio.next))
      }),
    setUpcoming(next) {
      upcoming = next
      queueIsNew = true
      whenJoined(() => void takeChanges())
    },

    setSpeed(requested) {
      if (!Number.isFinite(requested)) return
      set({ ...state, speed: toSpeedStep(requested) })
      storeSpeed(state.speed)
      whenJoined(sendSpeed)
    },
    setSkip(direction: SkipDirection, seconds) {
      if (!isSkipSeconds(seconds)) return
      set({ ...state, skip: { ...state.skip, [direction]: seconds } })
      storeSkip(state.skip)
      whenJoined(sendSkip)
    },

    adoptSavedPosition: () => whenJoined(() => void takeChanges()),
    stop: () => whenJoined(stop),
    forgetChanges(podcastId) {
      readingsOutdated++
      if (podcastId === undefined) {
        // Even if it has not been joined yet, so this page doesn't know of anything loaded.
        forget()
        void send('stop', audio.stop)
        void send('eventsHandled', audio.eventsHandled)
      }
      // After any stop, which stores where the episode got to.
      changes
        .forget({ podcastId })
        .catch((error: unknown) => log.record(`stored changes not forgotten: ${refusal(error)}`))
    },
  }
}
