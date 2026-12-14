import { generateClient } from 'aws-amplify/data'
import { getCurrentUser, signIn, signOut } from 'aws-amplify/auth'
import { newestFirst } from '../amplify/data/latestEpisodes'
import { listAll, type GraphQLErrors, type Page } from '../amplify/data/pages'
import { isInProgress } from './episodes'
import type { Schema } from '../amplify/data/resource'
import {
  type BookState,
  type Category,
  type Episode,
  type EpisodeSearch,
  LATEST_EPISODES_LIMIT,
  type Podcast,
  type PodcastPreviewResult,
  type PodcastSearch,
  type Observer,
  type QueueSnapshot,
  type SavedEpisodeState,
  type Services,
  type SignInResult,
  type StoredSession,
  type SubscribeStart,
  previewEpisodeId,
  previewPodcastId,
} from './services'

// Never the chapters or transcript address: they are secrets. The transcript's kind says whether there is one.
const episodeFields = ['id', 'podcastId', 'title', 'publishedAt', 'durationSeconds', 'enclosureUrl', 'transcriptKind'] as const

// Both observeQuery and the lazy podcast.episodes() relationship scan the
// episode table. Only the nested field queries the podcastId index.
const podcastEpisodes = `query PodcastEpisodes($id: ID!, $nextToken: String) {
  getPodcast(id: $id) {
    episodes(limit: 1000, nextToken: $nextToken) {
      items { ${episodeFields.join(' ')} }
      nextToken
    }
  }
}`

type PodcastPage = { items: EpisodeFields[]; nextToken: string | null }

const stateFields = ['id', 'podcastId', 'positionSeconds', 'played', 'queueOrder', 'addedAt', 'updatedAt'] as const
const podcastFields = ['id', 'title', 'author', 'artworkUrl', 'description', 'lastFetchedAt', 'lastFetchError', 'categoryId', 'libraryOrder', 'favoriteOrder'] as const
const categoryFields = ['id', 'name'] as const

/** Told which of the four calls behind the latest episodes failed, and why. */
export type LatestFailed = (call: 'query' | 'new' | 'changed' | 'deleted', reason: unknown) => void

