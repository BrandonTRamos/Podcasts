import { SUBSCRIBE_DEADLINE_MS } from '../amplify/data/subscribeDeadline'
import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/data'
import { confirmSignIn, fetchAuthSession, getCurrentUser, signIn, signOut } from 'aws-amplify/auth'
import { newestFirst } from '../amplify/data/latestEpisodes'
import { listAll, type GraphQLErrors } from '../amplify/data/pages'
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

// The nested field uses the podcastId index, not the full owner partition.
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

interface Binding { owner: string; current: () => boolean }

function boundClient({ owner, current }: Binding) {
  const check = () => {
    if (!owner || !current()) throw new Error('Listening session ended')
  }
  async function headers() {
    check()
    const token = (await fetchAuthSession()).tokens?.accessToken
    check()
    if (!token || token.payload.sub !== owner) throw new Error('Listening session ended')
    return { Authorization: token.toString() }
  }
  // Explicit authorization also covers subscription handshakes and reconnects.
  // Don't let Amplify resolve another session after the owner check.
  const client = generateClient<Schema>({ authMode: 'none', headers })
  const subscribe = client.graphql.bind(client) as (options: { query: string; variables?: Record<string, unknown> }) => unknown
  async function request(query: string, variables: unknown) {
    const url = Amplify.getConfig().API?.GraphQL?.endpoint
    if (!url) throw new Error('Library unavailable')
    const authorization = await headers()
    check()
    const response = await fetch(url, {
      method: 'POST', headers: { ...authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }), redirect: 'error', cache: 'no-store',
    })
    if (!response.ok) throw new Error('Library unavailable')
    const result = await response.json()
    check()
    if (result.errors?.length || !result.data) throw new Error('Library operation unavailable')
    return result
  }
  // Generated list pages, observeQuery and custom operations all dispatch via
  // this client. The built-in POST retries behind the session fence; use one
  // attempt and let the app retry through the same credential check instead.
  client.graphql = ((options: { query: string; variables?: Record<string, unknown> }) => {
    if (/^\s*subscription\b/.test(options.query)) return subscribe(options)
    return request(options.query, options.variables)
  }) as typeof client.graphql
  return client
}

export async function isLegacyOwner(owner: string, current = () => true): Promise<boolean> {
  const { data, errors } = await boundClient({ owner, current }).queries.legacyOwner()
  if (errors?.length || typeof data !== 'boolean') throw new Error('Could not verify library')
  return data
}

