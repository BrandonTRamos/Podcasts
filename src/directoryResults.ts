import type { Schema } from '../amplify/data/resource'
import { previewEpisodeId, previewPodcastId, type PodcastPreviewResult, type PodcastSearch } from './services'

/** A search's or a chart's answer, as the client holds it. */
export function toPodcastSearch(data: Schema['SearchPodcastsResult']['type']): PodcastSearch {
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
export function toPodcastPreview(feedUrl: string, data: Schema['PreviewPodcastResult']['type']): PodcastPreviewResult {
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