/** Production auth and data: Cognito for auth, the AppSync data API for data. `onLatestFailed` only looks on. */
export function amplifyServices(onLatestFailed?: LatestFailed): Pick<Services, 'auth' | 'data'> {
  const client = generateClient<Schema>()

  type StateFilter = NonNullable<Parameters<typeof client.models.EpisodeState.list>[0]>['filter']

  /** Every listening state the filter matches, all pages of them. */
  function listStates(filter: StateFilter) {
    return listAll(
      (nextToken) => client.models.EpisodeState.list({ filter, selectionSet: [...stateFields], limit: 1000, nextToken }),
      toSavedEpisodeState,
      (errors) => {
        if (errors?.length) throw new Error('Could not list listening states')
      },
    )
  }

  async function updatePodcast(input: Parameters<typeof client.mutations.organizePodcast>[0]) {
    required(await client.mutations.organizePodcast(input))
  }

  // ADR 1. The generated model client can't send an update condition. Keep
  // each mutation's full selection set because live updates carry only those fields.
  async function saveListeningChange<T>({
    query, field, input, create, winner, stillSignedIn,
  }: {
    query: string
    field: 'updateEpisodeState' | 'updateBookState'
    input: { id: string; changedAt: string }
    create: () => Promise<{ data: T | null; errors?: GraphQLErrors }>
    winner: () => Promise<{ data: T | null; errors?: GraphQLErrors }>
    stillSignedIn?: () => boolean
  }): Promise<T> {
    const update = async (): Promise<{ data: T | null; errors?: GraphQLErrors }> => {
      try {
        const result = (await client.graphql({
          query,
          variables: {
            input,
            condition: { or: [{ changedAt: { attributeExists: false } }, { changedAt: { le: input.changedAt } }] },
          },
        })) as { data?: Record<string, T | null> }
        return { data: result.data?.[field] ?? null }
      } catch (error) {
        const errors = (error as { errors?: GraphQLErrors } | null)?.errors
        if (!errors) throw error
        return { data: null, errors }
      }
    }
    // A competing create can win the gap after the first conditional update.
    // Retry that update before concluding that a newer listening change won.
    for (const attempt of [update, create, update, winner]) {
      // Amplify obtains credentials per call. Never retry under a replacement session.
      if (stillSignedIn && !stillSignedIn()) throw new Error('Listening session ended')
      const { data, errors } = await attempt()
      if (!data && failedCondition(errors)) continue
      if (errors?.length || !data) throw new Error(errors?.map((error) => error.message).join('; ') ?? 'No record saved')
      return data
    }
    throw new Error('Winning listening state unavailable')
  }

  /** One episode's details, or null if it no longer exists. */
  async function fetchEpisode(id: string): Promise<Episode | null> {
    const { data, errors } = await client.models.Episode.get({ id }, { selectionSet: [...episodeFields] })
    throwIfErrors(errors)
    return data ? toEpisode(data) : null
  }

  return {
    auth: {
      async storedSession(): Promise<StoredSession> {
        try {
          const user = await getCurrentUser()
          return { status: 'signedIn', user: { id: user.userId, email: user.signInDetails?.loginId ?? user.username } }
        } catch (error) {
          // No tokens stored, or Cognito refused to renew them for good (Amplify then clears them).
          const name = error instanceof Error ? error.name : ''
          if (name === 'UserUnAuthenticatedException' || SESSION_ENDED.some((ended) => name.startsWith(ended))) {
            return { status: 'signedOut' }
          }
          // The tokens have expired and renewing them failed for now, as it does with no network.
          return { status: 'unconfirmed' }
        }
      },

      async signIn(email, password): Promise<SignInResult> {
        try {
          const result = await signInClearingStaleSession(email, password)
          if (result.isSignedIn) return { ok: true, user: { id: (await getCurrentUser()).userId, email } }
          return {
            ok: false,
            message: `This account needs a step TinCan does not support (${result.nextStep.signInStep}). See the README.`,
          }
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
            return { ok: false, message: 'Incorrect email or password.' }
          }
          return { ok: false, message: 'Sign-in failed. Check your connection and try again.' }
        }
      },

      async signOut() {
        await signOut()
        return { ok: true }
      },
    },

    data: {
      observePodcasts: (observer) =>
        observeList(client.models.Podcast.observeQuery({ selectionSet: [...podcastFields] }), observer, toPodcast),

      observeCategories: (observer) =>
        observeList(client.models.Category.observeQuery({ selectionSet: [...categoryFields] }), observer, toCategory),

      async createCategory(name) {
        return toCategory(required(await client.mutations.editCategory({ name })))
      },

      async renameCategory(categoryId, name) {
        required(await client.mutations.editCategory({ categoryId, name }))
      },

      async deleteCategory(categoryId) {
        required(await client.mutations.editCategory({ categoryId }))
      },

      // A null removes a field. Choosing a category resets the manual order.
      setPodcastCategory: (id, categoryId) => updatePodcast({ podcastId: id, categoryId, libraryOrder: null }),
      placePodcast: (id, categoryId, libraryOrder) => updatePodcast({ podcastId: id, categoryId, libraryOrder }),
      placeFavorite: (id, favoriteOrder) => updatePodcast({ podcastId: id, favoriteOrder }),

      // Not observeQuery: it can't query an index in order, or stop at a limit.
      // Instead the newest are queried from the date index, and every new or
      // changed episode is watched and sorted in here.
      observeLatestEpisodes(observer) {
        const latest = new Map<string, Episode>()
        let synced = false
        let closed = false
        const failIn = (call: Parameters<LatestFailed>[0]) => (reason: unknown) => {
          if (closed) return
          onLatestFailed?.(call, reason)
          observer.error()
        }
        const deliver = () => {
          if (closed || !synced) return
          const dated = newestFirst([...latest.values()].filter((episode) => episode.publishedAt !== null))
          // Those that fall off the end are forgotten, so the map stays small.
          for (const episode of dated.slice(LATEST_EPISODES_LIMIT)) latest.delete(episode.id)
          observer.next(dated.slice(0, LATEST_EPISODES_LIMIT))
        }
        const take = (record: EpisodeFields | null) => {
          if (closed || !record) return
          latest.set(record.id, toEpisode(record))
          deliver()
        }
        const selectionSet = [...episodeFields]
        const subscriptions = [
          client.models.Episode.onCreate({ selectionSet }).subscribe({ next: take, error: failIn('new') }),
          client.models.Episode.onUpdate({ selectionSet }).subscribe({ next: take, error: failIn('changed') }),
          client.models.Episode.onDelete({ selectionSet }).subscribe({
            next: (record) => {
              if (closed || !record) return
              latest.delete(record.id)
              deliver()
              // Fill the gap from the index with episodes that were past the limit.
              load()
            },
            error: failIn('deleted'),
          }),
        ]

        // Keep one partition for the entire observation, including gap fills.
        // AppSync enforces ownership separately, even for a forged partition key.
        const listener = getCurrentUser()
        async function loadPages() {
          const { userId } = await listener
          let nextToken: string | null = null
          let remaining = LATEST_EPISODES_LIMIT
          do {
            if (closed) return
            const page: Page<EpisodeFields> = await client.models.Episode.listEpisodesByDate(
              { listing: userId },
              { sortDirection: 'DESC', limit: remaining, nextToken, selectionSet },
            )
            throwIfErrors(page.errors)
            // A live event that arrived first is newer than the query's copy.
            for (const record of page.data) if (!latest.has(record.id)) latest.set(record.id, toEpisode(record))
            remaining -= page.data.length
            nextToken = page.nextToken ?? null
          } while (remaining > 0 && nextToken)
          synced = true
          deliver()
        }

        /** One query at a time: deletes that arrive while one runs (an unsubscribe, say) ask for one more. */
        let loading = false
        let loadAgain = false
        function load() {
          if (loading) {
            loadAgain = true
            return
          }
          loading = true
          loadPages()
            .catch(failIn('query'))
            .finally(() => {
              loading = false
              if (loadAgain && !closed) {
                loadAgain = false
                load()
              }
            })
        }
        load()

        return () => {
          closed = true
          subscriptions.forEach((subscription) => subscription.unsubscribe())
        }
      },

      async refreshPodcast(podcastId) {
        const { errors } = await client.mutations.refreshPodcast({ podcastId })
        throwIfErrors(errors)
      },

      observeEpisodes(podcastId, observer) {
        const episodes = new Map<string, Episode>()
        // Even a delete for a not-yet-loaded row must win over a later page.
        const changed = new Set<string>()
        let synced = false
        let closed = false
        const fail = () => {
          if (!closed) observer.error()
        }
        const change = (record: EpisodeFields | null, deleted = false) => {
          if (closed || !record || record.podcastId !== podcastId) return
          if (!synced) changed.add(record.id)
          if (deleted) episodes.delete(record.id)
          else episodes.set(record.id, toEpisode(record))
          if (synced) observer.next([...episodes.values()])
        }
        const options = { filter: { podcastId: { eq: podcastId } }, selectionSet: [...episodeFields] }
        const subscriptions = [
          client.models.Episode.onCreate(options).subscribe({ next: change, error: fail }),
          client.models.Episode.onUpdate(options).subscribe({ next: change, error: fail }),
          client.models.Episode.onDelete(options).subscribe({ next: (record) => change(record, true), error: fail }),
        ]

        async function load() {
          let nextToken: string | null = null
          do {
            const result = await client.graphql({
              query: podcastEpisodes,
              variables: { id: podcastId, nextToken },
            }) as { data?: { getPodcast?: { episodes?: PodcastPage } }; errors?: GraphQLErrors }
            if (closed) return
            throwIfErrors(result.errors)
            const page: PodcastPage | undefined = result.data?.getPodcast?.episodes
            if (!Array.isArray(page?.items) || page.nextToken === undefined) throw new Error('Incomplete episode page')
            for (const record of page.items) {
              if (record.podcastId !== podcastId) throw new Error('Unexpected podcast')
              if (!changed.has(record.id)) episodes.set(record.id, toEpisode(record))
            }
            nextToken = page.nextToken
          } while (nextToken)
          changed.clear()
          synced = true
          observer.next([...episodes.values()])
        }
        load().catch(fail)
        return () => {
          closed = true
          subscriptions.forEach((subscription) => subscription.unsubscribe())
        }
      },

      // Fetched apart from the episode lists, which would otherwise carry every
      // episode's notes, often several kilobytes each, to show none of them.
      async getShowNotes(episodeId) {
        const { data, errors } = await client.models.Episode.get({ id: episodeId }, { selectionSet: ['id', 'showNotes'] })
        throwIfErrors(errors)
        return data?.showNotes ?? null
      },

      async getPublishedChapters(episodeId) {
        const data = required(await client.queries.publishedChapters({ episodeId }))
        if (data.outcome === 'unavailable') throw new Error('The chapters file could not be fetched')
        return data.chapters.map(({ start, title, picture, link }) => ({
          start,
          title,
          ...(picture ? { picture } : {}),
          ...(link ? { link } : {}),
        }))
      },

      async getTranscript(episodeId) {
        const data = required(await client.queries.transcript({ episodeId }))
        if (data.outcome === 'unavailable') throw new Error('The transcript could not be fetched')
        return data.cues.map(({ startSeconds, speaker, text }) => ({
          startSeconds: startSeconds ?? null,
          ...(speaker ? { speaker } : {}),
          text,
        }))
      },

      async searchEpisodes(podcastId, term): Promise<EpisodeSearch> {
        const data = required(await client.queries.searchEpisodes({ podcastId, term }))
        if (data.outcome !== 'found') return { outcome: 'feedUnavailable' }
        return { outcome: 'found', episodes: data.episodes.map(toEpisode), more: data.more }
      },

      async keepEpisode(podcastId, episodeId) {
        const { data, errors } = await client.mutations.keepEpisode({ podcastId, episodeId })
        if (errors?.length || !data?.outcome) throw new Error(errors?.map((e) => e.message).join('; ') ?? 'No result')
        return data.outcome
      },

      async searchPodcasts(term): Promise<PodcastSearch> {
        const data = required(await client.queries.searchPodcasts({ term }))
        return toPodcastSearch(data)
      },

      async topPodcasts(genre): Promise<PodcastSearch> {
        const data = required(await client.queries.topPodcasts({ genre }))
        return toPodcastSearch(data)
      },

      async previewPodcast(feedUrl): Promise<PodcastPreviewResult> {
        const data = required(await client.queries.previewPodcast({ feedUrl }))
        return toPodcastPreview(feedUrl, data)
      },

      async subscribeToFeed(feedUrl): Promise<SubscribeStart> {
        const data = required(await client.mutations.subscribe({ feedUrl }))
        if (data.outcome === 'pending' && data.requestId) return { outcome: 'pending', requestId: data.requestId }
        if (data.outcome === 'alreadySubscribed' && data.podcastId) {
          return { outcome: 'alreadySubscribed', podcastId: data.podcastId }
        }
        if (data.outcome === 'invalidUrl') return { outcome: 'invalidUrl' }
        throw new Error(`Unexpected subscribe result: ${data.outcome}`)
      },

      async unsubscribe(podcastId) {
        required(await client.mutations.unsubscribe({ podcastId }), 'Not unsubscribed')
      },

      observeSubscribeRequest(requestId, observer) {
        const subscription = client.models.SubscribeRequest.observeQuery({
          filter: { id: { eq: requestId } },
          selectionSet: ['id', 'status', 'podcastId'],
        }).subscribe({
          next: ({ items }) => {
            const request = items[0]
            if (!request) return
            const { status, podcastId } = request
            if (status === 'subscribed' || status === 'alreadySubscribed') {
              if (podcastId) observer.next({ status, podcastId })
              else observer.error()
            } else {
              observer.next({ status })
            }
          },
          error: () => observer.error(),
        })
        return () => subscription.unsubscribe()
      },

      observeEpisodeStates(podcastId, observer) {
        const source = client.models.EpisodeState.observeQuery({
          filter: { podcastId: { eq: podcastId } },
          selectionSet: [...stateFields],
        })
        // Wait for every page before letting the listener resume an episode.
        return observeList(source, observer, toSavedEpisodeState, true)
      },

      listBookStates() {
        return listAll(
          (nextToken) => client.models.BookState.list({ limit: 1000, nextToken }),
          toBookState,
          throwIfErrors,
        )
      },

      async saveBookState({ bookId: id, position, finished, at }, stillSignedIn) {
        const input = { id, position, finished, changedAt: new Date(at).toISOString() }
        const saved = await saveListeningChange<BookRecord>({
          query: UPDATE_BOOK_STATE,
          field: 'updateBookState',
          input,
          stillSignedIn,
          create: () => client.models.BookState.create(input),
          async winner() {
            const result = await client.models.BookState.get({ id })
            // An eventually consistent read may not have caught up yet. Keep the change pending then.
            if (!result.data?.changedAt || !(Date.parse(result.data.changedAt) > at)) {
              throw new Error('Winning book state unavailable')
            }
            return result
          },
        })
        return toBookState(saved)
      },

      async saveEpisodeState(episodeId, podcastId, change, changedAt, stillSignedIn): Promise<SavedEpisodeState> {
        const { queueOrder, addedAt, ...rest } = change
        const saved = await saveListeningChange<StateRecord>({
          query: UPDATE_EPISODE_STATE,
          stillSignedIn,
          field: 'updateEpisodeState',
          input: { id: episodeId, ...change, changedAt },
          create: () => client.models.EpisodeState.create({
            id: episodeId,
            podcastId,
            positionSeconds: 0,
            played: false,
            ...rest,
            // Omit absent index keys on creation. Updates can explicitly remove them.
            ...(queueOrder != null && { queueOrder }),
            ...(addedAt != null && { addedAt }),
            changedAt,
          }),
          winner: () => client.models.EpisodeState.get({ id: episodeId }, { selectionSet: [...stateFields] }),
        })
        return toSavedEpisodeState(saved)
      },

      observeQueue(observer) {
        return observeChosenStates(
          () => listStates({ queueOrder: { attributeExists: true } }),
          (state) => state.queueOrder !== null,
          observer,
        )
      },

      observeInProgress(observer) {
        return observeChosenStates(
          () => listStates({ played: { eq: false }, positionSeconds: { gt: 0 } }),
          isInProgress,
          { next: ({ entries }) => observer.next(entries), error: () => observer.error() },
        )
      },
    },
  }

  /**
   * Every episode whose listening state `chosen` picks, with its details and
   * state: all of them once `list` has fetched them, then again whenever any
   * device saves a state that joins, leaves or changes among them. Each
   * delivery is the whole set, with `asOf` as for `QueueSnapshot`.
   *
   * Not observeQuery with a filter: its live updates are filtered too, so it
   * would miss an episode leaving. Instead the chosen states are listed, and
   * every state change is watched and sorted here.
   */
  function observeChosenStates(
    list: () => Promise<SavedEpisodeState[]>,
    chosen: (state: SavedEpisodeState) => boolean,
    observer: Observer<QueueSnapshot>,
  ): () => void {
    /** The latest state seen of each episode, chosen or not, so an older event cannot undo a newer one. */
    const latest = new Map<string, SavedEpisodeState>()
    const episodes = new Map<string, Episode>()
    /** Its state was deleted, or its episode is gone with its podcast: left out until its state changes again. */
    const leftOut = new Set<string>()
    /** The latest save any live event has shown; null until the first. */
    let asOf: string | null = null
    let synced = false
    let closed = false
    const fail = () => {
      if (!closed) observer.error()
    }

    const shown = (state: SavedEpisodeState) => chosen(state) && !leftOut.has(state.episodeId)

    /** Keeps the state if it is the newest seen. Returns whether it changes what is shown. */
    function take(state: SavedEpisodeState, deleted = false): boolean {
      const current = latest.get(state.episodeId)
      if (current && Date.parse(current.updatedAt) > Date.parse(state.updatedAt)) return false
      const wasShown = current !== undefined && shown(current)
      latest.set(state.episodeId, state)
      if (deleted) leftOut.add(state.episodeId)
      else leftOut.delete(state.episodeId)
      return wasShown || shown(state)
    }

    const showing = () => [...latest.values()].filter(shown)

    /** Sends the whole set, once the details of every episode in it have been fetched. */
    async function deliver(snapshotAsOf: string | null) {
      let missing = showing().filter((state) => !episodes.has(state.episodeId))
      while (missing.length) {
        const found = await Promise.all(missing.map((state) => fetchEpisode(state.episodeId)))
        if (closed) return
        missing.forEach(({ episodeId }, i) => {
          const episode = found[i]
          if (episode) episodes.set(episodeId, episode)
          else leftOut.add(episodeId)
        })
        missing = showing().filter((state) => !episodes.has(state.episodeId))
      }
      if (closed) return
      observer.next({
        entries: showing().map((state) => ({ state, episode: episodes.get(state.episodeId)! })),
        asOf: snapshotAsOf,
      })
    }

    function onEvent(state: SavedEpisodeState, deleted = false) {
      if (asOf === null || Date.parse(state.updatedAt) > Date.parse(asOf)) asOf = state.updatedAt
      if (take(state, deleted) && synced) deliver(asOf).catch(fail)
    }
    const selectionSet = [...stateFields]
    const subscriptions = [
      client.models.EpisodeState.onCreate({ selectionSet }).subscribe({ next: (record) => onEvent(toSavedEpisodeState(record)), error: fail }),
      client.models.EpisodeState.onUpdate({ selectionSet }).subscribe({ next: (record) => onEvent(toSavedEpisodeState(record)), error: fail }),
      client.models.EpisodeState.onDelete({ selectionSet }).subscribe({
        next: (record) => onEvent(toSavedEpisodeState(record), true),
        error: fail,
      }),
    ]

    list()
      .then((states) => {
        if (closed) return
        for (const state of states) take(state)
        synced = true
        // A fresh fetch: it takes account of every save so far.
        return deliver(null)
      })
      .catch(fail)

    return () => {
      closed = true
      subscriptions.forEach((subscription) => subscription.unsubscribe())
    }
  }
}

