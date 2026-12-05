import { normaliseFeedUrl } from '../amplify/feeds/feedUrl'
import type { DataApi } from './services'

/** How many episodes' published chapters are remembered: those asked about last. */
export const PUBLISHED_CHAPTERS_REMEMBERED = 50

/** How many episodes' transcripts are remembered: those asked about last. A transcript can be large. */
export const TRANSCRIPTS_REMEMBERED = 3

/** How many podcast previews are remembered: those asked about last. */
export const PODCAST_PREVIEWS_REMEMBERED = 20

/**
 * The data API, remembering in memory what it fetches from files an episode's
 * feed points to and live podcast previews, for as long as it is used: one
 * signed-in session. Nothing is written to device storage, which holds the
 * library's local copy and the listening changes not yet synced.
 */
export function withSessionMemory(data: DataApi): DataApi {
  const preview = rememberLatest(
    PODCAST_PREVIEWS_REMEMBERED,
    (feedUrl) => data.previewPodcast(feedUrl),
    (result) => result.outcome === 'found',
  )
  return {
    ...data,
    getPublishedChapters: rememberLatest(PUBLISHED_CHAPTERS_REMEMBERED, (episodeId) => data.getPublishedChapters(episodeId)),
    getTranscript: rememberLatest(TRANSCRIPTS_REMEMBERED, (episodeId) => data.getTranscript(episodeId)),
    previewPodcast: (feedUrl) => preview(normaliseFeedUrl(feedUrl) ?? feedUrl),
  }
}

/**
 * `ask`, remembering its answers for the `limit` keys asked about last, the
 * least recently asked forgotten first. A failure (or an answer `keep` rejects)
 * isn't remembered and does not displace remembered answers, so asking again
 * tries again. Asking while an answer is on its way shares it.
 */
export function rememberLatest<T>(
  limit: number,
  ask: (key: string) => Promise<T>,
  keep: (answer: T) => boolean = () => true,
): (key: string) => Promise<T> {
  // In the order last asked about: a Map keeps the order keys were set in.
  const answers = new Map<string, Promise<T>>()
  const inFlight = new Map<string, Promise<T>>()
  return (key) => {
    const remembered = answers.get(key)
    if (remembered) {
      answers.delete(key)
      answers.set(key, remembered)
      return remembered
    }
    const pending = inFlight.get(key)
    if (pending) return pending
    const asked = ask(key)
    inFlight.set(key, asked)
    asked.then(
      (value) => {
        if (inFlight.get(key) === asked) inFlight.delete(key)
        if (!keep(value)) return
        answers.delete(key)
        answers.set(key, asked)
        if (answers.size > limit) answers.delete(answers.keys().next().value!)
      },
      () => {
        if (inFlight.get(key) === asked) inFlight.delete(key)
      },
    )
    return asked
  }
}
