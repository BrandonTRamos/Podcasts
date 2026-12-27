import type { NativeAudio, NativeAudioState, NativeChapter, NativeLoaded, NativeUpcomingEpisode } from '../native/audio'
import type { FakeNativeChanges, NewChange } from './fakeNativeChanges'
import type { SkipSeconds } from '../services'

/**
 * Stands in for `AudioPlugin.swift` and the player behind it. Answers a tick
 * later, as native code does. It stores each episode that finishes or is taken
 * from the queue, and the place wherever it plays to, as if it were always
 * time to.
 */
export class FakeNativeAudio {
  /** What is loaded, or null. */
  loaded: NativeLoaded | null = null
  /** The upcoming queue that native code holds. */
  queue: NativeUpcomingEpisode[] = []
  #following?: NativeUpcomingEpisode[]
  /** Each queue that native code was given, oldest first. */
  readonly queuesGiven: NativeUpcomingEpisode[][] = []
  /** Where the stored copy is that native code was last told of, for what is loaded. */
  localCopy: string | null = null
  speed = 1
  #podcast = { speed: 1, smartSpeed: false, voiceBoost: false }
  /** What the lock screen's skip buttons move by, or null until native code is told. */
  skip: SkipSeconds | null = null
  voiceBoost = false
  smartSpeed = false
  automaticAdSkipping = false
  publisherOnly = false
  manualPosition?: number
  relativeSeconds?: number
  /** The name of each call made, in order, but those that only read. */
  readonly calls: string[] = []
  #command: string | undefined
  #controls = 0
  #inBackground = false
  #listeners = new Set<(state: NativeAudioState) => void>()
  #failNext: string | null = null
  #refuseAudio = false
  /** What is still on its way to JavaScript, or null while nothing is held. */
  #held: (() => void)[] | null = null
  /** The commands still on their way to native code, or null while none are held. */
  #heldCommands: (() => void)[] | null = null
  readonly #changes: FakeNativeChanges
  /** The place as last stored, or as loaded or adopted. */
  #storedPlace = 0
  #owner = ''
  #finishedOrTaken = 0
  #bookChanges = 0
  #sequenceSeeks = 0
  #selection = 0

  readonly #copyOf: (id: string) => string | null