/** Errors renewing a session that mean it is over: Amplify clears its tokens on these. */
const SESSION_ENDED = [
  'NotAuthorizedException',
  'TokenRevokedException',
  'UserNotFoundException',
  'PasswordResetRequiredException',
  'UserNotConfirmedException',
  'RefreshTokenReuseException',
]

const UPDATE_BOOK_STATE = /* GraphQL */ `
  mutation UpdateBookState($input: UpdateBookStateInput!, $condition: ModelBookStateConditionInput) {
    updateBookState(input: $input, condition: $condition) {
      id
      position
      finished
      changedAt
      createdAt
      updatedAt
    }
  }
`

type BookRecord = Pick<Schema['BookState']['type'], 'id' | 'position' | 'finished' | 'changedAt'>

function toBookState({ id, position, finished, changedAt }: BookRecord): BookState {
  return { bookId: id, position, finished, at: changedAt ? Date.parse(changedAt) : 0 }
}

const UPDATE_EPISODE_STATE = /* GraphQL */ `
  mutation UpdateEpisodeState($input: UpdateEpisodeStateInput!, $condition: ModelEpisodeStateConditionInput) {
    updateEpisodeState(input: $input, condition: $condition) {
      id
      podcastId
      positionSeconds
      played
      queueOrder
      addedAt
      changedAt
      createdAt
      updatedAt
    }
  }
`

