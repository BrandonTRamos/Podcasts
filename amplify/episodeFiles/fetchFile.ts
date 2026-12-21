import { isHttpUrl } from '../feeds/feedUrl'

export type FetchFileResult =
  | { ok: true; text: string }
  /**
   * `invalidUrl`: not an http or https address, so not fetched. `unavailable`:
   * unreachable, an error status, over the size limit, or over the time limit.
   */
  | { ok: false; reason: 'invalidUrl' | 'unavailable' }

/** The longest a file is given, from asking for it to its last byte. */
export const FETCH_FILE_TIMEOUT_MS = 10_000

/**
 * Fetches a file an episode's feed points to (its chapters or its transcript)
 * for the client, which can't fetch it itself, and reads it as UTF-8 text.
 * It makes the promises `fetchFeed` makes: only http and https addresses are
 * fetched, it never throws, and nothing it returns contains the address, so a
 * private feed's token can't reach a log or an answer. It adds limits, so one
 * publisher can't hang the caller or run up its bill: the whole fetch has 10
 * seconds, and the file at most `maxBytes`. A file whose stated length is
 * over that is refused unread, and one that runs past it is read no further.
 */
export async function fetchFile(url: string, { maxBytes, accept }: { maxBytes: number; accept: string }): Promise<FetchFileResult> {
  if (!isHttpUrl(url)) return { ok: false, reason: 'invalidUrl' }

  // A timer of our own rather than AbortSignal.timeout, so that tests can move the clock.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_FILE_TIMEOUT_MS)
  try {
    const response = await fetch(url, { headers: { Accept: accept }, signal: controller.signal })
    if (!response.ok || !response.body) return UNAVAILABLE
    const statedLength = Number(response.headers.get('Content-Length') ?? Number.NaN)
    if (statedLength > maxBytes) return UNAVAILABLE

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    let length = 0
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      length += read.value.byteLength
      if (length > maxBytes) return UNAVAILABLE
      text += decoder.decode(read.value, { stream: true })
    }
    text += decoder.decode()
    return { ok: true, text }
  } catch {
    return UNAVAILABLE
  } finally {
    clearTimeout(timer)
    // Stops a download left part way, by the size limit or an error status, and frees its connection.
    controller.abort()
  }
}

const UNAVAILABLE: FetchFileResult = { ok: false, reason: 'unavailable' }
