import { describe, expect, it } from 'vitest'
import { fakeHttp, feedWithEpisodes } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'

const feedUrl = 'https://feeds.example.com/show.xml'

/** A feed with one episode, whose item carries the given tags. */
const feedWithItem = (tags: string) => `<?xml version="1.0"?>
<rss version="2.0" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>The Tagged Show</title>
    <item>
      <title>Tagged</title>
      <guid>tagged-1</guid>
      <enclosure url="https://cdn.example.com/tagged/1.mp3" type="audio/mpeg"/>
      ${tags}
    </item>
  </channel>
</rss>`

/** Subscribes to a feed whose one item has the tags, and returns what is stored of its addresses. */
async function storedFrom(tags: string) {
  fakeHttp({ [feedUrl]: feedWithItem(tags) })
  const { data, subscribeAndIngest } = feedHandlers()
  const { podcastId } = await subscribeAndIngest(feedUrl)
  const [{ chaptersUrl, transcriptUrl, transcriptKind }] = data.episodesOf(podcastId!)
  return { chaptersUrl, transcriptUrl, transcriptKind }
}

describe('an item’s chapters tag', () => {
  it.each([
    ['the chapters format', 'application/json+chapters'],
    ['JSON', 'application/json'],
    ['a type it does not know', 'application/x-something'],
  ])('gives the episode its chapters address, whatever type it declares: %s', async (_case, type) => {
    const stored = await storedFrom(`<podcast:chapters url="https://cdn.example.com/tagged/1-chapters.json" type="${type}"/>`)

    expect(stored).toEqual({
      chaptersUrl: 'https://cdn.example.com/tagged/1-chapters.json',
      transcriptUrl: null,
      transcriptKind: null,
    })
  })
})

const transcript = (url: string, type?: string) =>
  `<podcast:transcript url="${url}"${type === undefined ? '' : ` type="${type}"`} language="en"/>`

describe('an item’s transcript tag', () => {
  it.each([
    ['application/json', 'json'],
    ['text/vtt', 'webvtt'],
    ['application/srt', 'srt'],
    ['application/x-subrip', 'srt'],
    ['text/plain', 'text'],
    ['TEXT/VTT', 'webvtt'],
    ['text/plain; charset=utf-8', 'text'],
    [' Application/JSON ;charset=UTF-8', 'json'],
  ])('of type %s gives the episode its transcript address and the kind %s', async (type, kind) => {
    const stored = await storedFrom(transcript('https://cdn.example.com/tagged/1-transcript', type))

    expect(stored).toEqual({
      chaptersUrl: null,
      transcriptUrl: 'https://cdn.example.com/tagged/1-transcript',
      transcriptKind: kind,
    })
  })
})

describe('an item with several transcripts', () => {
  const json = transcript('https://cdn.example.com/t/1.json', 'application/json')
  const vtt = transcript('https://cdn.example.com/t/1.vtt', 'text/vtt')
  const srt = transcript('https://cdn.example.com/t/1.srt', 'application/x-subrip')
  const text = transcript('https://cdn.example.com/t/1.txt', 'text/plain')
  const html = transcript('https://cdn.example.com/t/1.html', 'text/html')

  it.each([
    ['JSON listed last', [text, srt, vtt, json], 'https://cdn.example.com/t/1.json'],
    ['JSON listed in the middle', [vtt, json, text], 'https://cdn.example.com/t/1.json'],
    ['WebVTT before SRT and plain text', [text, srt, vtt], 'https://cdn.example.com/t/1.vtt'],
    ['SRT before plain text', [text, srt], 'https://cdn.example.com/t/1.srt'],
    ['plain text over HTML', [html, text], 'https://cdn.example.com/t/1.txt'],
  ])('keeps the best kind: %s', async (_case, tags, kept) => {
    expect((await storedFrom(tags.join('\n'))).transcriptUrl).toBe(kept)
  })

  it('keeps the first of two of the same kind', async () => {
    const stored = await storedFrom(
      [transcript('https://cdn.example.com/t/en.vtt', 'text/vtt'), transcript('https://cdn.example.com/t/es.vtt', 'text/vtt')].join(''),
    )

    expect(stored).toMatchObject({ transcriptUrl: 'https://cdn.example.com/t/en.vtt', transcriptKind: 'webvtt' })
  })
})

