/**
 * The client's boundary with the outside world: the backend, the player, the
 * downloads and the device. The UI depends only on these interfaces.
 * `amplifyServices.ts` implements auth and data against Cognito and the data
 * API, `device.ts` the device with browser APIs, `player.ts` the web's player
 * on an `<audio>` element and the browser's media session, and `downloads.ts`
 * the web's downloads. `main.tsx` assembles them. `iphonePlayer.ts` and
 * `iphoneDownloads.ts` are the iPhone app's, on native code, and
 * `iphoneServices.ts` assembles those. Tests assemble the same players and
 * downloads over fakes, and substitute in-memory fakes for the rest.
 */

export interface User {
  email: string
}

export type SignInResult = { ok: true; user: User } | { ok: false; message: string }

/** `ok` is false if this device still has the session, and the listener is still signed in. */
export type SignOutResult = { ok: boolean }

/** The session stored on this device, as far as can be told. */
export type StoredSession =
  | { status: 'signedIn'; user: User }
  | { status: 'signedOut' }
  /**
   * A session is stored, but whether it still holds can't be told: it has
   * expired, and renewing it needs the network. The listener stays in.
   */
  | { status: 'unconfirmed' }

export interface AuthService {
  /** The session stored on this device. Needs no network unless it has expired. */
  storedSession(): Promise<StoredSession>
  signIn(email: string, password: string): Promise<SignInResult>
  signOut(): Promise<SignOutResult>
}

/** Why the latest refresh of a podcast's feed failed. */
export type FeedError = 'invalidUrl' | 'unreachable' | 'notAFeed' | 'failed'

export interface Podcast {
  id: string
  title: string
  author: string | null
  artworkUrl: string | null
  description: string | null
  /** When the feed was last fetched in full (ISO 8601); null if never. A check that finds it unchanged leaves this. */
  lastFetchedAt: string | null
  /** Why the latest refresh failed; null if it succeeded. */
  lastFetchError: FeedError | null
  /**
   * The category the listener put it in; null for none. One that names a
   * category since deleted counts as none: the podcast is in Other.
   */
  categoryId: string | null
  /**
   * Where the listener put it in its category's list (or Other's): lowest
   * first, then those with none, by title. Null until moved. Fractional, so
   * moving one podcast is usually a single write.
   */
  libraryOrder: number | null
  /**
   * Where it is among the listener's favorites, lowest first; null when not a
   * favorite. A favorite stays in its category as well: Favorites, pinned to
   * the library's top, shows a copy.
   */
  favoriteOrder: number | null
}

/** A group of podcasts the listener made, such as News or Movies. A podcast is in one at most. */
export interface Category {
  id: string
  name: string
}

/** A stretch of an episode, from where it starts to where the next one does. */
export interface Chapter {
  /** Seconds from the start. */
  start: number
  title: string
  /**
   * A picture and a page the publisher gives the chapter, when it gives them:
   * untrusted addresses, checked again before either reaches the page.
   * Show-notes chapters have neither.
   */
  picture?: string
  link?: string
}

/** No chapters: one list, so that state holding none keeps its identity and nothing redraws for it. */
export const NO_CHAPTERS: Chapter[] = []

export interface Episode {
  id: string
  podcastId: string
  title: string
  publishedAt: string | null
  durationSeconds: number | null
  /** The audio file on the publisher's host. Streamed from there directly. */
  enclosureUrl: string
  /**
   * Whether its feed points to a transcript, learned from the transcript's
   * kind: its address is a secret, never asked for. Missing from an episode in
   * a local copy made before this, a stored download or a search of a feed's
   * older episodes, which count as having none.
   */
  hasTranscript?: boolean
}

/** A stretch of a transcript. Plain text: nothing in it is markup. */
export interface Cue {
  /** Seconds from the start; null when the file gives no time. */
  startSeconds: number | null
  /** Who speaks it, when the file names them. */
  speaker?: string
  text: string
}

/** The listener's place in an episode and whether they have heard it. Synced across devices. */
export interface EpisodeState {
  episodeId: string
  podcastId: string
  /** Seconds from the start. */
  positionSeconds: number
  played: boolean
  /**
   * Where it stands in the queue: queued episodes play lowest first. Null when
   * it is not queued. Fractional, so moving one episode is a single write.
   */
  queueOrder: number | null
  /**
   * When the listener added it to its podcast's Recently Added (ISO 8601), by
   * its Add button or by adding it from the feed's older episodes. Null when
   * they have not, or have taken it back out.
   */
  addedAt: string | null
}