/** Unbound services can authenticate but cannot access data. */
export function amplifyServices(onLatestFailed?: LatestFailed, binding?: Binding): Pick<Services, 'auth' | 'data'> {
  const { owner, current } = binding ?? { owner: '', current: () => false }
  const client = boundClient({ owner, current })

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

  async function updatePodcast(input: Schema['arrangePodcast']['args']) {
    required(await client.mutations.arrangePodcast(input))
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
          return { status: 'signedIn', user: { id: user.userId, email: user.signInDetails?.loginId ?? (user.username.includes('@') ? user.username : '') } }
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
          if (result.nextStep.signInStep === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') {
            return { ok: false, newPassword: true, message: '' }
          }
          return { ok: false, message: 'Sign-in failed. Check your invitation and try again.' }
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
            return { ok: false, message: 'Incorrect email or password.' }
          }
          return { ok: false, message: 'Sign-in failed. Check your connection and try again.' }
        }
      },

      async confirmPassword(email, password): Promise<SignInResult> {
        try {
          const result = await confirmSignIn({ challengeResponse: password })
          if (result.isSignedIn) return { ok: true, user: { id: (await getCurrentUser()).userId, email } }
        } catch (error) {
          if (error instanceof Error && error.name === 'InvalidPasswordException') {
            return { ok: false, newPassword: true, message: 'Choose a stronger password and try again.' }
          }
        }
        return { ok: false, message: 'Couldn’t finish sign-in. Start again with your invitation.' }
      },

      async signOut() {
        await signOut()
        return { ok: true }
      },
    },

    data: {
      observePodcasts: (observer) =>
        observeList(client.models.Podcast.observeQuery({ selectionSet: [...podcastFields] }), observer, toPodcast, current),

      observeCategories: (observer) =>
        observeList(client.models.Category.observeQuery({ selectionSet: [...categoryFields] }), observer, toCategory, current),

      async createCategory(name) {
        return toCategory(required(await client.mutations.addCategory({ name })))
      },

      async renameCategory(id, name) {
        required(await client.mutations.renameCategory({ id, name }))
      },

      async deleteCategory(id) {
        required(await client.mutations.removeCategory({ id }))
      },

      // A null removes a field. Choosing a category resets the manual order.
      setPodcastCategory: (id, categoryId) => updatePodcast({ id, categoryId, libraryOrder: null }),
      placePodcast: (id, categoryId, libraryOrder) => updatePodcast({ id, categoryId, libraryOrder }),
      placeFavorite: (id, favoriteOrder) => updatePodcast({ id, favoriteOrder }),

      // Not observeQuery: it can't query an index in order, or stop at a limit.
      // Instead the newest are queried from the date index, and every new or
      // changed episode is watched and sorted in here.
      observeLatestEpisodes(observer) {
        const latest = new Map<string, Episode>()
        const deleted = new Set<string>()
        let synced = false
        let closed = false
        const failIn = (call: Parameters<LatestFailed>[0]) => (reason: unknown) => {
          if (!current() || closed) return
          onLatestFailed?.(call, reason)
          observer.error()
        }
        const deliver = () => {
          if (!current() || closed || !synced) return
          const dated = newestFirst([...latest.values()].filter((episode) => episode.publishedAt !== null))
          // Those that fall off the end are forgotten, so the map stays small.
          for (const episode of dated.slice(LATEST_EPISODES_LIMIT)) latest.delete(episode.id)
          observer.next(dated.slice(0, LATEST_EPISODES_LIMIT))
        }
        const take = (record: EpisodeFields) => {
          if (!current() || closed || !record || deleted.has(record.id)) return
          const wasDated = latest.get(record.id)?.publishedAt
          latest.set(record.id, toEpisode(record))
          deliver()
          if (wasDated && wasDated !== record.publishedAt) load()
        }
        const selectionSet = [...episodeFields]
        const subscriptions = [
          client.models.Episode.onCreate({ selectionSet }).subscribe({ next: take, error: failIn('new') }),
          client.models.Episode.onUpdate({ selectionSet }).subscribe({ next: take, error: failIn('changed') }),
          client.models.Episode.onDelete({ selectionSet }).subscribe({
            next: (record) => {
              if (!current() || closed || !record) return
              deleted.add(record.id)
              latest.delete(record.id)
              deliver()
              // Fill the gap from the index with episodes that were past the limit.
              load()
            },
            error: failIn('deleted'),
          }),
        ]

        /** One query at a time: deletes that arrive while one runs (an unsubscribe, say) ask for one more. */
        let loading = false
        let loadAgain = false
        async function readLatest() {
          let nextToken: string | null = null
          let count = 0
          do {
            const page: { data: EpisodeFields[]; nextToken?: string | null; errors?: GraphQLErrors } = await client.models.Episode.listEpisodesByDate(
              { listing: owner },
              { sortDirection: 'DESC', limit: LATEST_EPISODES_LIMIT, selectionSet, nextToken },
            )
            if (closed || !current()) return
            throwIfErrors(page.errors)
            for (const record of page.data) {
              // Deletes can reach the phone before the index catches up.
              if (deleted.has(record.id)) continue
              if (!latest.has(record.id)) latest.set(record.id, toEpisode(record))
              if (latest.get(record.id)?.publishedAt) count++
            }
            nextToken = page.nextToken ?? null
          } while (nextToken && count < LATEST_EPISODES_LIMIT)
          synced = true
          deliver()
        }
        function load() {
          if (loading) {
            loadAgain = true
            return
          }
          loading = true
          readLatest()
            .catch(failIn('query'))
            .finally(() => {
              loading = false
              if (current() && loadAgain && !closed) {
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
          if (current() && !closed) observer.error()
        }
        const change = (record: EpisodeFields | null, deleted = false) => {
          if (!current() || closed || !record || record.podcastId !== podcastId) return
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
            if (!current() || closed) return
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
        if (errors?.length || !data?.outcome) throw new Error('No result')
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
        const [id, attempt] = requestId.split(':')
        const selectionSet = ['id', 'attempt', 'status', 'podcastId'] as const
        type Request = Pick<Schema['SubscribeRequest']['type'], typeof selectionSet[number]>
        let done = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const fail = () => {
          if (done || !current()) return
          done = true
          observer.error()
        }
        const deadline = setTimeout(fail, SUBSCRIBE_DEADLINE_MS)
        function accept(request: Request | null) {
          if (done || !current()) return
          if (!request || request.id !== id || !attempt || request.attempt !== attempt) return fail()
          const { status, podcastId } = request
          if (status === 'pending') return
          if (status === 'subscribed' || status === 'alreadySubscribed') {
            if (!podcastId) return fail()
            done = true
            observer.next({ status, podcastId })
          } else {
            done = true
            observer.next({ status })
          }
        }
        // An update can beat both socket setup and the owner index. Read the
        // slot consistently until settled; never accept a later attempt.
        async function readSlot() {
          if (done || !current()) return
          try {
            accept(required(await client.models.SubscribeRequest.get({ id }, { selectionSet: [...selectionSet] })))
            if (!done && current()) timer = setTimeout(readSlot, 5000)
          } catch {
            fail()
          }
        }
        const subscription = client.models.SubscribeRequest.onUpdate({
          filter: { attempt: { eq: attempt } }, selectionSet: [...selectionSet],
        }).subscribe({ next: accept, error: fail })
        void readSlot()
        return () => {
          done = true
          clearTimeout(deadline)
          clearTimeout(timer)
          subscription.unsubscribe()
        }
      },

      observeEpisodeStates(podcastId, observer) {
        const source = client.models.EpisodeState.observeQuery({
          filter: { podcastId: { eq: podcastId } },
          selectionSet: [...stateFields],
        })
        // Wait for every page before letting the listener resume an episode.
        return observeList(source, observer, toSavedEpisodeState, current, true)
      },

      listBookStates() {
        return listAll(
          (nextToken) => client.models.BookState.list({ limit: 1000, nextToken }),
          toBookState,
          throwIfErrors,
        )
      },

      async saveBookState({ bookId, position, finished, at }, stillSignedIn) {
        const active = () => current() && (stillSignedIn?.() ?? true)
        const source = stillSignedIn ? boundClient({ owner, current: active }) : client
        const saved = required(await source.mutations.saveBook({ bookId, position, finished, changedAt: new Date(at).toISOString() }))
        if (!active() || saved.id !== bookId || !saved.changedAt || !(Date.parse(saved.changedAt) >= at)) {
          throw new Error('Winning book state unavailable')
        }
        return toBookState(saved)
      },

      async saveEpisodeState(id, podcastId, change, changedAt): Promise<SavedEpisodeState> {
        const { positionSeconds, played, queueOrder, addedAt } = change
        const saved = required(await client.mutations.saveEpisode({ id, podcastId, changedAt, positionSeconds, played, queueOrder, addedAt }))
        if (!current() || saved.id !== id || saved.podcastId !== podcastId) throw new Error('Listening state unavailable')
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
      if (current() && !closed) observer.error()
    }

    const shown = (state: SavedEpisodeState) => chosen(state) && !leftOut.has(state.episodeId)

    /** Keeps the state if it is the newest seen. Returns whether it changes what is shown. */
    function take(state: SavedEpisodeState, deleted = false): boolean {
      const prior = latest.get(state.episodeId)
      if (prior && Date.parse(prior.updatedAt) > Date.parse(state.updatedAt)) return false
      const wasShown = prior !== undefined && shown(prior)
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
        if (!current() || closed) return
        missing.forEach(({ episodeId }, i) => {
          const episode = found[i]
          if (episode) episodes.set(episodeId, episode)
          else leftOut.add(episodeId)
        })
        missing = showing().filter((state) => !episodes.has(state.episodeId))
      }
      if (!current() || closed) return
      observer.next({
        entries: showing().map((state) => ({ state, episode: episodes.get(state.episodeId)! })),
        asOf: snapshotAsOf,
      })
    }

    function onEvent(state: SavedEpisodeState, deleted = false) {
      if (closed || !current()) return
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
        if (!current() || closed) return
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

type BookRecord = Pick<Schema['BookState']['type'], 'id' | 'position' | 'finished' | 'changedAt'>

function toBookState({ id, position, finished, changedAt }: BookRecord): BookState {
  return { bookId: id, position, finished, at: changedAt ? Date.parse(changedAt) : 0 }
}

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
  current: () => boolean,
  waitForSync = false,
) {
  const subscription = source.subscribe({
    next: ({ items, isSynced }) => {
      if (current() && (!waitForSync || isSynced)) observer.next(items.map(convert))
    },
    error: () => { if (current()) observer.error() },
  })
  return () => subscription.unsubscribe()
}

function required<T>({ data, errors }: { data: T; errors?: GraphQLErrors }, missing = 'No result'): NonNullable<T> {
  if (errors?.length || !data) throw new Error(missing)
  return data
}

function throwIfErrors(errors: GraphQLErrors | undefined) {
  if (errors?.length) throw new Error('Library unavailable')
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
