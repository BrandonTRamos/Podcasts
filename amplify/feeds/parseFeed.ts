import { XMLParser } from 'fast-xml-parser'
import { normaliseFeedUrl } from './feedUrl'
import { isObject } from './isObject'

export interface ParsedPodcast {
  title: string
  author: string | null
  artworkUrl: string | null
  description: string | null
}

export interface ParsedEpisode {
  /** The item's GUID, or its enclosure URL when the feed gives none. */
  guid: string
  title: string
  publishedAt: string | null
  durationSeconds: number | null
  enclosureUrl: string
  enclosureType: string | null
  showNotes: string | null
  /**
   * The episode's chapters file (`podcast:chapters`), whatever type the tag
   * declares. A secret, like the feed's address: a private feed's can carry its token.
   */
  chaptersUrl: string | null
  /** The one transcript kept (see `transcriptOf`). A secret too. */
  transcriptUrl: string | null
  /** Always set when `transcriptUrl` is. */
  transcriptKind: TranscriptKind | null
}

/** The kinds of transcript file taken from a feed. */
export type TranscriptKind = 'json' | 'webvtt' | 'srt' | 'text'

export interface ParsedFeed {
  podcast: ParsedPodcast
  /** Whether the feed gave a non-empty `<title>` (false when `podcast.title` fell back to `'Untitled podcast'`). */
  titled: boolean
  /** In feed order. Items without audio are left out, as are repeats of a GUID. */
  episodes: ParsedEpisode[]
  /** Private publisher continuation. Never sent to clients. */
  nextPage?: string
}

/**
 * The version of what `parseFeed` takes from a feed. Raise it whenever that
 * changes: each podcast records the version that last read its feed in full,
 * and the refresher reads in full once more any podcast that is behind, so its
 * stored episodes gain what is now taken (see `refreshFeeds.ts`).
 *
 * 1: chapters and transcript addresses.
 * 2: podcast descriptions.
 */
export const FEED_READER_VERSION = 2

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => name === 'item',
})

/** RSS XML in, normalised podcast and episode records out. Null if the document is not an RSS feed. */
export function parseFeed(xml: string, archiveBase?: string): ParsedFeed | null {
  let document: unknown
  try {
    // The normal parser tolerates truncated XML. Never infer the end of an archive from it.
    document = parser.parse(xml, archiveBase !== undefined)
  } catch {
    return null
  }
  const channel = child(child(document, 'rss'), 'channel')
  if (!isObject(channel)) return null

  let nextPage: string | undefined
  if (archiveBase) {
    for (const link of [channel['atom:link'], channel.link].flat()) {
      if (attribute(link, 'rel') !== 'next') continue
      const href = attribute(link, 'href')
      if (!href || !URL.canParse(href, archiveBase)) return null
      const url = normaliseFeedUrl(new URL(href, archiveBase).href)
      if (!url || (nextPage && url !== nextPage)) return null
      nextPage = url
    }
  }
  const rawTitle = text(channel.title)
  return {
    podcast: {
      title: rawTitle ?? 'Untitled podcast',
      author: text(channel['itunes:author']) ?? text(channel.managingEditor),
      artworkUrl: attribute(channel['itunes:image'], 'href') ?? text(child(channel.image, 'url')),
      description: text(channel.description) ?? text(channel['itunes:summary']),
    },
    titled: rawTitle !== null,
    episodes: parseItems(channel.item),
    ...(nextPage && { nextPage }),
  }
}

function parseItems(items: unknown): ParsedEpisode[] {
  const seen = new Set<string>()
  const episodes: ParsedEpisode[] = []
  for (const item of Array.isArray(items) ? items : []) {
    if (!isObject(item)) continue
    const enclosureUrl = attribute(item.enclosure, 'url')
    if (!enclosureUrl) continue
    const guid = text(item.guid) ?? enclosureUrl
    if (seen.has(guid)) continue
    seen.add(guid)
    episodes.push({
      guid,
      title: text(item.title) ?? text(item['itunes:title']) ?? 'Untitled episode',
      publishedAt: parseDate(text(item.pubDate) ?? text(item['dc:date'])),
      durationSeconds: parseDuration(text(item['itunes:duration'])),
      enclosureUrl,
      enclosureType: attribute(item.enclosure, 'type'),
      showNotes: text(item['content:encoded']) ?? text(item.description) ?? text(item['itunes:summary']),
      chaptersUrl: address(attribute(item['podcast:chapters'], 'url')),
      ...transcriptOf(item['podcast:transcript']),
    })
  }
  return episodes
}

/**
 * RFC 822 dates as feeds actually write them. Tries the date as given, then
 * without the weekday (often wrong or misspelled), then without a time-zone
 * name JavaScript doesn't know (read as UTC). Null when nothing parses.
 */
