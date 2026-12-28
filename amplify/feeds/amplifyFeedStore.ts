import { isObject } from './isObject'
import { sequenceOf } from './sequence'
import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime'
import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/data'
import { episodeBatch, episodesInOrder } from '../data/episodeBatch'
import { conditionFailed } from '../data/conditions'
import { hasListener } from '../data/listener'
import { type GraphQLErrors, listAll } from '../data/pages'
import type { Schema } from '../data/resource'
import type {
  CategoryStore, EpisodeRecord, EpisodeStateRecord, EpisodeStateStore, FeedStore, PodcastRecord, SubscribeRequestRecord,
} from './feedStore'

/**
 * Production `FeedStore`: the AppSync data API, reached with the function's IAM
 * role. Writing through the API (not straight to DynamoDB) is what lets the
 * client's data subscriptions see new podcasts and episodes as they land.
 */
export async function amplifyFeedStore(): Promise<FeedStore> {
  const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(
    process.env as Parameters<typeof getAmplifyDataClientConfig>[0],
  )
  Amplify.configure(resourceConfig, libraryOptions)
  const client = generateClient<Schema>()
  const { Podcast, Category, Episode, SubscribeRequest } = client.models

  return {
    ...categoryStore(Category),
    ...episodeStateStore(client),

    async findPodcastByFeedUrl(feedUrl, listenerId) {
      let nextToken: string | null = null
      do {
        const page: { data: Schema['Podcast']['type'][]; nextToken?: string | null; errors?: GraphQLErrors } =
          await Podcast.listPodcastByFeedUrl(
            { feedUrl },
            { filter: { listenerId: { eq: listenerId } }, limit: 1000, nextToken },
          )
        throwIfErrors(page.errors)
        if (page.data.length > 0) return toPodcast(page.data[0])
        nextToken = page.nextToken ?? null
      } while (nextToken)
      return null
    },

    async listPodcasts(listenerId) {
      const filter = listenerId === undefined ? undefined : { listenerId: { eq: listenerId } }
      const podcasts = await listAll((nextToken) => Podcast.list({ filter, limit: 1000, nextToken }), toPodcast, throwIfErrors)
      return podcasts.filter(hasListener)
    },

    async getPodcast(id) {
      const data = checked(await Podcast.get({ id }))
      return hasListener(data) ? toPodcast(data) : null
    },

    async createPodcast(podcast) {
      const result = await Podcast.create(podcast)
      if (result.errors?.some(conditionFailed)) return null
      const data = checked(result)
      if (!data) throw new Error('Creating the podcast returned no record')
      return toPodcast(data)
    },

    async saveSequence(listenerId, change, sourceRequestId) {
      const { podcastId: id, episodeId, position, state, changedAt } = change
      // First writer wins ties. A replay reads the winner without emitting another update.
      try {
        const result = await client.graphql({
          query: UPDATE_SEQUENCE,
          variables: {
            input: { id, sequenceEpisodeId: episodeId, sequencePosition: position, sequenceState: state, sequenceChangedAt: changedAt },
            condition: {
              listenerId: { eq: listenerId },
              sourceRequestId: sourceRequestId == null ? { attributeExists: false } : { eq: sourceRequestId },
              or: [{ sequenceChangedAt: { attributeExists: false } }, { sequenceChangedAt: { lt: changedAt } }],
            },
          },
        }) as { data: { updatePodcast: Schema['Podcast']['type'] } }
        return toPodcast(result.data.updatePodcast).sequence ?? null
      } catch (error) {
        const errors = (error as { errors?: GraphQLErrors } | null)?.errors
        if (errors?.some(conditionFailed)) return null
        throw error
      }
    },

    async updatePodcast(id, changes) {
      // A null removes the field.
      checked(await Podcast.update({ id, ...changes }))
    },

    async getEpisode(id) {
      const data = checked(await Episode.get({ id }))
      return hasListener(data) ? toEpisode(data) : null
    },

    async getEpisodes(ids) {
      // Keep getEpisode's exact lookup and authorization. Alias a small group
      // in one request rather than scanning the shared table with a filter.
      const lookup = episodeBatch(ids, [
        'id', 'listenerId', 'podcastId', 'guid', 'title', 'publishedAt', 'durationSeconds', 'enclosureUrl',
        'enclosureType', 'showNotes', 'chaptersUrl', 'transcriptUrl', 'transcriptKind',
      ])
      type Response = { data: Record<string, Schema['Episode']['type'] | null>; errors?: GraphQLErrors }
      let response: Response
      try {
        response = await client.graphql(lookup) as Response
      } catch (error) {
        throw episodeLookupError(error)
      }
      return episodesInOrder(ids, checked(response)).map(row => hasListener(row) ? toEpisode(row) : null)
    },

    async createEpisode({ publishedAt, ...episode }) {
      // Left out rather than null when undated: a null can't be stored in the index's sort key.
      const { errors } = await Episode.create({
        ...episode,
        ...(publishedAt !== null && { publishedAt }),
        listing: episode.listenerId,
      })
      throwIfErrors(errors)
    },

    async updateEpisode(episode) {
      // An update removes a field set to null, so an episode that loses its date leaves the index.
      checked(await Episode.update({ ...episode, listing: episode.listenerId }))
    },

    async createSubscribeRequest(feedUrl, listenerId) {
      const expiresAt = Math.floor(Date.now() / 1000) + REQUEST_LIFETIME_SECONDS
      const data = checked(await SubscribeRequest.create({ feedUrl, listenerId, status: 'pending', expiresAt }))
      if (!data) throw new Error('Creating the subscribe request returned no record')
      return toSubscribeRequest(data)
    },

    async getSubscribeRequest(id) {
      const data = checked(await SubscribeRequest.get({ id }))
      return data ? toSubscribeRequest(data) : null
    },

    async settleSubscribeRequest(id, { status, podcastId }) {
      checked(await SubscribeRequest.update({ id, status, podcastId }))
    },

    deletePodcast: (id) => remove(Podcast.delete({ id })),
    deleteEpisode: (id) => remove(Episode.delete({ id })),
    listEpisodeIds: (id, listenerId) => listAll((token) => Episode.list(idQuery(id, listenerId, token)), idOf, throwIfErrors),
  }
}