  constructor(changes: FakeNativeChanges, copyOf: (id: string) => string | null) {
    this.#copyOf = copyOf
    this.#changes = changes
    changes.detachSequence = podcastId => {
      if (this.#detachSequence(podcastId)) this.#report({})
    }
    changes.adopted = (owner, state) => {
      if (owner !== this.#owner || this.loaded?.book?.id !== state.bookId || this.loaded.status !== 'paused') return
      this.#storedPlace = state.position
      this.#report({ position: state.position, bookFinished: state.finished })
    }
  }

  /** Disconnect can arrive before a new page has joined native audio. */
  stopBook() {
    if (this.loaded?.book) this.#stop()
  }

  #stop() {
    this.#storePlace()
    this.#selection++
    this.loaded = null
    this.publisherOnly = false
    this.#following = undefined
    Object.assign(this, this.#podcast)
  }

  /** The native audio as one page sees it, until that page is no longer open. */
  forPage(page: { open: boolean }): NativeAudio {
    const target = (item: { episodeId?: string; bookId?: string }) => [item.episodeId, item.bookId] as const
    const gone = () => new Promise<NativeAudioState>(() => {})
    const checkRefusal = (name: string) => {
      if (this.#failNext !== name) return
      this.#failNext = null
      // Whatever an error says, an address among it, must stay out of the log.
      throw Object.assign(new Error('Not done: https://media.example.com/ep1.mp3'), { code: 'UNAVAILABLE' })
    }
    /** `episodeId` is which episode it is for, if it is for just one: checked when the command arrives, as native code does. */
    const command = async (name: string, id: string, act: () => void, episodeId?: string, bookId?: string) => {
      const heldCommands = this.#heldCommands
      if (heldCommands) await new Promise<void>((resolve) => heldCommands.push(resolve))
      if (!page.open) return gone()
      this.calls.push(name)
      checkRefusal(name)
      this.#command = id
      if (
        bookId !== undefined
          ? bookId === this.loaded?.book?.id
          : episodeId === undefined || episodeId === this.loaded?.episode?.id
      )
        act()
      return this.#state()
    }
    function requireListener(owner: string, active: string | undefined) {
      if (!page.open) throw Object.assign(new Error('Page replaced'), { code: 'REPLACED' })
      if (!owner) throw Object.assign(new Error('Missing owner'), { code: 'INVALID' })
      if (owner !== active) throw Object.assign(new Error('Account changed'), { code: 'OWNER_MISMATCH' })
    }
    return {
      setAutomaticAdSkipping: async ({ owner, enabled }) => {
        requireListener(owner, this.#changes.episodeOwner)
        checkRefusal('setAutomaticAdSkipping')
        this.automaticAdSkipping = enabled
      },
      configurePrepared: async ({ owner }) => requireListener(owner, this.#changes.episodeOwner),
      bindAccount: ({ command: id, owner }) =>
        command('bindAccount', id, () => {
          if (!owner || this.#changes.episodeOwner !== owner) {
            this.#stop()
            this.queue = []
            this.#controls++
            this.automaticAdSkipping = false
            this.#changes.episodeOwner = owner
          }
        }),
      loadBook: ({ command: id, book, owner, speed }) =>
        command('loadBook', id, () => {
          if (owner !== this.#changes.episodeOwner) return
          this.#storePlace()
          this.#selectSequence()
          this.localCopy = null
          this.publisherOnly = false
          this.#following = undefined
          this.speed = speed
          this.voiceBoost = false
          this.smartSpeed = false
          this.#owner = owner
          const saved = this.#changes.stored.findLast(
            (change) => change.kind === 'book' && change.owner === owner && change.bookId === book.id,
          )
          this.#storedPlace = saved?.kind === 'book' ? saved.position : 0
          this.#selection++
          this.loaded = {
            book, position: this.#storedPlace, status: 'paused',
            bookFinished: saved?.kind === 'book' && saved.finished,
          }
        }),
      load: ({ command: id, episode, position, play, localCopy, following, caughtUp, expectedSelection, manualSeek, publisher }) =>
        command('load', id, () => {
          if (expectedSelection !== undefined && this.#selection !== expectedSelection) return
          this.#storePlace()
          this.manualPosition = manualSeek ? position : undefined
          if (play) this.#selectSequence(following && episode.podcastId)
          this.#following = following?.map((episode) => ({ episode, position: 0, localCopy: null }))
          if (following) {
            this.#load({ episode, position, localCopy }, play)
            if (caughtUp) this.#change({ caughtUp })
            return
          }
          if (play) this.queue = this.queue.filter((queued) => queued.episode.id !== episode.id)
          if (publisher || episode.id !== this.loaded?.episode?.id) this.#load({ episode, position, localCopy }, play, publisher)
          else if (play) {
            if (manualSeek) this.#seek(position)
            delete this.loaded.sequenceNext
            delete this.loaded.stopsAfterCurrent
            delete this.loaded.caughtUp
            this.#play(localCopy)
          }
        }),
      play: ({ command: id, localCopy, publisher, ...item }) => command('play', id, () => {
        if (publisher) {
          if (!this.loaded?.offerPublisher || this.loaded.status !== 'failed') return
          this.publisherOnly = true
          this.#change({ position: 0, offerPublisher: undefined })
        }
        this.#play(localCopy)
      }, ...target(item)),
      pause: ({ command: id }) =>
        command('pause', id, () => {
          this.#storePlace()
          if (this.loaded?.status !== 'failed') this.#change({ status: 'paused' })
        }),
      undoSkip: ({ command: id, token }) => command('undoSkip', id, () => {
        if (!this.automaticAdSkipping || token !== this.#skip?.token || token !== this.loaded?.undoSkip) return
        this.#seek(this.#skip.start)
      }),
      seek: ({ command: id, position, relativeSeconds, ...item }) =>
        command(
          'seek',
          id,
          () => this.#seek(position, relativeSeconds),
          ...target(item),
        ),
      adopt: ({ command: id, episodeId, position }) =>
        command(
          'adopt',
          id,
          () => {
            if (this.loaded?.status === 'playing' || this.loaded?.status === 'waiting') return
            this.#storedPlace = position
            this.#change({ position })
          },
          episodeId,
        ),
      setSpeed: ({ command: id, speed }) =>
        command('setSpeed', id, () => {
          this.speed = speed
          if (!this.loaded?.book) this.#podcast.speed = speed
        }),
      setSkip: ({ command: id, back, forward }) => command('setSkip', id, () => void (this.skip = { back, forward })),
      setAudioEffects: ({ command: id, voiceBoost, smartSpeed }) =>
        command('setAudioEffects', id, () => {
          this.#podcast = { ...this.#podcast, voiceBoost, smartSpeed }
          if (this.loaded?.book) return
          this.voiceBoost = voiceBoost
          this.smartSpeed = smartSpeed
        }),
      stop: ({ command: id, ...item }) =>
        command(
          'stop',
          id,
          () => {
            if ('episodeId' in item && this.#following) this.#selectSequence()
            this.#stop()
          },
          ...target(item),
        ),
      setQueue: ({ command: id, queue, known }) =>
        command('setQueue', id, () => {
          this.queuesGiven.push(queue)
          const unknown = this.#changes.stored.filter((change) => change.owner === this.#changes.episodeOwner && change.kind === 'taken' && !known.includes(change.id))
          this.queue = queue.filter(({ episode }) => !unknown.some(({ episodeId }) => episodeId === episode.id))
        }),
      clearSequence: ({ command: id, owner, podcastId }) =>
        command('clearSequence', id, () => {
          if (this.#changes.episodeOwner !== owner) return
          const saved = this.#changes.stored.findLast(c => c.kind === 'sequence' && c.owner === owner && c.podcastId === podcastId)
          if (saved?.kind === 'sequence') {
            this.#changes.store({
              kind: 'sequence', owner, podcastId, episodeId: saved.episodeId, position: saved.position,
              subscription: saved.subscription, sequenceState: 'cleared', at: Date.now(),
            })
          }
          this.#detachSequence(podcastId)
        }),
      next: ({ command: id, episodeId }) => command('next', id, () => this.#moveOn(), episodeId),
      getState: async () => {
        if (!page.open) return gone()
        const state = this.#state()
        await this.#arrival()
        return state
      },
      onState: (listener) => {
        this.#listeners.add(listener)
        return () => void this.#listeners.delete(listener)
      },
    }
  }

  forgetListeners() {
    this.#listeners.clear()
  }

  /** Sound comes out, the file's length now known if given, and the episode plays on to this position. */
  playTo(position: number, duration = this.loaded?.duration) {
    this.#report({ status: 'playing', position, duration })
  }

  /** The loaded file is ready, and its length known, though no sound has come out yet. */
  learnLength(duration: number) {
    this.#report({ duration })
  }

  /**
   * Native code has read these chapters from the loaded file, as it does off
   * the main queue some time after the file is ready.
   */
  readChapters(chapters: NativeChapter[]) {
    this.#report({ chapters })
  }

  /** Playback has run out of audio, and waits for more. */
  stall() {
    this.#report({ status: 'waiting' })
  }

  /** It pauses, though JavaScript never asked: a call, or the lock screen. */
  pauseByItself(position = this.loaded?.position ?? 0) {
    this.#report({ status: 'paused', position })
  }

  /** Native code plays on by itself, from where it is, as iOS says to after an interruption. No sound comes out yet. */
  carryOn() {
    this.#report({ status: 'waiting' })
  }

  /**
   * A control is used on the lock screen, or a button on headphones. Native
   * code acts on it alone, and JavaScript hears only of what that changed.
   */
  dispatchControl(control: 'skipForward') {
    const installed = this.#controls
    return () => {
      if (installed === this.#controls) this.useControl(control)
    }
  }

  useControl(control: 'play' | 'pause' | 'skipBack' | 'skipForward' | 'next') {
    if (!this.loaded) throw new Error('The controls are off with nothing loaded')
    if (control === 'play') {
      if (this.loaded.bookFinished) this.#play(null)
      return this.#report({ status: 'waiting' })
    }
    if (control === 'pause') return this.#report({ status: 'paused' })
    if (control === 'next') {
      if (this.loaded.book) return
      if (!this.#moveOn()) throw new Error('The next button is off with nothing else queued')
      return this.#report({})
    }
    if (!this.skip) throw new Error('Native code has not been told how far to skip')
    this.scrubTo(this.loaded.position + (control === 'skipBack' ? -this.skip.back : this.skip.forward))
  }

  /** The lock screen's scrubber is moved here. */
  scrubTo(position: number) {
    this.#seek(Math.min(Math.max(position, 0), this.loaded?.duration ?? this.loaded?.book?.duration ?? Infinity))
    this.#report({})
  }

  /** Delivers the state change from an audible automatic skip. */
  skippedAd(token: string, start: number, end: number) {
    this.#skip = { token, start }
    this.#report({ position: end, undoSkip: token })
  }

  #skip?: { token: string; start: number }

  #seek(position: number, relativeSeconds?: number) {
    this.manualPosition = position
    this.relativeSeconds = relativeSeconds
    if (!this.loaded?.book) {
      this.#change({ position, caughtUp: undefined, undoSkip: undefined })
      if (this.loaded?.sequenceNext !== undefined) {
        this.#storePlace()
        this.#sequenceSeeks++
      }
      return
    }
    const end = this.loaded.duration ?? this.loaded.book.duration
    this.#change({
      position, bookFinished: false,
      status: end > 0 && position >= end ? 'paused' : this.loaded.status,
    })
    this.#storePlace(true)
  }

  /** The episode plays to its end, and native code starts the next one queued, if any. */
  playToEnd() {
    if (!this.loaded) throw new Error('Nothing loaded')
    if (this.loaded.book) {
      this.#change({ status: 'paused', position: this.loaded.duration ?? this.loaded.book.duration, bookFinished: true })
      this.#storePlace(true)
      return this.#report({})
    }
    const { id: episodeId, podcastId } = this.loaded.episode
    const position = this.loaded.duration ?? 0
    this.#storedPlace = position
    this.#change({ status: 'paused', position })
    this.#store({ kind: 'finished', at: Date.now(), episodeId, podcastId, position })
    if (!this.#moveOn() && this.loaded.sequenceNext !== undefined) {
      this.#selection++
      this.#change({ caughtUp: true })
      this.#checkpoint()
    }
    this.#report({})
  }

  /** Native code only now hears that this episode had ended, just before another was loaded. */
  hearOfEnd({ id: episodeId, podcastId }: { id: string; podcastId: string }, position: number) {
    this.#store({ kind: 'finished', at: Date.now(), episodeId, podcastId, position })
    this.#report({})
  }

  failBook(bookProblem: NonNullable<NativeLoaded['bookProblem']>) {
    if (!this.loaded?.book) throw new Error('No book loaded')
    this.#report({ status: 'failed', bookProblem })
  }

  /** Native code gives up on the file. */
  fail(error = 'NSURLErrorDomain -1100', offerPublisher?: boolean) {
    this.#storePlace()
    this.#report({ status: 'failed', error, offerPublisher })
  }

  /** The next call of this name is not done, and rejects. */
  refuseNext(name: 'load' | 'play' | 'pause' | 'seek' | 'setQueue' | 'setAudioEffects' | 'setAutomaticAdSkipping') {
    this.#failNext = name
  }

  /** iOS refuses the audio the next time that the listener plays, as during a call. The command is taken up. */
  refuseAudio() {
    this.#refuseAudio = true
  }

  /** A state from before the latest command arrives late. */
  reportLate(state: Partial<Omit<NativeLoaded, 'book' | 'episode'>>) {
    if (!this.loaded) throw new Error('Nothing is loaded')
    const late = { ...this.#state(), command: 'an earlier command', loaded: { ...this.loaded, ...state } }
    this.#listeners.forEach((listener) => listener(late))
  }

  /** The app goes to the background, where native code reports nothing, or comes back. */
  background(hidden: boolean) {
    if (hidden) this.#storePlace()
    this.#inBackground = hidden
  }

  /**
   * From now on, what native code reports, or answers when asked for its
   * state, is on its way until `releaseReports`. What a command answers with
   * still comes at once.
   */
  holdReports() {
    this.#held = []
  }

  releaseReports() {
    const held = this.#held ?? []
    this.#held = null
    held.forEach((arrives) => arrives())
  }

  /**
   * From now on, each command JavaScript gives is on its way to native code
   * until `releaseCommands`: it is neither taken up nor answered, and what
   * native code reports still names the command before it.
   */
  holdCommands() {
    this.#heldCommands = []
  }

  /** The held commands reach native code, in the order given, and are taken up and answered as usual. */
  releaseCommands() {
    const held = this.#heldCommands ?? []
    this.#heldCommands = null
    held.forEach((arrives) => arrives())
  }

  async #arrival() {
    await new Promise<void>((resolve) => (this.#held ? this.#held.push(resolve) : resolve()))
  }

  #load({ episode, position, localCopy }: NativeUpcomingEpisode, play: boolean, publisher = false) {
    this.#storePlace()
    this.publisherOnly = publisher
    this.localCopy = localCopy
    // Queued again, the one left starts from where it was left, or from the start if it has ended.
    const left = this.loaded
    if (left?.episode) {
      const from = left.position === left.duration ? 0 : left.position
      this.queue = this.queue.map((queued) =>
        queued.episode.id === left.episode?.id ? { ...queued, position: from } : queued,
      )
    }
    this.#storedPlace = position
    Object.assign(this, this.#podcast)
    this.#selection++
    this.loaded = { episode, status: play ? 'waiting' : 'paused', position }
    if (this.#following) {
      this.loaded.sequenceNext = this.#following[0]?.episode.title ?? null
      if (play) {
        if (episode.needsKeep) this.#store({ kind: 'reached', at: Date.now(), episodeId: episode.id, podcastId: episode.podcastId })
        this.#checkpoint()
      }
    }
  }

  #play(localCopy: string | null) {
    this.localCopy = this.publisherOnly ? null : localCopy
    if (!this.loaded) return
    if (this.#refuseAudio) {
      this.#refuseAudio = false
      return this.#change({ status: 'paused' })
    }
    if (this.loaded.caughtUp) this.#seek(0)
    if (this.loaded.bookFinished) {
      this.#change({ position: 0, bookFinished: false })
      this.#storePlace(true)
    } else if (this.loaded.episode && this.loaded.position === this.loaded.duration) this.loaded.position = 0
    this.#change({ status: 'waiting', bookProblem: undefined })
  }

  /** Plays the next queued episode, passing over the one loaded. False if there is none. */
  #moveOn() {
    if (this.loaded?.book) return false
    if (this.#following) {
      const next = this.#following.shift()
      if (!next) return false
      this.#load({ ...next, localCopy: this.#copyOf(next.episode.id) }, true)
      return true
    }
    for (;;) {
      const next = this.queue.shift()
      if (!next) return false
      const { id: episodeId, podcastId } = next.episode
      this.#store({ kind: 'taken', at: Date.now(), episodeId, podcastId })
      if (next.episode.id === this.loaded?.episode?.id) continue
      this.#load(next, true)
      return true
    }
  }

  #store(event: Exclude<NewChange, { kind: 'position' }>) {
    this.#changes.store(event)
    this.#finishedOrTaken++
  }

  /** Stores the place, if it has moved. Nothing is stored for a failed episode. */
  #storePlace(force = false) {
    if (!this.loaded || this.loaded.status === 'failed' || (!force && this.loaded.position === this.#storedPlace)) return
    const { position } = this.loaded
    this.#storedPlace = position
    if (this.loaded.book) {
      this.#bookChanges++
      this.#changes.store({
        kind: 'book', at: Date.now(), owner: this.#owner, bookId: this.loaded.book.id,
        episodeId: '', podcastId: '', position, finished: !!this.loaded.bookFinished,
      })
      return
    }
    this.#changes.store({
      kind: 'position',
      at: Date.now(),
      episodeId: this.loaded.episode.id,
      podcastId: this.loaded.episode.podcastId,
      position,
    })
    this.#checkpoint()
  }

  #detachSequence(podcastId: string) {
    if (this.loaded?.episode?.podcastId !== podcastId || this.loaded.sequenceNext === undefined) return false
    this.#selection++
    this.#selectSequence()
    this.#following = []
    this.loaded.stopsAfterCurrent = true
    if (this.loaded.status === 'waiting') this.loaded.status = 'paused'
    delete this.loaded.caughtUp
    delete this.loaded.sequenceNext
    return true
  }

  #selectSequence(podcastId = '') {
    const owner = this.#changes.episodeOwner
    const previous = this.#changes.stored.find((c) => c.kind === 'selection' && c.owner === owner)
    if (owner && (previous?.podcastId ?? '') !== podcastId) {
      this.#changes.store({ kind: 'selection', owner, episodeId: '', podcastId, at: Date.now() })
    }
  }

  #checkpoint() {
    const owner = this.#changes.episodeOwner
    if (!owner || !this.loaded?.episode || this.loaded.sequenceNext === undefined) return
    const { episode, position } = this.loaded
    this.#changes.store({
      kind: 'sequence', owner, subscription: episode.subscription, episodeId: episode.id, podcastId: episode.podcastId, position, at: Date.now(),
      ...(this.loaded.caughtUp && { sequenceState: 'caughtUp' }),
    })
  }

  #change(change: Partial<Omit<NativeLoaded, 'book' | 'episode'>>) {
    if (this.loaded) this.loaded = { ...this.loaded, ...change }
  }

  #report(change: Partial<Omit<NativeLoaded, 'book' | 'episode'>>) {
    if (!this.loaded) throw new Error('Nothing is loaded')
    this.#change(change)
    this.#storePlace()
    if (this.#inBackground) return
    const state = this.#state()
    const arrives = () => this.#listeners.forEach((listener) => listener(state))
    if (this.#held) this.#held.push(arrives)
    else arrives()
  }

  #state(): NativeAudioState {
    return {
      command: this.#command,
      loaded: this.loaded ? { ...this.loaded } : undefined,
      finishedOrTaken: this.#finishedOrTaken,
      bookChanges: this.#bookChanges,
      sequenceSeeks: this.#sequenceSeeks,
      selection: this.#selection,
      queued: this.queue.length,
    }
  }
}