/** Some fields of an episode's listening state, to change while leaving the others as they are. */
export type EpisodeStateChange = Partial<Pick<EpisodeState, 'positionSeconds' | 'played' | 'queueOrder' | 'addedAt'>>

export interface SavedEpisodeState extends EpisodeState {
  /** When the backend stored it (ISO 8601). The later of two saves wins. */
  updatedAt: string
}

/** An episode in the queue, with the listening state that places it there. */
export interface QueuedEpisode {
  episode: Episode
  state: SavedEpisodeState
}

/** An episode started but not finished, with the listening state that says so. */
export interface InProgressEpisode {
  episode: Episode
  state: SavedEpisodeState
}

/** The whole queue, as one delivery of it shows it. */
export interface QueueSnapshot {
  entries: QueuedEpisode[]
  /**
   * The latest save it takes account of (ISO 8601): an episode missing from it
   * has left the queue only if it was saved as queued before then. Null for a
   * fresh fetch, which takes account of every save so far.
   */
  asOf: string | null
}

/** What the subscribe call says straight away. */
export type SubscribeStart =
  /** The feed is being checked in the background: watch the request for the outcome. */
  | { outcome: 'pending'; requestId: string }
  | { outcome: 'alreadySubscribed'; podcastId: string }
  | { outcome: 'invalidUrl' }

/** A subscribe request as the background check moves it on. */
export type SubscribeRequestState =
  | { status: 'pending' }
  | { status: 'subscribed' | 'alreadySubscribed'; podcastId: string }
  | { status: 'invalidUrl' | 'unreachable' | 'notAFeed' | 'failed' }

/** A podcast as the public directory lists it. */
export interface DirectoryPodcast {
  title: string
  author: string | null
  artworkUrl: string | null
  /** Public, from the directory. What subscribing to the result subscribes to; never shown. */
  feedUrl: string
  /** Its ID in the library, if it was already there when searched; null if not. */
  podcastId: string | null
}

/** The genres the directory's charts can be browsed by. */
export const DIRECTORY_GENRES = [
  'arts',
  'business',
  'comedy',
  'education',
  'fiction',
  'government',
  'healthFitness',
  'history',
  'kidsFamily',
  'leisure',
  'music',
  'news',
  'religionSpirituality',
  'science',
  'societyCulture',
  'sports',
  'technology',
  'trueCrime',
  'tvFilm',
] as const

export type DirectoryGenre = (typeof DIRECTORY_GENRES)[number]

/** What the directory answers a search or a chart with. */
export type PodcastSearch =
  /** The directory's podcasts, best first; empty when it had none. */
  | { outcome: 'found'; podcasts: DirectoryPodcast[] }
  /** The directory couldn't be reached, or gave no usable answer. */
  | { outcome: 'directoryUnavailable' }

/** Prefix marking synthetic IDs assigned to unsubscribed podcast previews and their episodes. */
export const PREVIEW_ID_PREFIX = 'preview:'

/** Deterministic synthetic podcast ID for a podcast preview. */
export function previewPodcastId(feedUrl: string): string {
  return `${PREVIEW_ID_PREFIX}${feedUrl}`
}

/** Deterministic synthetic episode ID for a preview episode. */
export function previewEpisodeId(feedUrl: string, guid: string): string {
  return `${PREVIEW_ID_PREFIX}${feedUrl}#${guid}`
}

/** Whether the podcast ID belongs to an unsubscribed podcast preview rather than a stored library podcast. */
export function isPreviewPodcast(podcastId: string): boolean {
  return podcastId.startsWith(PREVIEW_ID_PREFIX)
}

/** Whether the episode belongs to an unsubscribed podcast preview rather than the library. */
export function isPreviewEpisode(episode: Pick<PlayableEpisode, 'podcastId'> & { preview?: true }): boolean {
  return episode.preview === true || isPreviewPodcast(episode.podcastId)
}

/** An episode listed in a podcast preview: readable and playable ephemerally, never stored in the library. */
export interface PreviewEpisode {
  id: string
  podcastId: string
  guid: string
  title: string
  publishedAt: string | null
  durationSeconds: number | null
  /** The audio file on the publisher's host. Streamed from there directly. */
  enclosureUrl: string
  /** Untrusted HTML or plain text from the feed, to sanitise before display. */
  showNotes: string | null
}

