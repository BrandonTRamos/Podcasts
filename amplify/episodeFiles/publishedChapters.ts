import type { FeedStore } from '../feeds/feedStore'
import { withUrlsRedactedFromErrors } from '../feeds/feedUrl'
import { fetchFile } from './fetchFile'
import { type PublishedChapter, readPublishedChapters } from './readPublishedChapters'

export interface PublishedChaptersEvent {
  arguments: { episodeId: string }
}

export interface PublishedChaptersResult {
  /**
   * `none`: the episode has no chapters file, no longer exists, or its file
   * holds fewer than two usable chapters. `unavailable`: the file couldn't be
   * fetched, was too large, or took too long; asking again may find it.
   */
  outcome: 'found' | 'none' | 'unavailable'
  /** In order of start; empty unless found. */
  chapters: PublishedChapter[]
}

/** The largest chapters file read. */
export const CHAPTERS_FILE_LIMIT_BYTES = 1024 * 1024

const CHAPTERS_ACCEPT = 'application/json+chapters, application/json;q=0.9, */*;q=0.8'

const none = (): PublishedChaptersResult => ({ outcome: 'none', chapters: [] })

/**
 * The `publishedChapters` query: the chapters in the file an episode's feed
 * points to (see `readPublishedChapters.ts`). The browser can't fetch the file
 * itself, as most hosts don't allow it, so this does, each time it is asked:
 * nothing is kept. The file's address is a secret, as the feed's is, and is
 * never logged or answered with.
 */
export function createPublishedChaptersHandler({ store }: { store: FeedStore }) {
  return withUrlsRedactedFromErrors(
    'publishedChapters',
    async ({ arguments: { episodeId } }: PublishedChaptersEvent): Promise<PublishedChaptersResult> => {
      const episode = await store.getEpisode(episodeId)
      if (!episode?.chaptersUrl) return none()
      const fetched = await fetchFile(episode.chaptersUrl, { maxBytes: CHAPTERS_FILE_LIMIT_BYTES, accept: CHAPTERS_ACCEPT })
      if (!fetched.ok) return fetched.reason === 'invalidUrl' ? none() : { outcome: 'unavailable', chapters: [] }
      const chapters = readPublishedChapters(fetched.text)
      return chapters.length > 0 ? { outcome: 'found', chapters } : none()
    },
  )
}