type StateRecord = Pick<Schema['EpisodeState']['type'], (typeof stateFields)[number]>

/** An episode as the data API returns it, with the fields the client selects. */
interface EpisodeFields {
  id: string
  podcastId: string
  title: string
  publishedAt?: string | null
  durationSeconds?: number | null
  enclosureUrl: string
  /** Absent from a search of a feed's older episodes, which counts as none. */
  transcriptKind?: string | null
}

const toCategory = ({ id, name }: Category): Category => ({ id, name })

function toPodcast(record: Pick<Schema['Podcast']['type'], (typeof podcastFields)[number]>): Podcast {
  return {
    id: record.id,
    title: record.title,
    author: record.author ?? null,
    artworkUrl: record.artworkUrl ?? null,
    description: record.description ?? null,
    lastFetchedAt: record.lastFetchedAt ?? null,
    lastFetchError: record.lastFetchError ?? null,
    categoryId: record.categoryId ?? null,
    libraryOrder: record.libraryOrder ?? null,
    favoriteOrder: record.favoriteOrder ?? null,
  }
}

/** A search's or a chart's answer, as the client holds it. */
function toPodcastSearch(data: Schema['SearchPodcastsResult']['type']): PodcastSearch {
  if (data.outcome === 'directoryUnavailable') return { outcome: 'directoryUnavailable' }
  return {
    outcome: 'found',
    podcasts: data.podcasts.map((podcast) => ({
      title: podcast.title,
      author: podcast.author ?? null,
      artworkUrl: podcast.artworkUrl ?? null,
      feedUrl: podcast.feedUrl,
      podcastId: podcast.podcastId ?? null,
    })),
  }
}

