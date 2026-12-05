import {
  isPreviewEpisode,
  type Episode,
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
 * In-memory session store for preview episodes played or opened while signed in.
 * Never persisted to device storage: cleared automatically when the session ends.
 */
export interface PreviewSession {
  /** Remembers a preview episode and its show header so Now Playing can use its notes and artwork. */
  remember(episode: PreviewEpisode, context: PreviewEpisodeContext): void
  /** Converts a preview `Episode` into a `PlayableEpisode` using remembered show metadata when present. */
  toPlayable(episode: Episode): PlayableEpisode
  /** The in-memory show notes for a loaded preview episode, or undefined when the episode is from the library. */
  nowPlayingPreview(loaded: PlayableEpisode): { showNotes: string | null } | undefined
  /**
   * Resolves a loaded preview episode back to its remembered `PreviewEpisode` and header context,
   * falling back to the fields the player carries (for example after an iPhone page reload).
   */
  resolveFromPlayer(loaded: PlayableEpisode): PreviewEpisodeEntry
}

export function createPreviewSession(): PreviewSession {
  const entries = new Map<string, PreviewEpisodeEntry>()
  return {
    remember(episode, context) {
      entries.set(episode.id, { episode, ...context })
    },
    toPlayable(episode) {
      const entry = entries.get(episode.id)
      return {
        id: episode.id,
        podcastId: episode.podcastId,
        title: episode.title,
        enclosureUrl: episode.enclosureUrl,
        durationSeconds: episode.durationSeconds,
        podcastTitle: entry?.podcastTitle ?? null,
        artworkUrl: entry?.artworkUrl ?? null,
        preview: true,
      }
    },
    nowPlayingPreview(loaded) {
      if (!isPreviewEpisode(loaded)) return undefined
      return { showNotes: entries.get(loaded.id)?.episode.showNotes ?? null }
    },
    resolveFromPlayer(loaded) {
      const entry = entries.get(loaded.id)
      if (entry) return entry
      return {
        episode: {
          id: loaded.id,
          podcastId: loaded.podcastId,
          guid: loaded.id,
          title: loaded.title,
          publishedAt: null,
          durationSeconds: loaded.durationSeconds,
          enclosureUrl: loaded.enclosureUrl,
          showNotes: null,
        },
        podcastTitle: loaded.podcastTitle ?? '',
        artworkUrl: loaded.artworkUrl,
      }
    },
  }
}

/**
 * Replaces ephemeral preview screen and now-playing state before persisting the
 * view while the app is hidden, so preview episodes and show notes are never
 * written to device storage.
 */
export function sanitiseViewForStorage<
  S extends { name: string; from?: { name: string }; preview?: unknown },
  V extends { screen: S; nowPlayingOpen: boolean },
>(current: V, loaded: PlayableEpisode | null, fallbackScreen: S): V {
  const { screen } = current
  const onPreview =
    screen.name === 'preview' ||
    (screen.name === 'episode' && (screen.from?.name === 'preview' || screen.preview !== undefined))
  const previewLoaded = loaded !== null && isPreviewEpisode(loaded)
  if (!onPreview && !previewLoaded) return current
  return {
    ...current,
    ...(onPreview ? { screen: fallbackScreen } : {}),
    ...(previewLoaded ? { nowPlayingOpen: false } : {}),
  }
}

/** Returns `loaded` only when it is a library episode whose state should be tracked and persisted. */
export function trackedEpisode(loaded: PlayableEpisode | null): PlayableEpisode | null {
  return loaded && !isPreviewEpisode(loaded) ? loaded : null
}