type Client = ReturnType<typeof generateClient<Schema>>

function categoryStore(Category: Client['models']['Category']): CategoryStore {
  return {
    async createCategory(name, listenerId) {
      const category = checked(await Category.create({ name, listenerId }))
      if (!category) throw new Error('Creating the category returned no record')
      return { id: category.id, name, listenerId }
    },
    async getCategory(id) {
      const category = checked(await Category.get({ id }))
      return hasListener(category) ? { id, name: category.name, listenerId: category.listenerId } : null
    },
    async renameCategory(id, name) {
      checked(await Category.update({ id, name }))
    },
    deleteCategory: (id) => remove(Category.delete({ id })),
  }
}

function episodeStateStore(client: Client): EpisodeStateStore {
  const { Episode, EpisodeState } = client.models
  return {
    async getEpisodeParent(id) {
      return checked(await Episode.get({ id }, { selectionSet: ['podcastId', 'listenerId'] }))
    },
    async getEpisodeState(id) {
      return checked(await EpisodeState.get({ id }))
    },
    async updateEpisodeState(listenerId, podcastId, input) {
      // The generated model client cannot send conditions. Select the full
      // result, including listenerId for AppSync's subscription filters.
      try {
        const result = await client.graphql({
          query: UPDATE_EPISODE_STATE,
          variables: {
            input,
            condition: {
              listenerId: { eq: listenerId },
              podcastId: { eq: podcastId },
              or: [{ changedAt: { attributeExists: false } }, { changedAt: { le: input.changedAt } }],
            },
          },
        }) as { data: { updateEpisodeState: EpisodeStateRecord } }
        return result.data.updateEpisodeState
      } catch (error) {
        const errors = (error as { errors?: GraphQLErrors } | null)?.errors
        if (errors?.some(conditionFailed)) return null
        throw error
      }
    },
    async createEpisodeState(state) {
      const result = await EpisodeState.create(state)
      if (result.errors?.some(conditionFailed)) return null
      return checked(result)
    },
    async deleteEpisodeState(id, listenerId, podcastId, updatedAt) {
      try {
        await client.graphql({
          query: DELETE_EPISODE_STATE,
          variables: {
            input: { id },
            condition: {
              listenerId: { eq: listenerId },
              podcastId: { eq: podcastId },
              ...(updatedAt !== undefined && { updatedAt: { eq: updatedAt } }),
            },
          },
        })
      } catch (error) {
        // Already gone or no longer the state this operation may remove.
        const errors = (error as { errors?: GraphQLErrors } | null)?.errors
        if (!errors?.some(conditionFailed)) throw error
      }
    },
    listEpisodeStateIds: (id, listenerId) => listAll((token) => EpisodeState.list(idQuery(id, listenerId, token)), idOf, throwIfErrors),
  }
}

const idQuery = (podcastId: string, listenerId: string, nextToken: string | null) => ({
  filter: { podcastId: { eq: podcastId }, listenerId: { eq: listenerId } },
  selectionSet: ['id'] as ['id'],
  limit: 1000,
  nextToken,
})
const idOf = ({ id }: { id: string }) => id