/** A podcast preview answer, mapping episodes to deterministic synthetic preview IDs. */
function toPodcastPreview(feedUrl: string, data: Schema['PreviewPodcastResult']['type']): PodcastPreviewResult {
  if (data.outcome !== 'found' || !data.podcast) {
    return { outcome: data.outcome === 'found' ? 'unreachable' : data.outcome }
  }
  const podcastId = previewPodcastId(feedUrl)
  return {
    outcome: 'found',
    podcast: {
      title: data.podcast.title,
      author: data.podcast.author ?? null,
      artworkUrl: data.podcast.artworkUrl ?? null,
      description: data.podcast.description ?? null,
      episodes: data.podcast.episodes.map((episode) => ({
        id: previewEpisodeId(feedUrl, episode.guid),
        podcastId,
        guid: episode.guid,
        title: episode.title,
        publishedAt: episode.publishedAt ?? null,
        durationSeconds: episode.durationSeconds ?? null,
        enclosureUrl: episode.enclosureUrl,
        showNotes: episode.showNotes ?? null,
      })),
    },
  }
}

function toEpisode(record: EpisodeFields): Episode {
  return {
    id: record.id,
    podcastId: record.podcastId,
    title: record.title,
    publishedAt: record.publishedAt ?? null,
    durationSeconds: record.durationSeconds ?? null,
    enclosureUrl: record.enclosureUrl,
    hasTranscript: Boolean(record.transcriptKind),
  }
}

