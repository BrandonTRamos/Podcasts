import {
  isPreviewEpisode,
  type PlayableEpisode,
  type PreviewEpisode,
} from './services'

/** Metadata from the preview header carried alongside a preview episode. */
export interface PreviewEpisodeContext {
  podcastTitle: string
  artworkUrl: string | null
}

/** A preview episode with its podcast header metadata, held in memory for the current session. */
export interface PreviewEpisodeEntry extends PreviewEpisodeContext {
  episode: PreviewEpisode
}

/**
 * A reloaded page can rejoin native playback without the original feed data.
 * Only recover the public player fields. The preview stays in memory.
 */
export function previewFromPlayer(loaded: PlayableEpisode, previews: Map<string, PreviewEpisodeEntry>): PreviewEpisodeEntry {
  const { id, podcastId, title, durationSeconds, enclosureUrl, podcastTitle, artworkUrl } = loaded
  return previews.get(id) ?? {
    episode: { id, podcastId, guid: id, title, publishedAt: null, durationSeconds, enclosureUrl, showNotes: null },
    podcastTitle: podcastTitle ?? '',
    artworkUrl,
  }
}

/** Returns `loaded` only when it is a library episode whose state should be tracked and persisted. */
export function trackedEpisode(loaded: PlayableEpisode | null): PlayableEpisode | null {
  return loaded && !isPreviewEpisode(loaded) ? loaded : null
}
