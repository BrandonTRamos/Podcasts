import type { Sequence } from './saveSequence'
import type { ParsedEpisode, ParsedPodcast } from './parseFeed'

/**
 * The backend handlers' boundary with the data API. `amplifyFeedStore.ts`
 * implements it against AppSync (so that clients' data subscriptions see every
 * write); backend tests substitute an in-memory fake.
 */

/** Why the last refresh of a feed failed: the fetch reasons from `fetchFeed`, or an unexpected error. */
export type FeedError = 'invalidUrl' | 'unreachable' | 'notAFeed' | 'failed'

export interface PodcastRecord extends ParsedPodcast {
  id: string
  listenerId: string
  sequence?: Sequence
  sourceRequestId?: string | null
  categoryId?: string | null
  libraryOrder?: number | null
  favoriteOrder?: number | null
  /** Treated as a secret: private feeds carry access tokens. Never logged. */
  feedUrl: string
  /** The feed's version as last fetched in full, sent back to ask whether it has changed since. */
  etag: string | null
  lastModified: string | null
  /** When the feed was last fetched in full (ISO 8601). A feed found unchanged leaves it. */
  lastFetchedAt: string | null
  /** Why the latest attempt to refresh the feed failed; null when it succeeded. */
  lastFetchError: FeedError | null
  /**
   * The `FEED_READER_VERSION` that last read the feed in full. Null for a
   * podcast stored before it was recorded. One that is behind is read in full
   * at the next refresh, whatever its server says.
   */
  feedReaderVersion: number | null
}

export interface EpisodeRecord extends ParsedEpisode {
  /** Derived from the podcast and the item's GUID, so re-ingesting is idempotent. */
  id: string
  listenerId: string
  podcastId: string
}

/** How a subscribe request ended, or `pending` while the background check runs. */
export type SubscribeStatus =
  | 'pending'
  | 'subscribed'
  | 'alreadySubscribed'
  | 'invalidUrl'
  | 'unreachable'
  | 'notAFeed'
  | 'failed'

/**
 * One subscribe in progress. Creating it is what starts the background ingest
 * (the table's stream triggers it); the client watches it for the outcome.
 */
export interface SubscribeRequestRecord {
  id: string
  listenerId: string
  feedUrl: string
  status: SubscribeStatus
  /** Set once the request ends with `subscribed` or `alreadySubscribed`. */
  podcastId: string | null
}

export interface CategoryRecord {
  id: string
  name: string
  listenerId: string
}

export interface EpisodeStateRecord {
  id: string
  listenerId?: string | null
  podcastId: string
  positionSeconds: number
  played: boolean
  queueOrder?: number | null
  addedAt?: string | null
  changedAt?: string | null
  updatedAt: string
}

export interface EpisodeStateUpdate {
  id: string
  changedAt: string
  positionSeconds?: number
  played?: boolean
  queueOrder?: number | null
  addedAt?: string | null
}

export interface CategoryStore {
  createCategory(name: string, listenerId: string): Promise<CategoryRecord>
  getCategory(id: string): Promise<CategoryRecord | null>
  renameCategory(id: string, name: string): Promise<void>
  deleteCategory(id: string): Promise<void>
}

export interface EpisodeStateStore {
  /** Read only. A save must never backfill a foreign episode's index entry. */
  getEpisodeParent(id: string): Promise<{ podcastId: string; listenerId?: string | null } | null>
  getEpisodeState(id: string): Promise<EpisodeStateRecord | null>
  /** Conditional writes return null only on a failed condition. */
  updateEpisodeState(listenerId: string, podcastId: string, change: EpisodeStateUpdate): Promise<EpisodeStateRecord | null>
  createEpisodeState(state: Omit<EpisodeStateRecord, 'updatedAt'> & { listenerId: string; changedAt: string }): Promise<EpisodeStateRecord | null>
  /** The IDs of the listening states (each its episode's ID) kept for the podcast's episodes. */
  listEpisodeStateIds(podcastId: string, listenerId: string): Promise<string[]>
  /** With updatedAt, only remove the late insert if it has not changed. */
  deleteEpisodeState(id: string, listenerId: string, podcastId: string, updatedAt?: string): Promise<void>
}

export interface FeedStore extends CategoryStore, EpisodeStateStore {
  saveSequence(listener: string, sequence: Sequence, sourceRequestId: string | null): Promise<Sequence | null>
  findPodcastByFeedUrl(feedUrl: string, listenerId: string): Promise<PodcastRecord | null>
  /** Omit the listener only for the scheduled refresh across libraries. */
  listPodcasts(listenerId?: string): Promise<PodcastRecord[]>
  getPodcast(id: string): Promise<PodcastRecord | null>
  /** Conditional insert. Null means a concurrent request won this ID. */
  createPodcast(podcast: PodcastRecord): Promise<PodcastRecord | null>
  /** Changes only the given fields. */
  updatePodcast(id: string, changes: Partial<Omit<PodcastRecord, 'id' | 'feedUrl' | 'listenerId' | 'sourceRequestId'>>): Promise<void>
  /** Reads only. Legacy episode migration is a separate, verified operation. */
  getEpisode(id: string): Promise<EpisodeRecord | null>
  /** A bounded group of the same primary-key reads, returned in request order. */
  getEpisodes?(ids: string[]): Promise<(EpisodeRecord | null)[]>
  /** Fails if an episode with this ID already exists. */
  createEpisode(episode: EpisodeRecord): Promise<void>
  /** Replaces an existing episode's fields. */
  updateEpisode(episode: EpisodeRecord): Promise<void>
  createSubscribeRequest(feedUrl: string, listenerId: string): Promise<SubscribeRequestRecord>
  getSubscribeRequest(id: string): Promise<SubscribeRequestRecord | null>
  settleSubscribeRequest(id: string, outcome: { status: SubscribeStatus; podcastId: string | null }): Promise<void>
  /** Removes the podcast record alone. Does nothing if there is none. */
  deletePodcast(id: string): Promise<void>
  /** The IDs of every episode stored for the podcast. */
  listEpisodeIds(podcastId: string, listenerId: string): Promise<string[]>
  /** Does nothing if there is no such episode. */
  deleteEpisode(id: string): Promise<void>
}

/** What the feed handlers that store episodes are built with. */
export interface FeedHandlerOptions {
  store: FeedStore
  /** Most items taken from a feed: the newest this many. */
  episodeLimit: number
  /** The clock, for refresh times. */
  now?: () => Date
}