function toSavedEpisodeState(record: StateRecord): SavedEpisodeState {
  const { id, podcastId, positionSeconds, played, queueOrder, addedAt, updatedAt } = record
  return {
    episodeId: id,
    podcastId,
    positionSeconds,
    played,
    queueOrder: queueOrder ?? null,
    addedAt: addedAt ?? null,
    updatedAt,
  }
}

function observeList<T, Item>(
  source: {
    subscribe(handler: { next(page: { items: T[]; isSynced: boolean }): void; error(): void }): { unsubscribe(): void }
  },
  observer: Observer<Item[]>,
  convert: (item: T) => Item,
  waitForSync = false,
) {
  const subscription = source.subscribe({
    next: ({ items, isSynced }) => {
      if (!waitForSync || isSynced) observer.next(items.map(convert))
    },
    error: () => observer.error(),
  })
  return () => subscription.unsubscribe()
}

function required<T>({ data, errors }: { data: T; errors?: GraphQLErrors }, missing = 'No result'): NonNullable<T> {
  if (errors?.length || !data) throw new Error(errors?.map((e) => e.message).join('; ') ?? missing)
  return data
}

function throwIfErrors(errors: GraphQLErrors | undefined) {
  if (errors?.length) throw new Error(errors.map((e) => e.message).join('; '), { cause: errors })
}

/** The data API refused a write because the record did, or did not, exist. */
function failedCondition(errors: readonly { errorType?: string }[] | undefined): boolean {
  return errors?.some((error) => error.errorType?.includes('ConditionalCheckFailed')) ?? false
}

/** Signs in; if leftover tokens make Cognito think a session exists, drops them and retries once. */
async function signInClearingStaleSession(email: string, password: string) {
  try {
    return await signIn({ username: email, password })
  } catch (error) {
    if (!(error instanceof Error && error.name === 'UserAlreadyAuthenticatedException')) throw error
    await signOut()
    return signIn({ username: email, password })
  }
}