/** An unsubscribed podcast read live from its public RSS feed. */
export interface PodcastPreview {
  title: string
  author: string | null
  artworkUrl: string | null
  /** Untrusted HTML or plain text from the feed, to sanitise before display. */
  description: string | null
  /** The newest episodes from the feed, newest first (up to 25). */
  episodes: PreviewEpisode[]
}

/** What asking the backend to preview a podcast's feed answers with. */
export type PodcastPreviewResult =
  | { outcome: 'found'; podcast: PodcastPreview }
  | { outcome: 'invalidUrl' | 'unreachable' | 'notAFeed' }

/** What searching a podcast's whole feed for episodes answers with. */
export type EpisodeSearch =
  /**
   * The feed's matching episodes, newest first, up to 50 of them: empty when
   * it had none. Some may be in the library already, and the rest are not
   * until kept (`DataApi.keepEpisode`). `more` says more matched than are given.
   */
  | { outcome: 'found'; episodes: Episode[]; more: boolean }
  /** The feed couldn't be fetched, or the podcast has left the library. */
  | { outcome: 'feedUnavailable' }

/** How keeping an episode from a podcast's feed ended. */
export type KeepEpisodeOutcome =
  | 'kept'
  /** The feed no longer lists the episode, or the podcast has left the library. */
  | 'notFound'
  /** The feed couldn't be fetched. */
  | 'feedUnavailable'

/**
 * How a temporary copy of an episode's file stands, prepared by the backend
 * for a publisher whose host doesn't let the app download it directly.
 */
export type StagingState =
  | { status: 'preparing' }
  /** The copy is ready at `url`, a private link that stops working at `expiresAt` (ISO 8601). */
  | { status: 'ready'; url: string; expiresAt: string }
  /** The publisher's host didn't send the file. */
  | { status: 'unavailable' }
  /** The copy couldn't be made. */
  | { status: 'failed' }

/** How preparing a copy ended. */
export type SettledStaging = Exclude<StagingState, { status: 'preparing' }>

export const LATEST_EPISODES_LIMIT = 50

export interface Observer<T> {
  next(value: T): void
  error(): void
}

