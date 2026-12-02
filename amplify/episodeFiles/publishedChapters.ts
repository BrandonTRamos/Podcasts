import type { FeedStore } from '../feeds/feedStore'
import { createEpisodeFileHandler, type EpisodeFileOutcome } from './episodeFile'
import { type PublishedChapter, readPublishedChapters } from './readPublishedChapters'

export interface PublishedChaptersResult {
  /** `none` also when its file holds fewer than two usable chapters. */
  outcome: EpisodeFileOutcome
  /** In order of start; empty unless found. */
  chapters: PublishedChapter[]
}

/** The largest chapters file read. */
export const CHAPTERS_FILE_LIMIT_BYTES = 1024 * 1024

const CHAPTERS_ACCEPT = 'application/json+chapters, application/json;q=0.9, */*;q=0.8'

/** The `publishedChapters` query: the chapters in the file an episode's feed points to (see `readPublishedChapters.ts`). */
export function createPublishedChaptersHandler({ store }: { store: FeedStore }) {
  return createEpisodeFileHandler({
    query: 'publishedChapters',
    store,
    addressOf: (episode) => episode.chaptersUrl,
    maxBytes: CHAPTERS_FILE_LIMIT_BYTES,
    accept: CHAPTERS_ACCEPT,
    read: readPublishedChapters,
    answer: (outcome, chapters): PublishedChaptersResult => ({ outcome, chapters }),
  })
}
