import { randomUUID } from 'node:crypto'
import { abandoned } from '../data/subscribeDeadline'
import { subject } from '../data/identity'
import { write } from '../data/internal'
import { requestKey } from '../data/requestKey'
import { owned, rows } from '../data/tables'
import type { Schema } from '../data/resource'
import type { EpisodeRecord, FeedStore, PodcastRecord, SubscribeRequestRecord } from './feedStore'

export function amplifyFeedStore(listener: string, attempt?: string): FeedStore {
  const owner = subject(listener)
  const find = async (feedUrl: string) => {
    const [podcast] = await rows('Podcast', owner, { feedUrl })
    return podcast ? toPodcast(podcast) : null
  }
  async function remove(model: 'Episode' | 'Podcast' | 'EpisodeState', id: string) {
    try {
      await write(owner, 'delete', model, { id })
    } catch {
      if (await owned(model, owner, id)) throw new Error('Delete interrupted')
    }
  }

  return {
    findPodcastByFeedUrl: find,
    listPodcasts: async () => (await rows('Podcast', owner)).map(toPodcast),
    async getPodcast(id) {
      const data = await owned('Podcast', owner, id)
      return data && !('deleting' in data) ? toPodcast(data) : null
    },
    async createPodcast(podcast) {
      return toPodcast(await write(owner, 'create', 'Podcast', { ...podcast, id: randomUUID() }, attempt))
    },
    async updatePodcast(id, changes) {
      await write(owner, 'update', 'Podcast', { id, ...changes })
    },
    async getEpisode(id) {
      const data = await owned('Episode', owner, id)
      return data ? toEpisode(data) : null
    },
    async createEpisode(episode) {
      try {
        await write(owner, 'create', 'Episode', { ...episode, listing: owner })
      } catch {
        const existing = await owned('Episode', owner, episode.id)
        if (existing?.podcastId !== episode.podcastId) throw new Error('Episode unavailable')
      }
    },
    async updateEpisode(episode) {
      await write(owner, 'update', 'Episode', { ...episode, listing: owner })
    },
    async createSubscribeRequest(feedUrl) {
      const id = requestKey(owner, feedUrl)
      const previous = await owned('SubscribeRequest', owner, id)
      if (previous?.status === 'pending' && !abandoned(previous)) return toSubscribeRequest(previous)
      if (previous) {
        // A new INSERT, never a reset of the old status, starts each job.
        try {
          await write(owner, 'delete', 'SubscribeRequest', { id }, previous.attempt ?? undefined)
        } catch {
          const current = await owned('SubscribeRequest', owner, id)
          if (current?.attempt === previous.attempt) throw new Error('Subscribe unavailable')
          if (current) return toSubscribeRequest(current)
        }
      }
      const expiresAt = Math.floor(Date.now() / 1000) + 86400
      try {
        return toSubscribeRequest(await write(owner, 'create', 'SubscribeRequest', {
          id, attempt: randomUUID(), feedUrl, status: 'pending', expiresAt,
        }))
      } catch {
        const winner = await owned('SubscribeRequest', owner, id)
        if (!winner) throw new Error('Subscribe unavailable')
        return toSubscribeRequest(winner)
      }
    },
    async getSubscribeRequest(id) {
      const data = await owned('SubscribeRequest', owner, id)
      if (!data || data.attempt !== attempt || data.expiresAt <= Date.now() / 1000) return null
      return data.status === 'pending' && abandoned(data) ? null : toSubscribeRequest(data)
    },
    async settleSubscribeRequest(id, { status, podcastId }) {
      await write(owner, 'update', 'SubscribeRequest', { id, status, podcastId }, attempt)
    },
    async beginDelete(id) {
      if (!await owned('Podcast', owner, id)) return false
      await write(owner, 'update', 'Podcast', { id }, 'deleting')
      return true
    },
    deletePodcast: (id) => remove('Podcast', id),
    deleteEpisode: (id) => remove('Episode', id),
    deleteEpisodeState: (id) => remove('EpisodeState', id),
    listEpisodeIds: async (podcastId) => (await rows('Episode', owner, { podcastId })).map(row => row.id),
    listEpisodeStateIds: async (podcastId) => (await rows('EpisodeState', owner, { podcastId })).map(row => row.id),
  }
}

function toPodcast(podcast: Schema['Podcast']['type']): PodcastRecord {
  return {
    id: podcast.id,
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
    attempt: request.attempt ?? undefined,
    feedUrl: request.feedUrl,
    status: request.status,
    podcastId: request.podcastId ?? null,
  }
}

function toEpisode(episode: Schema['Episode']['type']): EpisodeRecord {
  return {
    id: episode.id,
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