export function parseDate(value: string | null): string | null {
  // V8's Date.parse turns almost any text into some date, so first insist on
  // the shape of an RFC 822 ("6 Nov 2026") or ISO 8601 ("2026-11-06") date.
  if (!value || !/\d{1,2}\s+[A-Za-z]{3,}\.?\s+\d{4}|^\d{4}-\d{2}-\d{2}/.test(value)) return null
  const direct = Date.parse(value)
  if (!Number.isNaN(direct)) return new Date(direct).toISOString()
  const withoutWeekday = value.replace(/^[A-Za-z]+\.?,?\s+(?=\d)/, '')
  if (withoutWeekday !== value) {
    const time = Date.parse(withoutWeekday)
    if (!Number.isNaN(time)) return new Date(time).toISOString()
  }
  const withoutZoneName = withoutWeekday.replace(/\s+[A-Za-z]{2,5}$/, ' +0000')
  if (withoutZoneName !== withoutWeekday) {
    const time = Date.parse(withoutZoneName)
    if (!Number.isNaN(time)) return new Date(time).toISOString()
  }
  return null
}

/** `itunes:duration` as seconds: `HH:MM:SS`, `MM:SS` or plain seconds. Null when missing or unreadable. */
export function parseDuration(value: string | null): number | null {
  if (!value || !/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(value)) return null
  const seconds = value.split(':').reduce((total, part) => total * 60 + Number(part), 0)
  return Math.round(seconds)
}

const KINDS_BY_TYPE = new Map<string, TranscriptKind>([
  ['application/json', 'json'],
  ['text/vtt', 'webvtt'],
  ['application/srt', 'srt'],
  ['application/x-subrip', 'srt'],
  ['text/plain', 'text'],
])

const KINDS_BY_ENDING = new Map<string, TranscriptKind>([
  ['.json', 'json'],
  ['.vtt', 'webvtt'],
  ['.srt', 'srt'],
  ['.txt', 'text'],
])

/**
 * A transcript's kind from its tag's type, ignoring case and parameters; or,
 * with no type or one not known, from its address's ending. Null when neither
 * tells, and for HTML, which is not taken.
 */
function transcriptKind(declared: string | null, url: string): TranscriptKind | null {
  const type = declared?.split(';')[0].trim().toLowerCase()
  if (type === 'text/html') return null
  const byType = type && KINDS_BY_TYPE.get(type)
  if (byType) return byType
  const ending = /\.[a-z]+$/.exec(new URL(url).pathname.toLowerCase())?.[0]
  return (ending && KINDS_BY_ENDING.get(ending)) || null
}

/** Best first: the kinds that carry times and speakers before those that don't. */
const PREFERENCE_RANK: Record<TranscriptKind, number> = { json: 0, webvtt: 1, srt: 2, text: 3 }
const NO_TRANSCRIPT: Pick<ParsedEpisode, 'transcriptUrl' | 'transcriptKind'> = { transcriptUrl: null, transcriptKind: null }

/**
 * The transcript kept of an item's `podcast:transcript` tags: the best kind by
 * `PREFERENCE_RANK`, whatever order the feed lists them in, and of two of one kind
 * the first. Language is ignored.
 */
function transcriptOf(tags: unknown): Pick<ParsedEpisode, 'transcriptUrl' | 'transcriptKind'> {
  if (tags == null) return NO_TRANSCRIPT
  let best: { transcriptUrl: string; transcriptKind: TranscriptKind } | null = null
  let bestRank = Infinity
  const list = Array.isArray(tags) ? tags : [tags]
  for (const tag of list) {
    const url = address(attribute(tag, 'url'))
    const kind = url && transcriptKind(attribute(tag, 'type'), url)
    if (!url || !kind) continue
    const rank = PREFERENCE_RANK[kind]
    if (rank < bestRank) {
      best = { transcriptUrl: url, transcriptKind: kind }
      bestRank = rank
      if (bestRank === 0) break
    }
  }
  return best ?? NO_TRANSCRIPT
}

/** An absolute http or https address, by the rule that feed addresses pass; null for anything else. */
function address(value: string | null): string | null {
  return value === null ? null : normaliseFeedUrl(value)
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value
}

function child(value: unknown, name: string): unknown {
  const node = first(value)
  return isObject(node) ? node[name] : undefined
}

/** An element's text content, trimmed; null when absent or empty. */
function text(value: unknown): string | null {
  const node = first(value)
  const raw = isObject(node) ? node['#text'] : node
  if (typeof raw !== 'string' && typeof raw !== 'number') return null
  const trimmed = String(raw).trim()
  return trimmed === '' ? null : trimmed
}

function attribute(value: unknown, name: string): string | null {
  return text(child(value, `@_${name}`))
}