export interface DataApi {
  /** The library, kept current as podcasts are added. Returns a function that stops observing. */
  observePodcasts(observer: Observer<Podcast[]>): () => void
  /** The listener's categories, in no particular order, kept current as they change. */
  observeCategories(observer: Observer<Category[]>): () => void
  /** Throws when the backend can't be reached. */
  createCategory(name: string): Promise<Category>
  /** Throws when the backend can't be reached. */
  renameCategory(categoryId: string, name: string): Promise<void>
  /**
   * Deletes the category. Its podcasts stay in the library, in Other: each
   * still names it, which counts as none. Throws when the backend can't be reached.
   */
  deleteCategory(categoryId: string): Promise<void>
  /**
   * Puts the podcast in the category, or in none (Other) for null, among those
   * not placed by hand (it forgets its `libraryOrder`). The change arrives
   * through `observePodcasts`. Throws when the backend can't be reached.
   */
  setPodcastCategory(podcastId: string, categoryId: string | null): Promise<void>
  /**
   * Puts the podcast in the category (null for Other) at the given place in its
   * list. The change arrives through `observePodcasts`. Throws when the backend
   * can't be reached.
   */
  placePodcast(podcastId: string, categoryId: string | null, libraryOrder: number): Promise<void>
  /**
   * Makes the podcast a favorite at the given place among them, or no longer
   * one for null. The change arrives through `observePodcasts`. Throws when
   * the backend can't be reached.
   */
  placeFavorite(podcastId: string, favoriteOrder: number | null): Promise<void>
  /** One podcast's episodes, in no particular order, kept current as they are ingested. */
  observeEpisodes(podcastId: string, observer: Observer<Episode[]>): () => void
  /**
   * An episode's show notes as the feed gave them: untrusted HTML or plain
   * text, to sanitise before display. Null when it has none or no longer
   * exists. Throws when the backend can't be reached.
   */
  getShowNotes(episodeId: string): Promise<string | null>
  /**
   * The episode's published chapters: those in the file its feed points to,
   * which the backend fetches and reads. In order of start; empty when it has
   * none, no longer exists, or its file holds fewer than two. Throws when the
   * backend can't be reached, and when it can't fetch the file (unreachable,
   * too large or too slow), so asking again may find them.
   */
  getPublishedChapters(episodeId: string): Promise<Chapter[]>
  /**
   * The episode's transcript, which the backend fetches and reads: its cues,
   * in order. Empty when it has none, no longer exists, or its file holds no
   * cues. Throws when the backend can't be reached, when it can't fetch the
   * file (unreachable, too large or too slow), and when its cues are too large
   * to carry back, so asking again may find it.
   */
  getTranscript(episodeId: string): Promise<Cue[]>
  /**
   * Searches the podcast's whole feed, however far back it goes, for episodes
   * whose title or show notes have every word of the term. The library holds
   * only each feed's newest episodes; this reaches the rest, and stores
   * nothing. Throws when the backend can't be reached.
   */
  searchEpisodes(podcastId: string, term: string): Promise<EpisodeSearch>
  /**
   * Adds an episode found by `searchEpisodes` to the library, where it stays:
   * it then plays, queues and downloads like any other. Resolves once it is
   * stored; it arrives through `observeEpisodes` too. Throws when the backend
   * can't be reached.
   */
  keepEpisode(podcastId: string, episodeId: string): Promise<KeepEpisodeOutcome>
  /**
   * The newest dated episodes across every podcast, newest first, up to
   * `LATEST_EPISODES_LIMIT` of them, kept current as new ones are found.
   * Episodes without a publish date are left out.
   */
  observeLatestEpisodes(observer: Observer<Episode[]>): () => void
  /**
   * Asks for the podcast's feed to be refreshed. Returns once asked; the refresh
   * runs in the background, and its outcome arrives through `observePodcasts`
   * (the refresh time or error) and `observeEpisodes` (new episodes). A feed
   * found unchanged changes nothing, so nothing arrives.
   */
  refreshPodcast(podcastId: string): Promise<void>
  /** Searches the public podcast directory by name. Throws when the backend can't be reached. */
  searchPodcasts(term: string): Promise<PodcastSearch>
  /**
   * The public directory's most popular podcasts, most popular first: in one
   * genre, or with null over all. Throws when the backend can't be reached.
   */
  topPodcasts(genre: DirectoryGenre | null): Promise<PodcastSearch>
  /**
   * Fetches a public podcast's RSS feed to show its description and newest
   * episodes without adding it to the library. Stores nothing on the backend.
   * Throws when the backend can't be reached.
   */
  previewPodcast(feedUrl: string): Promise<PodcastPreviewResult>
  /** Returns at once; the feed is fetched and checked in the background. */
  subscribeToFeed(feedUrl: string): Promise<SubscribeStart>
  /**
   * Removes the podcast from the library, with its episodes and their
   * listening state (queue places included). Resolves once they are gone;
   * observers then see them leave. Throws when the backend can't be reached.
   */
  unsubscribe(podcastId: string): Promise<void>
  /** A subscribe request's state, now and as it changes. */
  observeSubscribeRequest(requestId: string, observer: Observer<SubscribeRequestState>): () => void
  /**
   * The listening state of one podcast's episodes, all of it once fetched and
   * then as any device saves it. Episodes never played have none.
   */
  observeEpisodeStates(podcastId: string, observer: Observer<SavedEpisodeState[]>): () => void
  /**
   * Changes only the given fields of an episode's listening state, so an
   * earlier change made elsewhere to another field survives. An episode with
   * no state yet starts at the beginning, unplayed. `changedAt` is when the
   * listener made the change (ISO 8601), which may be long before it is sent,
   * as for one made offline. The most recent change to an episode wins,
   * wherever it was made: if the backend holds one made later, this whole
   * change is dropped, even the fields the later one left alone. Returns the
   * whole state as saved, the later change's when this one lost.
   */
  saveEpisodeState(
    episodeId: string,
    podcastId: string,
    change: EpisodeStateChange,
    changedAt: string,
  ): Promise<SavedEpisodeState>
  /**
   * Every queued episode, whatever its podcast, with its details and listening
   * state: all of them once fetched, then again whenever any device changes the
   * queue. Each delivery is the whole queue, so an episode missing from it has
   * left (see `QueueSnapshot.asOf`).
   */
  observeQueue(observer: Observer<QueueSnapshot>): () => void
  /**
   * Every episode started but not finished (a position past the start, not
   * played), whatever its podcast, with its details and listening state: all
   * of them once fetched, then again whenever any device starts, finishes or
   * moves on in one. Each delivery is the whole list, in no particular order.
   */
  observeInProgress(observer: Observer<InProgressEpisode[]>): () => void
  /**
   * Asks the backend to prepare a temporary copy of the episode's file, for
   * when its host blocks direct download. Returns at once; the copy is made
   * in the background, and the observer hears how it stands as that changes.
   * The observer's `error` is called when the backend can't be reached.
   * Returns a function that stops observing.
   */
  stageDownload(episodeId: string, observer: Observer<StagingState>): () => void
}

