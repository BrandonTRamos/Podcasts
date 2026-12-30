import { type ClientSchema, a, defineData } from '@aws-amplify/backend'
import { DIRECTORY_GENRES } from '../directory/genres'
import { preparedPlaybackFunction } from '../functions/prepared-playback/resource'
import { adSkippingEligibilityFunction } from '../functions/ad-skipping-eligibility/resource'
import { ingestFeedFunction } from '../functions/ingest-feed/resource'
import { keepEpisodeFunction } from '../functions/keep-episode/resource'
import { organizeLibraryFunction } from '../functions/organize-library/resource'
import { previewPodcastFunction } from '../functions/preview-podcast/resource'
import { publishedChaptersFunction } from '../functions/published-chapters/resource'
import { refreshFeedsFunction } from '../functions/refresh-feeds/resource'
import { saveBookStateFunction } from '../functions/save-book-state/resource'
import { saveEpisodeStateFunction } from '../functions/save-episode-state/resource'
import { searchEpisodesFunction } from '../functions/search-episodes/resource'
import { searchPodcastsFunction } from '../functions/search-podcasts/resource'
import { subscribeFunction } from '../functions/subscribe/resource'
import { topPodcastsFunction } from '../functions/top-podcasts/resource'
import { transcriptFunction } from '../functions/transcript/resource'
import { unsubscribeFunction } from '../functions/unsubscribe/resource'