describe('a transcript’s kind, when its type doesn’t say', () => {
  it.each([
    ['no type', 'https://cdn.example.com/t/1.json', undefined, 'json'],
    ['no type', 'https://cdn.example.com/t/1.vtt', undefined, 'webvtt'],
    ['no type', 'https://cdn.example.com/t/1.srt', undefined, 'srt'],
    ['no type', 'https://cdn.example.com/t/1.txt', undefined, 'text'],
    ['no type, a capitalised ending and a query', 'https://cdn.example.com/t/1.VTT?token=abc', undefined, 'webvtt'],
    ['an empty type', 'https://cdn.example.com/t/1.srt', '', 'srt'],
    ['an unknown type', 'https://cdn.example.com/t/1.vtt', 'application/octet-stream', 'webvtt'],
  ])('is read from the address’s ending, with %s: %s', async (_case, url, type, kind) => {
    expect(await storedFrom(transcript(url, type))).toMatchObject({ transcriptUrl: url, transcriptKind: kind })
  })

  it.each([
    ['no type and no known ending', 'https://cdn.example.com/t/1', undefined],
    ['an unknown type and no known ending', 'https://cdn.example.com/t/1.pdf', 'application/pdf'],
    ['an ending only in the query', 'https://cdn.example.com/t/1?format=.vtt', undefined],
    ['HTML', 'https://cdn.example.com/t/1.html', 'text/html'],
    ['HTML, whatever its ending', 'https://cdn.example.com/t/1.vtt', 'text/html; charset=utf-8'],
  ])('leaves the transcript out when it can’t be told, or is HTML: %s', async (_case, url, type) => {
    expect(await storedFrom(transcript(url, type))).toEqual({ chaptersUrl: null, transcriptUrl: null, transcriptKind: null })
  })
})

describe('an address that feeds’ addresses wouldn’t pass', () => {
  it.each([
    ['relative', '/tagged/1.json'],
    ['relative to the folder', '1.json'],
    ['not http or https', 'ftp://cdn.example.com/tagged/1.json'],
    ['a script', 'javascript:alert(1)//.json'],
    ['a data address', 'data:application/json,[]'],
    ['not an address', 'not an address.json'],
  ])('is left out, and the episode stored without it: %s', async (_case, url) => {
    const stored = await storedFrom(
      `<podcast:chapters url="${url}" type="application/json+chapters"/>${transcript(url, 'application/json')}`,
    )

    expect(stored).toEqual({ chaptersUrl: null, transcriptUrl: null, transcriptKind: null })
  })

  it('doesn’t stop a good transcript of a worse kind being kept', async () => {
    const stored = await storedFrom(
      transcript('/tagged/1.json', 'application/json') + transcript('https://cdn.example.com/t/1.vtt', 'text/vtt'),
    )

    expect(stored).toMatchObject({ transcriptUrl: 'https://cdn.example.com/t/1.vtt', transcriptKind: 'webvtt' })
  })
})

describe('an item with neither tag', () => {
  it('is stored with neither address', async () => {
    expect(await storedFrom('')).toEqual({ chaptersUrl: null, transcriptUrl: null, transcriptKind: null })
  })
})

describe('reading a feed again', () => {
  const chapters = '<podcast:chapters url="https://cdn.example.com/tagged/1-chapters.json" type="application/json+chapters"/>'
  const vtt = transcript('https://cdn.example.com/tagged/1.vtt', 'text/vtt')

  /** Subscribed to the feed with the item's tags first, then refreshed with them second. */
  async function refreshedFrom(first: string, second: string) {
    fakeHttp({ [feedUrl]: feedWithItem(first) })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)
    flow.data.takeWrites()
    fakeHttp({ [feedUrl]: feedWithItem(second) })
    await flow.refreshAll()
    const [{ id, chaptersUrl, transcriptUrl, transcriptKind }] = flow.data.episodesOf(podcastId!)
    return { stored: { chaptersUrl, transcriptUrl, transcriptKind }, episodeWrites: flow.data.takeWrites().filter((write) => write.includes(id)) }
  }

  it('gives an episode stored without them its addresses', async () => {
    const { stored, episodeWrites } = await refreshedFrom('', chapters + vtt)

    expect(stored).toEqual({
      chaptersUrl: 'https://cdn.example.com/tagged/1-chapters.json',
      transcriptUrl: 'https://cdn.example.com/tagged/1.vtt',
      transcriptKind: 'webvtt',
    })
    expect(episodeWrites).toHaveLength(1)
  })

  it.each([
    ['the chapters tag', vtt, { chaptersUrl: null, transcriptUrl: 'https://cdn.example.com/tagged/1.vtt', transcriptKind: 'webvtt' }],
    [
      'the transcript tag',
      chapters,
      { chaptersUrl: 'https://cdn.example.com/tagged/1-chapters.json', transcriptUrl: null, transcriptKind: null },
    ],
  ])('takes away the field when %s has gone', async (_case, second, expected) => {
    expect((await refreshedFrom(chapters + vtt, second)).stored).toEqual(expected)
  })

  it('stores a change of transcript kind alone', async () => {
    const { stored, episodeWrites } = await refreshedFrom(vtt, transcript('https://cdn.example.com/tagged/1.vtt', 'text/plain'))

    expect(stored).toMatchObject({ transcriptKind: 'text' })
    expect(episodeWrites).toHaveLength(1)
  })

  it('writes nothing for an episode whose addresses are unchanged', async () => {
    expect((await refreshedFrom(chapters + vtt, chapters + vtt)).episodeWrites).toEqual([])
  })
})