/** How many seconds each skip button moves by. */
export interface SkipSeconds {
  back: number
  forward: number
}

export type SkipDirection = keyof SkipSeconds

/** What the player needs to play an episode and show what is playing. */
export interface PlayableEpisode {
  id: string
  podcastId: string
  title: string
  /** On the publisher's host. Streamed from there when there is no stored copy. */
  enclosureUrl: string
  /** From the feed; stands in until the file says how long it is. */
  durationSeconds: number | null
  podcastTitle: string | null
  artworkUrl: string | null
  /** As the episode's own (`Episode.hasTranscript`), so its screen opened from now playing offers it. */
  hasTranscript?: boolean
  /** True for an ephemeral preview episode from an unsubscribed podcast. */
  preview?: true
}

export interface LoadedState {
  episode: PlayableEpisode
  playing: boolean
  /** Seconds from the start. */
  position: number
  /** Seconds: the file's own length once known, the feed's until then, null if neither says. */
  duration: number | null
  /**
   * Play was pressed (or the player is trying the file again) and the
   * position has not moved yet: it is playing in name only, and shown as loading.
   */
  loading: boolean
  /** The publisher's file failed to load, or stopped loading part way. */
  failed: boolean
  /** The playback rate: 1 is normal speed. */
  speed: number
  skip: SkipSeconds
  /**
   * The chapters held in the loaded file itself, once read: none until then,
   * and none if it holds none. Only the iPhone app can read them, so the
   * web's player reports none.
   */
  embeddedChapters: Chapter[]
}

/** The speed and skips are the listener's choice for every episode, so they stay when none is loaded. */
export type PlayerState = { episode: null; speed: number; skip: SkipSeconds } | LoadedState

/** Which episode something is about. */
export type EpisodeRef = Pick<PlayableEpisode, 'id' | 'podcastId'>

/** What playing changes of an episode's listening state; `played` is set once it reaches the end. */
export type PlayedTo = { positionSeconds: number; played?: true }

/**
 * Saves what playing has changed of an episode's listening state: now, unless
 * `changedAt` (ISO 8601) says that it was earlier and is only now being reported.
 */
export type SaveListeningState = (
  episode: EpisodeRef,
  playedTo: PlayedTo,
  changedAt?: string,
) => void

/** An episode in the upcoming queue, with all it takes to play it: nothing more is asked of the app then. */
export interface UpcomingEpisode {
  episode: PlayableEpisode
  /** Where to start it, in seconds. */
  startAt: number
  /** A URL to play its copy stored on this device from, or null when it has none and is streamed. */
  localCopy: string | null
}

/**
 * A URL to play the episode's copy stored on this device from, or null when
 * it has none. Asked for any episode but one taken from the upcoming queue,
 * and for that one too if its file is loaded again. Must answer at once.
 */
export type LocalCopyOf = (episodeId: string) => string | null

/** What the player asks of the app it serves, and tells it. */
export interface PlayerApp {
  saveListeningState: SaveListeningState
  /**
   * The player has taken this episode from the upcoming queue, to play it or
   * to pass it over: it leaves the queue, even if this device doesn't know yet
   * that it is on it. `changedAt` is as in `SaveListeningState`.
   */
  takenFromQueue(episode: EpisodeRef, changedAt?: string): void
  localCopyOf: LocalCopyOf
  /**
   * Resolves once the backend has every change made here to the episode's
   * listening state, or has a later one. Until then, the app may yet lose them.
   */
  whenSaved(episodeId: string): Promise<void>
  /**
   * Resolves once the app knows what is queued. Until then, what it tells
   * `setUpcoming` may lack some of the queue, or all of it.
   */
  whenQueueKnown(): Promise<void>
  /**
   * Where the episode is to open, in seconds, by every change the app has been
   * given so far, or null to open it at the start. Answers at once.
   */
  resumeFrom(episodeId: string): number | null
}

/**
 * Plays one episode at a time, on whichever client this is: its stored copy
 * when it has one, and its stream from the publisher otherwise. It saves the
 * listener's place as it goes, moves on through the queue by itself, and
 * answers to the OS media controls (lock screen, headphone and Bluetooth
 * buttons). The speed and skips last chosen on this device are kept for the
 * next launch. There is one for the app's whole lifetime.
 */
