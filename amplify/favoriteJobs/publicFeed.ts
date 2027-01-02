import { createHash } from 'node:crypto'
import { named } from '../feeds/refreshed.js'

export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const privateMarker = /(?<![a-z])(?:private|premium|members?|paid|patreon|subscribers?|supporters?|ad[-_ ]?free|token|auth|exclusive)(?![a-z])/i
// A title can discuss a secret. Keep the standalone marker for subscription
// checks and URLs, and reject explicit secret editions on public feeds too.
const secretMarker = /(?<![a-z])secret(?![a-z])/i
const secretEdition = /(?<![a-z])secret[\s_-]+(?:feed|edition|rss|link|access)(?![a-z])/i
const credential = /(?:key|signature|credential|password|policy|auth|token|session|secret)/i

function publicAddress(raw: string, enclosure: boolean) {
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash
      || !/^[a-z0-9.-]+$/i.test(url.hostname) || (!enclosure && url.search)) return false
    if (enclosure && [...url.searchParams.keys()].some(key => credential.test(key))) return false
    let value = raw
    for (let i = 0; i < 3; i++) {
      if (privateMarker.test(value) || secretMarker.test(value)) return false
      if (!value.includes('%')) return true
      value = decodeURIComponent(value)
    }
    return false
  } catch { return false }
}

export function safeEnclosure(raw: string, title = '') {
  return !privateMarker.test(title) && !secretEdition.test(title) && publicAddress(raw, true)
}

// Keep the title-only directory query in sync with oneEpisode/public_feed.py.
// No subscription address, identifier, enclosure or free-form search term ever leaves here.
export async function publicFeed({ title, feedUrl }: { title: string, feedUrl: string }) {
  if (!publicAddress(feedUrl, false) || privateMarker.test(title) || secretMarker.test(title)
    || !/^[\p{L}\p{N}_ ’'&.,:!?()–—-]{1,120}$/u.test(title)
    || /[\p{L}\p{N}_]{25,}|\d{6,}|[\p{L}\p{N}_]\.[\p{L}\p{N}_]{2,}/u.test(title)) return null
  const words = title.match(/(?<![\p{L}\p{N}_])\p{L}{1,24}(?![\p{L}\p{N}_])/gu)?.slice(0, 8)
  if (!words?.length) return null
  const search = new URL('https://itunes.apple.com/search?media=podcast&entity=podcast&limit=25')
  search.searchParams.set('term', words.join(' '))
  const result = await fetch(search.href, { signal: AbortSignal.timeout(10_000), redirect: 'error' })
  if (!result.ok) throw named('DirectoryUnavailable', 'Directory unavailable')
  const data: unknown = await result.json()
  if (!data || typeof data !== 'object' || !('results' in data) || !Array.isArray(data.results)) {
    throw named('DirectoryUnavailable', 'Directory unavailable')
  }
  return data.results.some(item => item?.feedUrl === feedUrl) ? digest(feedUrl) : null
}