// listenerId is the Cognito sub. Keep it nullable for unmigrated rows. Only
// trusted functions write these models, via IAM, so clients cannot transfer
// ownership, forge requests or attach episodes to someone else's podcast.
const schema = a
  .schema({
    // One versioned envelope keeps the signed URL, object identity and timing map
    // together. Native decodes its Codable manifest directly (including Int64 size,
    // beyond GraphQL Int). The three optional renewal fields form one all-or-none
    // pin in the resolver. Initial lookups may omit these fields or send nulls.
    preparedPlayback: a
      .query()
      .arguments({
        episodeId: a.string().required(), recordingId: a.string(), digest: a.string(), objectVersion: a.string(),
      })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(preparedPlaybackFunction)),

    // Navigation hints only. Playback and download still require a fresh, signed grant.
    preparedEpisodes: a
      .query()
      .arguments({ after: a.string() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(preparedPlaybackFunction)),

    requestAdRemoval: a
      .mutation()
      .arguments({ episodeId: a.string().required() })
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(refreshFeedsFunction)),

    adRemovalJobs: a
      .query()
      .returns(a.string())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(refreshFeedsFunction)),

    adSkippingEligible: a
      .query()
      .returns(a.boolean().required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(adSkippingEligibilityFunction)),

    // One fixed key per deployment, written only by the verified administrator migration.
    LibraryUpgrade: a.model({
      listenerId: a.string().required(),
      ready: a.boolean().required(),
    }).authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])]),

    Podcast: a
      .model({
        listenerId: a.string(),
        // Distinguishes a redelivered insert from a second subscription to the same feed.
        sourceRequestId: a.id(),
        // A secret: private feeds carry access tokens. Only the signed-in user can read it.
        feedUrl: a.string().required(),
        title: a.string().required(),
        author: a.string(),
        artworkUrl: a.string(),
        description: a.string(),
        // The feed's version as last fetched in full, sent back with each refresh
        // to ask whether it has changed (a conditional GET).
        etag: a.string(),
        lastModified: a.string(),
        // When the feed was last fetched in full. A refresh that finds it unchanged writes nothing.
        lastFetchedAt: a.datetime(),
        // Why the latest refresh failed; absent when it succeeded.
        lastFetchError: a.ref('FeedError'),
        // The feed reader's version that last read the feed in full (FEED_READER_VERSION in
        // feeds/parseFeed.ts). Absent on podcasts stored before it; one behind is read in full once.
        feedReaderVersion: a.integer(),
        // The listener's category for it, set by the client; absent for none (Other).
        // Not a relationship: deleting a category leaves its podcasts naming it, which counts as none.
        categoryId: a.id(),
        // Where the listener put it in its category's list: lowest first, then
        // those with none, by title. Absent until moved. Fractional, so a move is
        // usually one write.
        libraryOrder: a.float(),
        // Where it is among the listener's favorites, lowest first; absent when
        // not a favorite. A favorite stays in its category too: Favorites shows a copy.
        favoriteOrder: a.float(),
        // A subscription is already unique to one listener. A clear keeps the
        // clock and episode so a delayed offline checkpoint cannot revive it.
        sequenceEpisodeId: a.id(),
        sequencePosition: a.float(),
        sequenceState: a.ref('SequenceState'),
        sequenceChangedAt: a.datetime(),
        episodes: a.hasMany('Episode', 'podcastId'),
      })
      .authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])])
      .secondaryIndexes((index) => [index('feedUrl')]),

    // A group of podcasts the listener made, such as News or Movies.
    Category: a.model({
      listenerId: a.string(),
      name: a.string().required(),
    }).authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])]),

    EditedCategory: a.customType({ id: a.id().required(), name: a.string().required() }),

    // No ID creates a category. With an ID, supplying the name renames it and omitting it deletes it.
    editCategory: a
      .mutation()
      .arguments({ categoryId: a.id(), name: a.string() })
      .returns(a.ref('EditedCategory').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(organizeLibraryFunction)),

    organizePodcast: a
      .mutation()
      .arguments({ podcastId: a.id().required(), categoryId: a.id(), libraryOrder: a.float(), favoriteOrder: a.float() })
      .returns(a.boolean().required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(organizeLibraryFunction)),

    FeedError: a.enum(['invalidUrl', 'unreachable', 'notAFeed', 'failed']),

    // The kinds of transcript file taken from a feed.
    TranscriptKind: a.enum(['json', 'webvtt', 'srt', 'text']),

    Episode: a
      .model({
        listenerId: a.string(),
        // Derived from the podcast and the item's GUID (see feeds/storeEpisodes.ts).
        id: a.id().required(),
        podcastId: a.id().required(),
        podcast: a.belongsTo('Podcast', 'podcastId'),
        guid: a.string().required(),
        title: a.string().required(),
        // Absent, never null, when the feed gives no date: it is the latest-episodes index's sort key.
        publishedAt: a.datetime(),
        durationSeconds: a.integer(),
        enclosureUrl: a.string().required(),
        enclosureType: a.string(),
        showNotes: a.string(),
        // The feed's chapters file and one transcript, absent when it gives none (see
        // feeds/parseFeed.ts). The two addresses are secrets, as the feed's is: a private
        // feed's can carry its token. The client never asks for them; the kind says there is a transcript.
        chaptersUrl: a.string(),
        transcriptUrl: a.string(),
        // Present whenever transcriptUrl is.
        transcriptKind: a.ref('TranscriptKind'),
        // Mirror listenerId in the existing date index so its limit applies to one library.
        listing: a.string(),
      })
      // The latest episodes across all podcasts, by date. Undated episodes are not in it.
      .authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])])
      .secondaryIndexes((index) => [index('listing').sortKeys(['publishedAt']).queryField('listEpisodesByDate')]),

    SequenceState: a.enum(['playing', 'caughtUp', 'cleared']),

    SavedSequence: a.customType({
      podcastId: a.id().required(),
      episodeId: a.id().required(),
      position: a.float().required(),
      state: a.ref('SequenceState').required(),
      changedAt: a.datetime().required(),
    }),

    saveSequence: a
      .mutation()
      .arguments({
        sourceRequestId: a.id(),
        podcastId: a.id().required(),
        episodeId: a.id().required(),
        position: a.float().required(),
        state: a.ref('SequenceState').required(),
        changedAt: a.datetime().required(),
      })
      .returns(a.ref('SavedSequence').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(saveEpisodeStateFunction)),

    // The listener's place in an episode, whether they have heard it, and
    // where it is in the queue, synced across devices. One per episode, created
    // the first time it is saved. A save carries when its change was made, and
    // is kept only if no later change is held, so the most recent change wins
    // even when an older one, made offline, arrives after it. `updatedAt`
    // (kept by the data API) orders the saves the backend kept.
    EpisodeState: a.model({
      listenerId: a.string(),
      // The episode's ID.
      id: a.id().required(),
      podcastId: a.id().required(),
      positionSeconds: a.float().required(),
      played: a.boolean().required(),
      // Queued episodes play lowest first. Absent when not queued: saving null
      // removes the attribute. Fractional, so a move is one write.
      queueOrder: a.float(),
      // When the listener added it to its podcast's Recently Added. Absent when
      // they have not: saving null removes the attribute.
      addedAt: a.datetime(),
      // When the change last kept was made, by the device's clock (ISO 8601).
      // Absent on states saved before it was recorded: any change then wins.
      changedAt: a.datetime(),
    }).authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])]),

    SavedEpisodeState: a.customType({
      id: a.id().required(),
      podcastId: a.id().required(),
      positionSeconds: a.float().required(),
      played: a.boolean().required(),
      queueOrder: a.float(),
      addedAt: a.datetime(),
      updatedAt: a.datetime().required(),
    }),

    saveEpisodeState: a
      .mutation()
      .arguments({
        episodeId: a.id().required(),
        podcastId: a.id().required(),
        positionSeconds: a.float(),
        played: a.boolean(),
        queueOrder: a.float(),
        addedAt: a.datetime(),
        changedAt: a.datetime().required(),
      })
      .returns(a.ref('SavedEpisodeState').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(saveEpisodeStateFunction)),

    // Keep legacy hashes in place. Only verified migration may assign their listener and recording.
    BookState: a.model({
      id: a.id().required(),
      listenerId: a.string(),
      bookId: a.id(),
      position: a.float().required(),
      finished: a.boolean().required(),
      changedAt: a.datetime(),
    }).authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])]),

    saveBookState: a
      .mutation()
      .arguments({
        bookId: a.id().required(),
        position: a.float().required(),
        finished: a.boolean().required(),
        changedAt: a.datetime().required(),
      })
      .returns(a.ref('BookState').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(saveBookStateFunction)),

    SubscribeStatus: a.enum([
      'pending',
      'subscribed',
      'alreadySubscribed',
      'invalidUrl',
      'unreachable',
      'notAFeed',
      'failed',
    ]),

    // One subscribe in progress. Creating it starts the background ingest (its
    // table's stream triggers ingest-feed); the client watches it for the outcome.
    SubscribeRequest: a.model({
      listenerId: a.string(),
      feedUrl: a.string().required(),
      status: a.ref('SubscribeStatus').required(),
      podcastId: a.id(),
      // DynamoDB deletes the request a day after it was made (time to live, set in backend.ts).
      expiresAt: a.integer().required(),
    }).authorization((allow) => [allow.ownerDefinedIn('listenerId').identityClaim('sub').to(['read'])]),

    SubscribeOutcome: a.enum(['pending', 'alreadySubscribed', 'invalidUrl']),

    SubscribeResult: a.customType({
      outcome: a.ref('SubscribeOutcome').required(),
      requestId: a.id(),
      podcastId: a.id(),
    }),

    // Returns at once with a pending request (or says the URL is invalid or
    // already subscribed). The feed is fetched, checked and ingested in the
    // background; the client learns the outcome through data subscriptions.
    subscribe: a
      .mutation()
      .arguments({ feedUrl: a.string().required() })
      .returns(a.ref('SubscribeResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(subscribeFunction)),

    // Removes the podcast, its episodes and their listening state (queue
    // places included). Returns true once they are gone, or were already.
    unsubscribe: a
      .mutation()
      .arguments({ podcastId: a.id().required() })
      .returns(a.boolean().required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(unsubscribeFunction)),

    // Returns at once; the feed is refreshed in the background. The client
    // learns the outcome through data subscriptions: new episodes, and the
    // podcast's refresh time or error.
    refreshPodcast: a
      .mutation()
      .arguments({ podcastId: a.id().required() })
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(refreshFeedsFunction).async()),

    // An episode as its podcast's feed lists it now, stored or not. Its ID is
    // the one it is stored under, or would be.
    FeedEpisode: a.customType({
      id: a.id().required(),
      podcastId: a.id().required(),
      title: a.string().required(),
      publishedAt: a.datetime(),
      durationSeconds: a.integer(),
      enclosureUrl: a.string().required(),
    }),

    EpisodeSearchOutcome: a.enum(['found', 'feedUnavailable']),

    SearchEpisodesResult: a.customType({
      outcome: a.ref('EpisodeSearchOutcome').required(),
      // Newest first. Empty when nothing matched, or when the feed is unavailable.
      episodes: a.ref('FeedEpisode').required().array().required(),
      // Whether more matched than are returned.
      more: a.boolean().required(),
    }),

    EpisodeArchivePage: a.customType({
      episodes: a.ref('FeedEpisode').required().array().required(),
      token: a.string(),
    }),

    episodeArchive: a
      .query()
      .arguments({ podcastId: a.id().required(), token: a.string() })
      .returns(a.ref('EpisodeArchivePage').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(searchEpisodesFunction)),

    // Finds episodes anywhere in a podcast's feed, however far back, by the
    // words of their titles and show notes. The feed is fetched and searched
    // by the function; nothing is stored. `keepEpisode` stores a match.
    searchEpisodes: a
      .query()
      .arguments({ podcastId: a.id().required(), term: a.string().required() })
      .returns(a.ref('SearchEpisodesResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(searchEpisodesFunction)),

    // `notFound`: the feed no longer lists the episode, or the podcast has left the library.
    KeepEpisodeOutcome: a.enum(['kept', 'notFound', 'feedUnavailable']),

    KeepEpisodeResult: a.customType({
      outcome: a.ref('KeepEpisodeOutcome').required(),
    }),

    // Stores one episode from the podcast's feed that its newest, all that
    // subscribing and refreshing store, don't reach. Returns once it is stored.
    keepEpisode: a
      .mutation()
      .arguments({ podcastId: a.id().required(), episodeId: a.id().required(), ifMissing: a.boolean() })
      .returns(a.ref('KeepEpisodeResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(keepEpisodeFunction)),

    // A chapter as the file an episode's feed points to gives it (episodeFiles/readPublishedChapters.ts).
    PublishedChapter: a.customType({
      // Seconds from the start.
      start: a.float().required(),
      // "Chapter N" when the file gives none.
      title: a.string().required(),
      // Absolute http or https addresses, absent otherwise. The publisher's public content, unlike the file's address.
      picture: a.string(),
      link: a.string(),
    }),

    // How asking for a file an episode's feed points to ended (episodeFiles/episodeFile.ts). `none`: no
    // such file, no such episode, or nothing usable in it. `unavailable`: it couldn't be fetched, was too
    // large or took too long, and asking again may find it.
    EpisodeFileOutcome: a.enum(['found', 'none', 'unavailable']),

    PublishedChaptersResult: a.customType({
      outcome: a.ref('EpisodeFileOutcome').required(),
      // In order of start. Empty unless found.
      chapters: a.ref('PublishedChapter').required().array().required(),
    }),

    // An episode's published chapters: the function fetches the file its feed points to,
    // which the browser can't, and reads it. The file's address is never returned.
    publishedChapters: a
      .query()
      .arguments({ episodeId: a.id().required() })
      .returns(a.ref('PublishedChaptersResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(publishedChaptersFunction)),

    // A passage of a transcript (episodeFiles/readTranscript.ts). Plain text: nothing in it is markup.
    TranscriptCue: a.customType({
      // Seconds from the start; absent when the file gives no time, or a bad one.
      startSeconds: a.float(),
      // Who speaks it, when the file names them.
      speaker: a.string(),
      text: a.string().required(),
    }),

    TranscriptResult: a.customType({
      outcome: a.ref('EpisodeFileOutcome').required(),
      // In the file's order. Empty unless found.
      cues: a.ref('TranscriptCue').required().array().required(),
    }),

    // An episode's transcript: the function fetches the file its feed points to,
    // which the browser can't, and reads it. The file's address is never returned.
    transcript: a
      .query()
      .arguments({ episodeId: a.id().required() })
      .returns(a.ref('TranscriptResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(transcriptFunction)),

    // A podcast as the public directory lists it. Its feed URL is public.
    DirectoryPodcast: a.customType({
      title: a.string().required(),
      author: a.string(),
      artworkUrl: a.string(),
      feedUrl: a.string().required(),
      // Set when the podcast is already in the library.
      podcastId: a.id(),
    }),

    SearchOutcome: a.enum(['found', 'directoryUnavailable']),

    SearchPodcastsResult: a.customType({
      outcome: a.ref('SearchOutcome').required(),
      // Empty when nothing matched, or when the directory is unavailable.
      podcasts: a.ref('DirectoryPodcast').required().array().required(),
    }),

    // Searches the public podcast directory by name. Subscribing to a result
    // goes through `subscribe` with its feed URL.
    searchPodcasts: a
      .query()
      .arguments({ term: a.string().required() })
      .returns(a.ref('SearchPodcastsResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(searchPodcastsFunction)),

    // The genres the directory's charts can be browsed by (directory/genres.ts).
    DirectoryGenre: a.enum([...DIRECTORY_GENRES]),

    // The public podcast directory's most popular podcasts, in one genre or,
    // with none given, over all. Answers as a search does.
    topPodcasts: a
      .query()
      .arguments({ genre: a.ref('DirectoryGenre') })
      .returns(a.ref('SearchPodcastsResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(topPodcastsFunction)),

    PreviewOutcome: a.enum(['found', 'invalidUrl', 'unreachable', 'notAFeed']),

    // An episode in a live podcast preview: carries its show notes directly and is never stored.
    PreviewEpisode: a.customType({
      guid: a.string().required(),
      title: a.string().required(),
      publishedAt: a.datetime(),
      durationSeconds: a.integer(),
      enclosureUrl: a.string().required(),
      showNotes: a.string(),
    }),

    // An unsubscribed podcast read live from its public RSS feed.
    PreviewPodcast: a.customType({
      title: a.string().required(),
      author: a.string(),
      artworkUrl: a.string(),
      description: a.string(),
      // Newest first, up to 25 episodes.
      episodes: a.ref('PreviewEpisode').required().array().required(),
    }),

    PreviewPodcastResult: a.customType({
      outcome: a.ref('PreviewOutcome').required(),
      podcast: a.ref('PreviewPodcast'),
    }),

    // Fetches a public RSS feed and returns its description and newest 25 episodes
    // without storing anything in DynamoDB.
    previewPodcast: a
      .query()
      .arguments({ feedUrl: a.string().required() })
      .returns(a.ref('PreviewPodcastResult').required())
      .authorization((allow) => [allow.authenticated()])
      .handler(a.handler.function(previewPodcastFunction)),
  })
  .authorization((allow) => [
    allow.authenticated(),
    allow.resource(saveBookStateFunction),
    allow.resource(organizeLibraryFunction),
    allow.resource(subscribeFunction),
    allow.resource(unsubscribeFunction),
    allow.resource(ingestFeedFunction),
    allow.resource(refreshFeedsFunction),
    allow.resource(searchPodcastsFunction),
    allow.resource(saveEpisodeStateFunction),
    allow.resource(searchEpisodesFunction),
    allow.resource(keepEpisodeFunction),
    allow.resource(publishedChaptersFunction),
    allow.resource(transcriptFunction),
    allow.resource(topPodcastsFunction),
  ])

export type Schema = ClientSchema<typeof schema>

export const data = defineData({
  schema,
  authorizationModes: {
    defaultAuthorizationMode: 'userPool',
  },
})