export interface Player {
  /**
   * Whether it keeps the listener's place on this device by itself as it
   * plays, for the next launch if the app is closed. If not, the app does (`keepPlace`).
   */
  readonly keepsPlace: boolean
  /**
   * Serves the app from now on, through what it is given here; until then
   * nothing is to be asked of the player. Takes up whatever else the player
   * works with: the OS media controls, the app going to the background and
   * coming back, and the network. Starts from the speed and skips last chosen
   * on this device. Returns a function that stops the player, as `stop` does,
   * and lets go of it all; it can then be connected again.
   */
  connect(app: PlayerApp): () => void
  getState(): PlayerState
  /** Calls the listener whenever the state changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void
  /**
   * Plays this episode from `startAt` seconds (the start by default),
   * replacing whatever was loaded. The episode already loaded carries on from
   * where it is, unless it failed.
   */
  play(episode: PlayableEpisode, startAt?: number): void
  /**
   * Loads this episode's file, paused at `startAt` seconds, so that it starts
   * within a moment when played. `startAt` is where the app would open it now.
   * A player that first has changes to give the app goes by `resumeFrom` once
   * it has, and not by `startAt`. Played, it plays on as loaded, unless a
   * stored copy has turned up since: that is loaded instead, at the same
   * place. Seeking moves where it will start. A file that fails before it is
   * played shows no failure and saves nothing: it is loaded again when played.
   * Does nothing if an episode is already loaded.
   */
  cue(episode: PlayableEpisode, startAt: number): void
  resume(): void
  pause(): void
  seekTo(seconds: number): void
  skipBack(): void
  skipForward(): void
  /** Moves on to the next queued episode, keeping the place in this one. Does nothing if none is queued. */
  skipToNext(): void
  /**
   * Told the upcoming queue, in the order it is to play, in place of what it
   * was told before: once connected, then whenever it changes. When an
   * episode ends, or on `skipToNext`, the player takes the first of what it
   * was last told, passing over the episode loaded, and asks the app for
   * nothing: the app may be hidden, or paused altogether. The OS media
   * controls offer their next button while there is something to move on to.
   * On the web, that is while this isn't empty. On the iPhone, the episode
   * loaded doesn't count, and one has to be loaded. Disconnecting empties
   * this.
   */
  setUpcoming(upcoming: readonly UpcomingEpisode[]): void
  /** Plays this and every later episode at this speed (1 is normal), starting now, next launch included. Snapped to the slider's steps and range. */
  setSpeed(speed: number): void
  /** Makes this skip move by this many seconds from now on, next launch included. Ignores anything that is not a whole, positive number. */
  setSkip(direction: SkipDirection, seconds: number): void
  /**
   * A position for this episode was saved elsewhere (another device). If it is
   * the episode loaded, it is paused, and the position differs from what this
   * player last saved, moves there so that playing on carries on from it. A
   * player that first has changes to give the app takes this only as a sign
   * that the place may have changed: once it has given them, it goes by the
   * episode then loaded and its `resumeFrom`.
   */
  adoptSavedPosition(episodeId: string, seconds: number): void
  /** Pauses, unloads the file and forgets the episode. */
  stop(): void
  /**
   * Forgets any listening changes that the player still holds to this
   * podcast's episodes, as it is unsubscribed from. Stop the player first if
   * it has one of them loaded, or it can make more.
   */
  forgetPodcast(podcastId: string): void
  /**
   * Forgets every listening change that the player still holds, as the
   * listener signs out. A player that holds any first stops, so as to make no
   * more. Disconnecting, which follows, stops the others.
   */
  forgetAll(): void
}

/**
 * The parts of a plain HTML audio element the web app's player uses. Playback
 * goes through an `<audio>` element, never the Web Audio API, which iOS
 * suspends in the background.
 */
export interface AudioElement extends EventTarget {
  src: string
  currentTime: number
  /** 1 is normal speed. A new load resets it to `defaultPlaybackRate`. */
  playbackRate: number
  defaultPlaybackRate: number
  /** NaN until the file's metadata has loaded; Infinity for an endless stream. */
  readonly duration: number
  readonly paused: boolean
  /** True once playback has reached the end, until it is played or sought again. */
  readonly ended: boolean
  /**
   * How much of the file the element holds where it is: one of the `HAVE_`
   * values below. It can fall back after loading, as when iOS lets go of a
   * paused file.
   */
  readonly readyState: number
  /**
   * How much of the file the browser may fetch before it is played: 'metadata'
   * asks for no more than its length and the like, 'auto' for as much as it sees fit.
   */
  preload: '' | 'none' | 'metadata' | 'auto'
  play(): Promise<void>
  pause(): void
  /** With `removeAttribute('src')`, unloads the file and stops fetching it. */
  load(): void
  removeAttribute(name: 'src'): void
}

