import { toPodcastPreview, toPodcastSearch } from './directoryResults'
import { sequenceOf } from '../amplify/feeds/sequence'
import { generateClient } from 'aws-amplify/data'
import { confirmResetPassword, fetchAuthSession, getCurrentUser, resetPassword, signOut, updatePassword } from 'aws-amplify/auth'
import { episodeBatch, episodesInOrder } from '../amplify/data/episodeBatch'
import { newestFirst, timestamp } from '../amplify/data/latestEpisodes'
import { listAll, type GraphQLErrors, type Page } from '../amplify/data/pages'
import { Amplify } from 'aws-amplify'
import type { NativeAudio } from './native/audio'
import { beginSignIn, finishSignInStep, newPasswordChallenge, signInClearingStaleSession } from './amplifyFirstLogin'
import { episodeFields, modelFields, noteFields } from './modelFields'
import { stateObservations } from './stateObservations'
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
  type SavedEpisodeState,
  type Services,
  type SignInResult,
  type StoredSession,
  type SubscribeStart,
} from './services'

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

const { EpisodeState: stateFields, Podcast: podcastFields, Category: categoryFields } = modelFields

/** Told which of the four calls behind the latest episodes failed, and why. */
export type LatestFailed = (call: 'query' | 'new' | 'changed' | 'deleted', reason: unknown) => void

