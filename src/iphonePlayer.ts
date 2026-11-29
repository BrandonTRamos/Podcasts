import type { Command, NativeAudioState, NativeLoaded } from './native/audio'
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
  PlayedTo,
  Player,
  PlayerApp,
  PlayerState,
  SkipDirection,
  UpcomingEpisode,
} from './services'

/** Tells this page's commands from any other's. Not `crypto.randomUUID`, which needs a secure page. */
const PAGE = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
let commandsGiven = 0

/**
 * The episode as native code is given it. iOS refuses plain `http`, so it is
 * asked for over `https`, as a browser asks for audio on a page that is.
 */
function forNative(episode: PlayableEpisode): PlayableEpisode {
  if (!/^http:/i.test(episode.enclosureUrl) || !URL.canParse(episode.enclosureUrl)) return episode
  const url = new URL(episode.enclosureUrl)
  url.protocol = 'https:'
  return { ...episode, enclosureUrl: url.href }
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
 * It saves the position when the web's player does. What native code did
 * while JavaScript was stopped is saved when JavaScript next hears of it. An
 * episode that ended then is marked played, and the next one starts, only
 * then too (tickets 09 to 11 change this).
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
  /** What it was last told of the upcoming queue, less what it has taken since. */
  let upcoming: readonly UpcomingEpisode[] = []
  /** What was last taken up of the loaded episode, and the command it was from; null until something is. */
  let last: { command: string | undefined; playing: boolean; position: number; ended: boolean } | null = null
  /** The episode has played since it was loaded, as far as this page knows. */
  let hasPlayed = false
  /** The file's own length, once native code knows it. Only this bounds a seek: the feed's can be wrong. */
  let fileDuration: number | null = null
  /** The loaded episode's position as last saved, or as it was opened at. */
  let savedPosition = 0
  let lastSaveAt = 0
  /** The stored changes that this app has been given, by their IDs. */
  let taken = new Set<string>()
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

  function send(name: string, call: (options: Command) => Promise<NativeAudioState>) {
    const command = `${PAGE}-${++commandsGiven}`
    lastCommand = command
    call({ command }).then(heard, (error: unknown) => {
      log.record(`native ${name} not done: ${error instanceof Error ? error.message : 'no reason given'}`)
      if (lastCommand !== command) return
      // No report will name it, so show what native code is really doing.
      lastCommand = null
      audio.getState().then(heard, () => {})
    })
  }

  /** Takes up what native code reports, unless it is from before the last command. */
  function heard(report: NativeAudioState) {
    if (!app || waiting || (lastCommand !== null && report.command !== lastCommand)) return
    take(report)
  }

  function take({ command, loaded }: NativeAudioState) {
    if (!loaded) {
      if (state.episode) forget()
      return
    }
    const { episode, status, position, duration } = loaded
    const playing = status === 'playing' || status === 'waiting'
    // One that this page didn't load, or that plays on as the one it asked for in its place was not loaded.
    const joining = state.episode?.id !== episode.id
    const before = joining ? null : last
    const failed = status === 'failed'
    const failedNow = failed && (joining || !(state.episode && state.failed))
    last = { command, playing, position, ended: loaded.ended }
    if (joining) joined(loaded)
    if (status === 'playing') hasPlayed = true
    fileDuration = duration ?? null
    set({
      episode: joining || !state.episode ? episode : state.episode,
      playing,
      position,
      duration: fileDuration ?? episode.durationSeconds,
      loading: silent(status === 'waiting'),
      failed: failed && !failedNow,
      speed: state.speed,
      skip: state.skip,
    })
    if (failedNow) {
      log.record(`player failed at ${position.toFixed(1)}: ${loaded.error ?? 'no reason given'}`)
      // Nothing is saved for a failed episode, so its place is saved first.
      save()
      update({ failed })
      return
    }
    if (loaded.ended) {
      // Once, even if native code can't be told that it has been dealt with.
      if (!before?.ended) ended(position)
      return
    }
    // It moved with no command to move it, as it does while JavaScript is stopped.
    const movedByItself = before !== null && before.command === command && before.position !== position
    if (!playing && (joining || before?.playing || movedByItself)) save()
    else if (playing && Date.now() - lastSaveAt >= SAVE_INTERVAL_MS) save()
  }

  /** The player takes up an episode that native code has loaded, in place of any it showed. */
  function joined({ status, position, savedPosition: saved }: NativeLoaded) {
    silent(false)
    hasPlayed = false
    savedPosition = saved
    lastSaveAt = 0
    log.record(`player joined native audio, ${status} at ${position.toFixed(1)}`)
  }

  /** The episode has played to its end: it is played, and the next one queued starts. */
  function ended(position: number) {
    save({ positionSeconds: position, played: true })
    const next = takeNextOther()
    if (next) load(next.episode, next.startAt, true)
  }

  /** The next upcoming episode other than the one loaded, which, if queued too, leaves the queue. */
  function takeNextOther(): UpcomingEpisode | null {
    for (;;) {
      if (upcoming.length === 0) return null
      const [next, ...rest] = upcoming
      // Dropped here first: told of it, the app may say what the queue is now before it returns.
      upcoming = rest
      app?.takenFromQueue(next.episode.id)
      if (next.episode.id !== state.episode?.id) return next
    }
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

  /** Saves the place, if it has moved since it was last saved, and has native code keep that it is. */
  function save(playedTo?: PlayedTo) {
    if (!state.episode || state.failed) return
    const positionSeconds = playedTo?.positionSeconds ?? state.position
    if (!playedTo?.played && positionSeconds === savedPosition) return
    lastSaveAt = Date.now()
    app?.saveListeningState(state.episode, playedTo ?? { positionSeconds })
    noteSaved(positionSeconds, playedTo?.played ?? false)
  }

  function noteSaved(position: number, ended: boolean) {
    savedPosition = position
    send('saved', (command) => audio.saved({ ...command, position, ended }))
  }

  /**
   * Gives the app the changes stored on the phone that it hasn't had yet, each
   * with its own time. Each is removed from the phone once the backend has it.
   */
  async function takeChanges() {
    const to = app
    if (!to) return
    let stored: StoredChanges
    try {
      stored = await changes.read()
    } catch (error) {
      log.record(`stored changes not read: ${error instanceof Error ? error.message : 'no reason given'}`)
      return
    }
    if (app !== to) return
    for (const change of stored.changes) {
      if (taken.has(change.id)) continue
      taken.add(change.id)
      const episode = { id: change.episodeId, podcastId: change.podcastId }
      to.saveListeningState(episode, { positionSeconds: change.position }, new Date(change.at).toISOString())
      void to.whenSaved(change.episodeId).then(() => changes.remove({ ids: [change.id] }))
    }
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
    savedPosition = position
    lastSaveAt = Date.now()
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
    send('load', (command) => audio.load({ ...command, episode: forNative(episode), position, play }))
  }

  function playOn() {
    if (!state.episode || state.playing) return
    if (state.failed) hasPlayed = false
    update({ playing: true, loading: silent(true), failed: false })
    send('play', audio.play)
  }

  function seekTo(seconds: number) {
    if (!state.episode) return
    const position = Math.min(Math.max(seconds, 0), fileDuration ?? Infinity)
    update({ position })
    send('seek', (command) => audio.seek({ ...command, position }))
  }

  function stop() {
    if (!state.episode) return
    forget()
    send('stop', audio.stop)
  }

  function sendSpeed() {
    const { speed } = state
    send('setSpeed', (command) => audio.setSpeed({ ...command, speed }))
  }

  /** Saves the place as the app goes to the background, and asks where native audio has got to as it comes back. */
  function watchPage() {
    const leaving = () => whenJoined(save)
    const visibilityChanged = () => {
      if (document.visibilityState === 'hidden') leaving()
      else audio.getState().then(heard, () => {})
    }
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('pagehide', leaving)
    return () => {
      document.removeEventListener('visibilitychange', visibilityChanged)
      window.removeEventListener('pagehide', leaving)
    }
  }

  return {
    connect(newApp) {
      app = newApp
      taken = new Set()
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
        acts.forEach((act) => act())
      }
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
        send('stop', audio.stop)
        upcoming = []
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
        save()
        load(episode, startAt, true)
      })
    },
    cue: (episode, startAt) => whenJoined(() => state.episode || load(episode, startAt, false)),
    resume: () => whenJoined(playOn),
    pause: () =>
      whenJoined(() => {
        if (!state.episode || state.failed) return
        silent(false)
        update({ playing: false, loading: false })
        send('pause', audio.pause)
      }),
    seekTo: (seconds) => whenJoined(() => seekTo(seconds)),
    skipBack: () => whenJoined(() => state.episode && seekTo(state.position - state.skip.back)),
    skipForward: () => whenJoined(() => state.episode && seekTo(state.position + state.skip.forward)),
    skipToNext: () =>
      whenJoined(() => {
        const next = takeNextOther()
        if (!next) return
        save()
        load(next.episode, next.startAt, true)
      }),
    setUpcoming(next) {
      upcoming = next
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
    },

    adoptSavedPosition: (episodeId, seconds) =>
      whenJoined(() => {
        if (!state.episode || state.episode.id !== episodeId || state.playing || state.failed) return
        if (seconds === savedPosition) return
        seekTo(seconds)
        noteSaved(seconds, false)
      }),
    stop: () => whenJoined(stop),
  }
}