/** Deleting a record that is already gone fails its condition. That counts as done. */
async function remove(operation: Promise<{ errors?: GraphQLErrors }>) {
  const { errors } = await operation
  throwIfErrors(errors?.filter((error) => !conditionFailed(error)))
}

/** A GraphQL rejection can contain partial rows with private URLs. Pass only
 * the messages through to the feed handler's URL redaction. */
function episodeLookupError(error: unknown) {
  if (isObject(error) && Array.isArray(error.errors)) {
    const messages = error.errors.flatMap(e => isObject(e) && typeof e.message === 'string' ? [e.message] : [])
    if (messages.length) return new Error(messages.join('; '))
  }
  return error instanceof Error ? error : new Error('Episode lookup failed')
}

function checked<T>({ data, errors }: { data: T; errors?: GraphQLErrors }): T {
  throwIfErrors(errors)
  return data
}

/** Requests only matter while the client waits for the outcome; DynamoDB removes them after this. */
const REQUEST_LIFETIME_SECONDS = 24 * 60 * 60

function throwIfErrors(errors: GraphQLErrors | undefined) {
  if (errors?.length) {
    throw new Error(errors.map((error) => `${error.errorType ?? 'Error'}: ${error.message}`).join('; '))
  }
}

function toPodcast(podcast: Schema['Podcast']['type']): PodcastRecord {
  return {
    id: podcast.id,
    sequence: sequenceOf(podcast),
    listenerId: podcast.listenerId ?? '',
    sourceRequestId: podcast.sourceRequestId,
    categoryId: podcast.categoryId,
    favoriteOrder: podcast.favoriteOrder,
    libraryOrder: podcast.libraryOrder,
    feedUrl: podcast.feedUrl,
    title: podcast.title,
    author: podcast.author ?? null,
    artworkUrl: podcast.artworkUrl ?? null,
    description: podcast.description ?? null,
    etag: podcast.etag ?? null,
    lastModified: podcast.lastModified ?? null,
    lastFetchedAt: podcast.lastFetchedAt ?? null,
    lastFetchError: podcast.lastFetchError ?? null,
    feedReaderVersion: podcast.feedReaderVersion ?? null,
  }
}

function toSubscribeRequest(request: Schema['SubscribeRequest']['type']): SubscribeRequestRecord {
  return {
    id: request.id,
    listenerId: request.listenerId ?? '',
    feedUrl: request.feedUrl,
    status: request.status,
    podcastId: request.podcastId ?? null,
  }
}

function toEpisode(episode: Schema['Episode']['type']): EpisodeRecord {
  return {
    id: episode.id,
    listenerId: episode.listenerId ?? '',
    podcastId: episode.podcastId,
    guid: episode.guid,
    title: episode.title,
    publishedAt: episode.publishedAt ?? null,
    durationSeconds: episode.durationSeconds ?? null,
    enclosureUrl: episode.enclosureUrl,
    enclosureType: episode.enclosureType ?? null,
    showNotes: episode.showNotes ?? null,
    // Absent on episodes stored before feeds' chapters and transcripts were taken.
    chaptersUrl: episode.chaptersUrl ?? null,
    transcriptUrl: episode.transcriptUrl ?? null,
    transcriptKind: episode.transcriptKind ?? null,
  }
}

const UPDATE_EPISODE_STATE = /* GraphQL */ `
  mutation UpdateEpisodeState($input: UpdateEpisodeStateInput!, $condition: ModelEpisodeStateConditionInput) {
    updateEpisodeState(input: $input, condition: $condition) {
      id listenerId podcastId positionSeconds played queueOrder addedAt changedAt createdAt updatedAt
    }
  }
`

const DELETE_EPISODE_STATE = /* GraphQL */ `
  mutation DeleteEpisodeState($input: DeleteEpisodeStateInput!, $condition: ModelEpisodeStateConditionInput) {
    deleteEpisodeState(input: $input, condition: $condition) {
      id listenerId podcastId positionSeconds played queueOrder addedAt changedAt createdAt updatedAt
    }
  }
`

// Include the owner and complete scalar selection for existing Podcast subscribers.
const UPDATE_SEQUENCE = /* GraphQL */ `
  mutation UpdateSequence($input: UpdatePodcastInput!, $condition: ModelPodcastConditionInput!) {
    updatePodcast(input: $input, condition: $condition) {
      id listenerId sourceRequestId feedUrl title author artworkUrl description etag lastModified lastFetchedAt
      lastFetchError feedReaderVersion categoryId libraryOrder favoriteOrder createdAt updatedAt
      sequenceEpisodeId sequencePosition sequenceState sequenceChangedAt
    }
  }
`