/** Production auth and data: Cognito for auth, the AppSync data API for data. `onLatestFailed` only looks on. */
export function amplifyServices(onLatestFailed?: LatestFailed, configurePrepared?: NativeAudio['configurePrepared']):
  Pick<Services, 'auth' | 'data'> {
  const client = generateClient<Schema>()
  let eligibilityRequest = 0

  type StateFilter = NonNullable<Parameters<typeof client.models.EpisodeState.list>[0]>['filter']

  function openListening(stillSignedIn?: (subject: string) => boolean) {
    return stateObservations({
      async episodes(ids) {
        const { authToken } = await listenerCredentials(stillSignedIn)
        if (ids.length === 1) {
          const { data, errors } = await client.models.Episode.get({ id: ids[0] }, { authToken, selectionSet: [...episodeFields] })
          throwIfErrors(errors)
          return [data ? toEpisode(data) : null]
        }
        const answer = await client.graphql({ ...episodeBatch(ids, episodeFields), authToken }) as {
          data: Record<string, EpisodeFields | null>; errors?: GraphQLErrors
        }
        throwIfErrors(answer.errors)
        return episodesInOrder(ids, answer.data).map(row => row && toEpisode(row))
      },
      subscribe({ next, error }) {
        const model = client.models.EpisodeState
        const selectionSet = [...stateFields]
        const subscriptions = [
          model.onCreate({ selectionSet }).subscribe({ next: row => next(toSavedEpisodeState(row)), error }),
          model.onUpdate({ selectionSet }).subscribe({ next: row => next(toSavedEpisodeState(row)), error }),
          model.onDelete({ selectionSet }).subscribe({ next: row => next(toSavedEpisodeState(row), true), error }),
        ]
        return () => subscriptions.forEach(subscription => subscription.unsubscribe())
      },
      async list(which, active) {
        const filter: StateFilter = which === 'queue' ? { queueOrder: { attributeExists: true } }
          : which === 'inProgress' ? { played: { eq: false }, positionSeconds: { gt: 0 } }
          : { or: which.map(id => ({ podcastId: { eq: id } })) }
        const { authToken, subject } = await listenerCredentials(stillSignedIn)
        return listAll(
          nextToken => {
            if (!active() || (stillSignedIn && !stillSignedIn(subject))) throw new Error('Listening session ended')
            return client.models.EpisodeState.list({ authToken, filter, selectionSet: [...stateFields], limit: 1000, nextToken })
          },
          toSavedEpisodeState, throwIfErrors,
        )
      },
    })
  }

  async function updatePodcast(input: Parameters<typeof client.mutations.organizePodcast>[0]) {
    required(await client.mutations.organizePodcast(input))
  }

  return {
    auth: {
      async refreshPreparedAccess(stillSignedIn) {
        const request = ++eligibilityRequest
        const { authToken, subject: owner } = await listenerCredentials(stillSignedIn)
        const { data, errors } = await client.queries.adSkippingEligible({ authToken })
        if (errors?.length || typeof data !== 'boolean') throw new Error('Eligibility unavailable')
        const eligible = data
        if (configurePrepared && request === eligibilityRequest && stillSignedIn(owner)) {
          const endpoint = Amplify.getConfig().API?.GraphQL?.endpoint
          if (eligible && !endpoint) throw new Error('Missing prepared playback endpoint')
          const access = eligible ? { owner, endpoint, token: authToken } : { owner }
          await configurePrepared(access).catch(() => {}) // A closed page cannot configure native audio.
        }
        return eligible
      },
      async originalListener() {
        const { data, errors } = await client.models.LibraryUpgrade.get({ id: 'legacy-v1' }, { selectionSet: [...modelFields.LibraryUpgrade] })
        if (!errors?.length && data?.ready) return data.listenerId
      },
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

      async signIn(email, password, setupTokens): Promise<SignInResult> {
        const attempt = beginSignIn()
        if (!attempt) return { ok: false, message: 'A previous sign-in is still finishing. Wait a moment and try again.' }
        try {
          const result = await signInClearingStaleSession(email, password)
          if (result.isSignedIn) return { ok: true, user: { id: (await getCurrentUser()).userId, email } }
          if (result.nextStep.signInStep === 'RESET_PASSWORD') {
            return { ok: false, step: 'resetPassword', message: 'Reset your password before signing in.' }
          }
          if (setupTokens && result.nextStep.signInStep === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED' &&
              !result.nextStep.missingAttributes?.length) {
            return newPasswordChallenge(email, setupTokens, attempt)
          }
          return { ok: false, message: 'TinCan can’t complete this sign-in. Contact your administrator.' }
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
            return {
              ok: false,
              message: 'Incorrect email or password. If your temporary password expired, ask your administrator for a new temporary password.',
            }
          }
          return { ok: false, message: 'Sign-in failed. Check your connection and try again.' }
        } finally {
          finishSignInStep()
        }
      },

      async requestResetCode(username) {
        try {
          const result = await resetPassword({ username })
          if (result.isPasswordReset && result.nextStep.resetPasswordStep === 'DONE') return 'reset'
          return result.nextStep.resetPasswordStep === 'CONFIRM_RESET_PASSWORD_WITH_CODE' ? 'code' : 'unavailable'
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          if (isThrottled(name)) return 'limited'
          // Missing accounts, pending invitations and undeliverable mail must
          // lead to the same prompt as a successful request.
          if (['UserNotFoundException', 'InvalidParameterException', 'NotAuthorizedException',
            'UserNotConfirmedException', 'CodeDeliveryFailureException'].includes(name)) return 'code'
          return 'unavailable'
        }
      },

      async confirmReset(username, confirmationCode, newPassword) {
        try {
          await confirmResetPassword({ username, confirmationCode, newPassword })
          return 'reset'
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          if (isThrottled(name)) return 'limited'
          if (name === 'ExpiredCodeException') return 'expired'
          if (name === 'InvalidPasswordException' || name === 'PasswordHistoryPolicyViolationException') return 'rejected'
          if (['CodeMismatchException', 'UserNotFoundException', 'NotAuthorizedException',
            'UserNotConfirmedException', 'InvalidParameterException'].includes(name)) return 'incorrect'
          return 'uncertain'
        }
      },

      async changePassword(oldPassword, newPassword, canSubmit) {
        if (!canSubmit()) return 'unavailable'
        try {
          await updatePassword({ oldPassword, newPassword })
          return 'changed'
        } catch (error) {
          const name = error instanceof Error ? error.name : ''
          // Cognito uses the same exception for a wrong password and an
          // invalid access token. Never pass provider text to the screen.
          if (name === 'NotAuthorizedException') {
            return error instanceof Error && /access token/i.test(error.message) ? 'expired' : 'incorrect'
          }
          if (name === 'UserUnAuthenticatedException' || SESSION_ENDED.includes(name)) return 'expired'
          if (name === 'InvalidPasswordException' || name === 'PasswordHistoryPolicyViolationException') return 'rejected'
          if (name === 'InvalidParameterException') return 'invalid'
          if (isThrottled(name)) return 'limited'
          return 'uncertain'
        }
      },

      async signOut() {
        await signOut()
        return { ok: true }
      },
    },

    data: {
      async requestAdRemoval(episodeId, stillSignedIn) {
        const { authToken, subject } = await listenerCredentials(stillSignedIn)
        const { data, errors } = await client.mutations.requestAdRemoval({ episodeId }, { authToken })
        if (stillSignedIn && !stillSignedIn(subject)) throw new Error('Listening session ended')
        if (errors?.length || (data !== 'queued' && data !== 'existing' && data !== 'unavailable')) throw new Error('Request failed')
        return data
      },
      async adRemovalJobs(stillSignedIn) {
        const { authToken, subject } = await listenerCredentials(stillSignedIn)
        const { data, errors } = await client.queries.adRemovalJobs({ authToken })
        if (stillSignedIn && !stillSignedIn(subject)) throw new Error('Listening session ended')
        if (errors?.length || typeof data !== 'string') throw new Error('Ad removal unavailable')
        const result = JSON.parse(data)
        if (typeof result?.active !== 'boolean' || !Array.isArray(result.jobs)) throw new Error('Invalid queue')
        const jobs = new Map<string, 'queued' | 'processing'>()
        for (const job of result.jobs) {
          if (typeof job?.episodeId !== 'string' || !job.episodeId || jobs.has(job.episodeId)
            || (job.status !== 'queued' && job.status !== 'processing')) throw new Error('Invalid job')
          jobs.set(job.episodeId, job.status)
        }
        return { active: result.active, jobs }
      },
      async preparedEpisodes(stillSignedIn) {
        const { authToken, subject } = await listenerCredentials(stillSignedIn)
        const ready = new Map<string, number>()
        const seen = new Set<string>()
        let after: string | undefined
        // One partial, malformed or unauthorized answer invalidates the entire snapshot.
        for (let page = 0; page < 100; page++) {
          const { data, errors } = await client.queries.preparedEpisodes(after ? { after } : {}, { authToken })
          if (stillSignedIn && !stillSignedIn(subject)) throw new Error('Listening session ended')
          if (errors?.length || typeof data !== 'string') throw new Error('Prepared episodes unavailable')
          const result = JSON.parse(data)
          if (!Array.isArray(result?.episodes)) throw new Error('Invalid prepared episodes')
          for (const item of result.episodes) {
            if (typeof item?.episodeId !== 'string' || !item.episodeId || !Number.isSafeInteger(item.expires) ||
                item.expires <= 0 || ready.has(item.episodeId)) throw new Error('Invalid prepared episode')
            ready.set(item.episodeId, item.expires)
          }
          if (result.next === undefined) return ready
          if (typeof result.next !== 'string' || !result.next || seen.has(result.next)) throw new Error('Invalid prepared cursor')
          seen.add(result.next)
          after = result.next
        }
        throw new Error('Prepared episode listing too large')
      },

      observePodcasts: (observer) =>
        observeList(client.models.Podcast.observeQuery({ selectionSet: [...podcastFields] }), observer, toPodcast, true),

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
        let oldestAt = -Infinity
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
          const shown = dated.slice(0, LATEST_EPISODES_LIMIT)
          oldestAt = shown.length >= LATEST_EPISODES_LIMIT ? timestamp(shown[shown.length - 1].publishedAt) : -Infinity
          observer.next(shown)
        }
        const take = (record: EpisodeFields | null) => {
          if (closed || !record) return
          const episode = toEpisode(record)
          if (episode.publishedAt === null) {
            if (latest.delete(episode.id)) deliver()
            return
          }
          if (synced && !latest.has(episode.id) && latest.size >= LATEST_EPISODES_LIMIT && timestamp(episode.publishedAt) < oldestAt) {
            return
          }
          latest.set(episode.id, episode)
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
        const { data, errors } = await client.models.Episode.get({ id: episodeId }, { selectionSet: [...noteFields] })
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

      async episodeArchive(podcastId, stillSignedIn) {
        const { authToken, subject } = await listenerCredentials(stillSignedIn)
        const episodes: Episode[] = []
        const seen = new Set<string>()
        let token: string | null = null
        do {
          const page: Schema['EpisodeArchivePage']['type'] = required(await client.queries.episodeArchive({ podcastId, token }, { authToken }))
          if (stillSignedIn && !stillSignedIn(subject)) throw new Error('Listening session ended')
          if (!Array.isArray(page.episodes) || page.token === undefined || page.token === '' ||
              (page.token && seen.has(page.token))) throw new Error('Incomplete archive')
          for (const record of page.episodes) {
            if (record.podcastId !== podcastId) throw new Error('Unexpected podcast')
            episodes.push(toEpisode(record))
          }
          token = page.token
          if (token) seen.add(token)
        } while (token)
        return episodes
      },

      async keepEpisode(podcastId, episodeId, { ifMissing, stillSignedIn } = {}) {
        const { authToken } = await listenerCredentials(stillSignedIn)
        const { data, errors } = await client.mutations.keepEpisode({ podcastId, episodeId, ifMissing }, { authToken })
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
          selectionSet: [...modelFields.SubscribeRequest],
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

      openListening,
      ...openListening(),

      async listBookStates(stillSignedIn) {
        const { authToken } = await listenerCredentials(stillSignedIn)
        return listAll(
          (nextToken) => client.models.BookState.list({ limit: 1000, nextToken, authToken, selectionSet: [...modelFields.BookState] }),
          toBookState,
          throwIfErrors,
        )
      },

      async saveBookState({ bookId, position, finished, at }, stillSignedIn) {
        const { authToken } = await listenerCredentials(stillSignedIn)
        const input = { bookId, position, finished, changedAt: new Date(at).toISOString() }
        return toBookState(required(await client.mutations.saveBookState(input, { authToken })))
      },

      async saveSequence(sequence, stillSignedIn) {
        const { authToken } = await listenerCredentials(stillSignedIn)
        return required(await client.mutations.saveSequence(sequence, { authToken }))
      },

      async saveEpisodeState(episodeId, podcastId, change, changedAt, stillSignedIn): Promise<SavedEpisodeState> {
        if (stillSignedIn && !stillSignedIn()) throw new Error('Listening session ended')
        const { positionSeconds, played, queueOrder, addedAt } = change
        const saved = required(await client.mutations.saveEpisodeState({
          episodeId, podcastId, changedAt, positionSeconds, played, queueOrder, addedAt,
        }))
        return toSavedEpisodeState(saved)
      },
    },
  }
}

function isThrottled(name: string) {
  return name === 'LimitExceededException' || name === 'TooManyRequestsException'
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

// Pin each save and every page of one read to the original credentials.
// Amplify can otherwise fetch a replacement login while sending the request.
async function listenerCredentials(stillSignedIn?: (subject: string) => boolean) {
  const token = (await fetchAuthSession()).tokens?.accessToken
  const subject = token?.payload?.sub
  if (!token || !subject || (stillSignedIn && !stillSignedIn(subject))) throw new Error('Listening session ended')
  return { authToken: token.toString(), subject }
}

type BookRecord = Pick<Schema['BookState']['type'], 'bookId' | 'position' | 'finished' | 'changedAt'>

function toBookState({ bookId, position, finished, changedAt }: BookRecord): BookState {
  if (!bookId) throw new Error('Missing recording')
  return { bookId, position, finished, at: changedAt ? Date.parse(changedAt) : 0 }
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
    sourceRequestId: record.sourceRequestId ?? null,
    sequence: sequenceOf(record),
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