/** The audio element's `readyState`: it holds nothing of the file. */
export const HAVE_NOTHING = 0
/** It holds the file's metadata: its length and the like. */
export const HAVE_METADATA = 1
/** It holds the current moment, but not enough to play on from it. */
export const HAVE_CURRENT_DATA = 2
/** It holds enough to play on from where it is, a little. */
export const HAVE_FUTURE_DATA = 3
/** It holds enough to play on through, at the rate it is fetching. */
export const HAVE_ENOUGH_DATA = 4

/**
 * The OS media controls: lock screen, notification centre, and headphone and
 * Bluetooth buttons. A thin wrapper over `navigator.mediaSession`
 * (`browserMediaSession` in `mediaSession.ts`), with plain data for metadata.
 */
export interface MediaSessionControls {
  /** What is playing, or null for nothing. */
  setMetadata(metadata: MediaMetadataInit | null): void
  setPlaybackState(state: MediaSessionPlaybackState): void
  /** Position, length and rate, from which the OS draws its progress bar; null clears it. */
  setPositionState(state: MediaPositionState | null): void
  /** A null handler removes the control. */
  setActionHandler(action: MediaSessionAction, handler: ((details: MediaSessionActionDetails) => void) | null): void
}

/**
 * Files kept on this device, in one flat folder: the Origin Private File
 * System. Names are plain file names, with no slashes.
 */
export interface DeviceFiles {
  /** The name of every file stored. */
  list(): Promise<string[]>
  /** The file's size in bytes, or null when there is no such file. */
  size(name: string): Promise<number | null>
  /**
   * Opens the file to write to its end, creating it if absent, or emptying it
   * first when `fresh`. Each write is stored durably before it resolves, so
   * the app being killed part way keeps every write that resolved.
   */
  openForAppend(name: string, options?: { fresh?: boolean }): Promise<FileAppender>
  /** Renames the file, replacing any already called `to`. */
  rename(from: string, to: string): Promise<void>
  /**
   * A URL the audio element can play the file from, seeking included, valid
   * for as long as the app is open. Null when there is no such file.
   */
  playbackUrl(name: string): Promise<string | null>
  /** Deletes the file, if there is one. */
  remove(name: string): Promise<void>
}

export interface FileAppender {
  /**
   * Adds the bytes to the end of the file. It may take over the chunk's
   * buffer rather than copy it, leaving the chunk empty. Rejects when the
   * device is out of space (`QuotaExceededError`).
   */
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<void>
}

/** The parts of the browser's `fetch` that downloading uses. */
export type Fetch = (
  url: string,
  init?: { headers?: Record<string, string>; mode?: 'cors' | 'no-cors'; signal?: AbortSignal },
) => Promise<Response>

/** A hold on the screen, keeping it from dimming and locking. The system drops it when the app is hidden. */
export interface ScreenHold {
  readonly released: boolean
  release(): Promise<void>
}

/**
 * Small text records kept on this device across launches, apart from other
 * devices: the local copy of the library and changes not yet synced. Keys are
 * the app's own; nothing else stores under them.
 */
export interface DeviceStorage {
  /** The value stored under the key, or null when there is none. */
  get(key: string): string | null
  /** Throws when the device has no room for it. */
  set(key: string, value: string): void
  remove(key: string): void
  /** Every key with something stored. */
  keys(): string[]
}

/**
 * What playback has done lately on this device, kept across launches: for
 * working out why it went wrong where no debugger reaches, the lock screen of
 * a phone above all. Settings hands it over to be copied.
 */
export interface PlaybackLog {
  /** Adds a line, stamped with the time. Once the log is full, the oldest line goes. */
  record(line: string): void
  /**
   * Told by the player engine which episode it has loaded, by its ID, or null
   * when none: each line from then on names it.
   */
  loaded(episodeId: string | null): void
  /** Every line kept, oldest first. */
  lines(): string[]
}

/** Why a download stopped short, other than being interrupted. */
export type DownloadFailure =
  /** The publisher's host answered, but not with the file. */
  | 'unavailable'
  /** The device has no room left for it. */
  | 'noSpace'
  /** The host blocks direct download, and the backend couldn't prepare a copy to download instead. */
  | 'notPrepared'
  /** Anything else: storage misbehaved, or the host sent more than it said it would. */
  | 'other'

