import type { DataApi } from './services'

/** How many episodes' published chapters are remembered: those asked about last. */
export const PUBLISHED_CHAPTERS_REMEMBERED = 50

/** How many episodes' transcripts are remembered: those asked about last. A transcript can be large. */
export const TRANSCRIPTS_REMEMBERED = 3

/**
 * The data API, remembering in memory what it fetches from files an episode's
 * feed points to, for as long as it is used: one signed-in session. Nothing is
 * written to device storage, which holds the library's local copy and the
 * listening changes not yet synced.
 */
export function withSessionMemory(data: DataApi): DataApi {
  return {
    ...data,
    getPublishedChapters: rememberLatest(PUBLISHED_CHAPTERS_REMEMBERED, (episodeId) => data.getPublishedChapters(episodeId)),
    getTranscript: rememberLatest(TRANSCRIPTS_REMEMBERED, (episodeId) => data.getTranscript(episodeId)),
  }
}

/**
 * `ask`, remembering its answers for the `limit` keys asked about last, the
 * least recently asked forgotten first. A failure isn't remembered, so asking
 * again tries again. Asking while an answer is on its way shares it.
 */
export function rememberLatest<T>(limit: number, ask: (key: string) => Promise<T>): (key: string) => Promise<T> {
  // In the order last asked about: a Map keeps the order keys were set in.
  const answers = new Map<string, Promise<T>>()
  return (key) => {
    let answer = answers.get(key)
    if (answer) {
      answers.delete(key)
    } else {
      const asked = ask(key)
      asked.catch(() => {
        if (answers.get(key) === asked) answers.delete(key)
      })
      answer = asked
    }
    answers.set(key, answer)
    if (answers.size > limit) answers.delete(answers.keys().next().value!)
    return answer
  }
}
