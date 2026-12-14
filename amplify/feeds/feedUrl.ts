/**
 * Parses a feed URL as typed or pasted. Returns its normalised form (so the same
 * feed written two ways is recognised as one), or null unless it is http or https.
 */
export function normaliseFeedUrl(input: string): string | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  url.hash = ''
  return url.href
}

/** Whether the text is an http or https URL: the only kind fetched server-side. */
export function isHttpUrl(input: string): boolean {
  return normaliseFeedUrl(input) !== null
}

// Lambda records uncaught errors. Even a URL with its scheme stripped, a feed
// title or an upstream response body can contain private data.
export function withUrlsRedactedFromErrors<Event, Result>(
  name: string,
  handler: (event: Event) => Promise<Result>,
): (event: Event) => Promise<Result> {
  return async (event) => {
    try {
      return await handler(event)
    } catch {
      throw new Error(`${name} failed`)
    }
  }
}