/** An episode's download, as this device knows it. */
export type DownloadState =
  | { status: 'none' }
  /**
   * `bytes` are stored so far, of `total` if the host said how many there are.
   * `preparing` while the backend makes a copy to download from, as the host
   * blocks direct download.
   */
  | { status: 'downloading'; bytes: number; total: number | null; preparing?: boolean }
  /** Stopped part way, with `bytes` stored, to resume from there. */
  | { status: 'interrupted'; bytes: number; total: number | null }
  /** The whole file, of `bytes`, is stored and its size checked. */
  | { status: 'downloaded'; bytes: number }
  /** It was downloaded, but its file has gone since: the OS cleared it, most likely to free space. */
  | { status: 'lost' }
  | { status: 'failed'; reason: DownloadFailure }

/** An episode this device holds something of, or has lost the download of. */
export interface StoredDownload {
  episodeId: string
  /** The episode as it was when downloaded; null for a file stored before episodes were recorded with it. */
  episode: Episode | null
  state: Extract<DownloadState, { status: 'downloading' | 'interrupted' | 'downloaded' | 'lost' }>
}

/**
 * Episodes' files kept on this device, keyed by episode, for the player to
 * use in place of streaming. Which episodes are downloaded is this device's
 * own state.
 */
export interface Downloads {
  get(episodeId: string): DownloadState
  /**
   * A URL to play the episode's stored copy from, or null when it has none.
   * Answers at once, so that playing never waits on it.
   */
  localCopy(episodeId: string): string | null
  /** Downloads the episode, or resumes its download. Does nothing if it is downloading or downloaded. */
  download(episode: Episode): void
  /** Every episode this device holds something of, or has lost the download of, oldest download first. */
  list(): StoredDownload[]
  /**
   * Deletes what is stored of the episode, cancelling its download if it is
   * running, and forgets the download, lost or not. Resolves once done.
   */
  remove(episodeId: string): Promise<void>
  /** Removes the downloads of every episode of the podcast, as `remove` does. */
  removePodcast(podcastId: string): Promise<void>
  /**
   * While the app is open to the listener: does what keeps downloads going as
   * the app comes and goes and the network does, resuming those interrupted
   * since they were opened. Returns a function that stops it.
   */
  watchDevice(): () => void
  /** Calls the listener whenever a download's state or stored copy changes, at once. Returns a function that stops it. */
  subscribe(listener: () => void): () => void
  /** Changes whenever a download's state or stored copy does. */
  getVersion(): number
}

/** Where the app gets its downloads from. There is one for the app's whole lifetime. */
export interface DownloadsService {
  /**
   * Opens the downloads afresh, as the app does each time the listener is
   * signed in: they start from what is stored on this device, looked for from
   * now on, and know nothing else of what came before. On the web, a
   * download still running from an earlier opening carries on unseen by this
   * one. On the iPhone, where iOS runs them, it is seen.
   */
  open(): Downloads
}

/**
 * The device's own facilities, as the app sees them: its small records, its
 * log, the network, and loading the app afresh. `device.ts` implements them
 * with browser APIs; tests substitute fakes.
 */
export interface Device {
  storage: DeviceStorage
  playbackLog: PlaybackLog
  /** Whether the device has a network connection, as the browser judges it. False means certainly offline. */
  isOnline(): boolean
  /** Calls the listener whenever the device goes online or offline. Returns a function that stops it. */
  watchConnectivity(listener: () => void): () => void
  /**
   * Loads the app afresh, as a browser's reload button does. The installed app
   * has no such button, and a reload is what shows a newly deployed version.
   */
  reload(): void
  /**
   * Calls the listener when a version of the app newer than the one running
   * has been deployed, so the app can offer a reload. Returns a function that
   * stops watching.
   */
  watchForNewVersion(listener: () => void): () => void
}

/** A browser's facilities: the app's, and those only the web's downloads are built from. */
export interface BrowserDevice extends Device {
  files: DeviceFiles
  fetch: Fetch
  /** Keeps the screen on until released. Rejects where the browser can't or won't. */
  keepScreenOn(): Promise<ScreenHold>
  /** Asks the browser not to clear stored files when space runs low. Resolves to whether it agreed. */
  persistStorage(): Promise<boolean>
}

export interface Services {
  auth: AuthService
  data: DataApi
  player: Player
  device: Device
  downloads: DownloadsService
}