describe('a podcast last read in full by an older feed reader', () => {
  const tags = `<podcast:chapters url="https://cdn.example.com/tagged/1-chapters.json"/>${transcript('https://cdn.example.com/tagged/1.json')}`

  /**
   * Subscribed to while its item had no tags, then marked as read by a reader
   * before this one, as every podcast stored before the reader took the tags
   * is. The feed then gains the tags, but its server, asked, still says it is unchanged.
   */
  async function behindOnAnUnchangedFeed() {
    fakeHttp({ [feedUrl]: { body: feedWithItem(''), headers: { ETag: '"v1"' } } })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)
    await flow.data.store.updatePodcast(podcastId!, { feedReaderVersion: null })
    flow.data.takeWrites()
    const http = fakeHttp({ [feedUrl]: { body: feedWithItem(tags), headers: { ETag: '"v1"' } } })
    return { flow, http, podcastId: podcastId! }
  }

  it('is fetched in full though its server would say it is unchanged, and its episodes gain their addresses', async () => {
    const { flow, http, podcastId } = await behindOnAnUnchangedFeed()

    await flow.refreshAll()

    expect(http.requests.map((request) => request.headers.get('If-None-Match'))).toEqual([null])
    expect(flow.data.episodesOf(podcastId)[0]).toMatchObject({
      chaptersUrl: 'https://cdn.example.com/tagged/1-chapters.json',
      transcriptUrl: 'https://cdn.example.com/tagged/1.json',
      transcriptKind: 'json',
    })
  })

  it('is not fetched in full again after', async () => {
    const { flow, http } = await behindOnAnUnchangedFeed()
    await flow.refreshAll()
    flow.data.takeWrites()

    await flow.refreshAll()
    await flow.refreshAll()

    expect(http.requests.map((request) => request.headers.get('If-None-Match'))).toEqual([null, '"v1"', '"v1"'])
    expect(flow.data.takeWrites()).toEqual([])
  })

  it('is fetched in full again at the next run when storing its episodes fails part way', async () => {
    const { flow, http, podcastId } = await behindOnAnUnchangedFeed()
    const updateEpisode = flow.data.store.updateEpisode
    flow.data.store.updateEpisode = async () => {
      throw new Error('Throttled')
    }
    await expect(flow.refreshAll()).rejects.toThrow()
    flow.data.store.updateEpisode = updateEpisode

    await flow.refreshAll()
    await flow.refreshAll()

    expect(http.requests.map((request) => request.headers.get('If-None-Match'))).toEqual([null, null, '"v1"'])
    expect(flow.data.episodesOf(podcastId)[0]).toMatchObject({ transcriptKind: 'json' })
  })

  it('gives an episode kept from further back in the feed its addresses too', async () => {
    const longUrl = 'https://feeds.example.com/long.xml'
    fakeHttp({ [longUrl]: { body: feedWithEpisodes(30), headers: { ETag: '"v1"' } } })
    const flow = feedHandlers({ episodeLimit: 5 })
    const { podcastId } = await flow.subscribeAndIngest(longUrl)
    const { episodes } = await flow.searchEpisodes(podcastId!, 'Episode 7')
    const kept = episodes.find((episode) => episode.title === 'Episode 7')!
    await flow.keepEpisode(podcastId!, kept.id)
    await flow.data.store.updatePodcast(podcastId!, { feedReaderVersion: null })
    const withTags = feedWithEpisodes(30).replace('<title>Episode 7</title>', `<title>Episode 7</title>${tags}`)
    fakeHttp({ [longUrl]: { body: withTags, headers: { ETag: '"v1"' } } })

    await flow.refreshAll()

    expect(flow.data.episodesOf(podcastId!)).toHaveLength(6)
    expect(flow.data.episodesOf(podcastId!).find((episode) => episode.id === kept.id)).toMatchObject({
      chaptersUrl: 'https://cdn.example.com/tagged/1-chapters.json',
      transcriptKind: 'json',
    })
  })
})

describe('a podcast subscribed to now', () => {
  it('is not fetched in full again by the next refresh', async () => {
    fakeHttp({ [feedUrl]: { body: feedWithItem(''), headers: { ETag: '"v1"' } } })
    const flow = feedHandlers()
    await flow.subscribeAndIngest(feedUrl)
    const http = fakeHttp({ [feedUrl]: { body: feedWithItem(''), headers: { ETag: '"v1"' } } })

    await flow.refreshAll()

    expect(http.requests.map((request) => request.headers.get('If-None-Match'))).toEqual(['"v1"'])
  })
})
