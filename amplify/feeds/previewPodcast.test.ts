import { describe, expect, it } from 'vitest'
import { fakeHttp, feedWithEpisodes, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'

const showUrl = 'https://feeds.example.com/show.xml'
const longUrl = 'https://feeds.example.com/long.xml'

const feed = (channelBody: string) =>
  `<?xml version="1.0"?><rss version="2.0"><channel>${channelBody}</channel></rss>`

describe('the previewPodcast query', () => {
  it('returns the show metadata, description, and episodes with show notes without writing to the store', async () => {
    fakeHttp({ [showUrl]: fixture('show.xml') })
    const flow = feedHandlers()

    const result = await flow.previewPodcast(showUrl)

    expect(result).toEqual({
      outcome: 'found',
      podcast: {
        title: 'The Example Show',
        author: 'Example Media',
        artworkUrl: 'https://cdn.example.com/show/artwork.jpg',
        description: 'A show used in tests.',
        episodes: [
          {
            guid: 'example-show-ep-2',
            title: 'Episode 2: The Sequel',
            publishedAt: '2026-11-10T08:00:00.000Z',
            durationSeconds: 3723,
            enclosureUrl: 'https://cdn.example.com/show/ep2.mp3',
            showNotes: '<p>Notes for <b>episode 2</b>.</p>',
          },
          {
            guid: 'example-show-ep-1',
            title: 'Episode 1: The Beginning',
            publishedAt: '2026-11-03T08:00:00.000Z',
            durationSeconds: 2700,
            enclosureUrl: 'https://cdn.example.com/show/ep1.mp3',
            showNotes: 'Notes for episode 1.',
          },
        ],
      },
    })
    expect(flow.data.takeWrites()).toEqual([])
    expect(flow.data.podcasts()).toEqual([])
  })

  it('returns at most the 25 newest episodes sorted newest-first, with undated episodes after dated ones in feed order', async () => {
    fakeHttp({ [longUrl]: feedWithEpisodes(40) })
    const flow = feedHandlers()

    const capped = await flow.previewPodcast(longUrl)

    expect(capped.outcome).toBe('found')
    expect(capped.podcast!.episodes).toHaveLength(25)
    expect(capped.podcast!.episodes[0].title).toBe('Episode 40')
    expect(capped.podcast!.episodes[24].title).toBe('Episode 16')

    const mixedUrl = 'https://feeds.example.com/mixed.xml'
    fakeHttp({
      [mixedUrl]: feed(
        `<title>Mixed</title>
        <item><title>Undated First</title><guid>u1</guid><enclosure url="https://cdn.example.com/u1.mp3" type="audio/mpeg"/></item>
        <item><title>Older Dated</title><guid>d1</guid><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate><enclosure url="https://cdn.example.com/d1.mp3" type="audio/mpeg"/></item>
        <item><title>Undated Second</title><guid>u2</guid><enclosure url="https://cdn.example.com/u2.mp3" type="audio/mpeg"/></item>
        <item><title>Newer Dated</title><guid>d2</guid><pubDate>Tue, 02 Jan 2024 00:00:00 GMT</pubDate><enclosure url="https://cdn.example.com/d2.mp3" type="audio/mpeg"/></item>`,
      ),
    })

    const mixed = await flow.previewPodcast(mixedUrl)

    expect(mixed.outcome).toBe('found')
    expect(mixed.podcast!.episodes.map((episode) => episode.title)).toEqual([
      'Newer Dated',
      'Older Dated',
      'Undated First',
      'Undated Second',
    ])
  })

  it.each(['ftp://feeds.example.com/show.xml', 'file:///etc/passwd', 'not a url', ''])(
    'rejects non-http(s) feed URL %s as invalidUrl without fetching',
    async (badUrl) => {
      const http = fakeHttp({ [showUrl]: fixture('show.xml') })
      const flow = feedHandlers()

      expect(await flow.previewPodcast(badUrl)).toEqual({ outcome: 'invalidUrl', podcast: null })
      expect(http.requested).toEqual([])
      expect(flow.data.takeWrites()).toEqual([])
    },
  )

  it.each([
    ['network error', {}],
    ['HTTP error', { [showUrl]: { status: 503, body: 'Service Unavailable' } }],
  ])('returns unreachable on %s without writing to the store', async (_case, responses) => {
    fakeHttp(responses)
    const flow = feedHandlers()

    expect(await flow.previewPodcast(showUrl)).toEqual({ outcome: 'unreachable', podcast: null })
    expect(flow.data.takeWrites()).toEqual([])
  })

  it.each([
    ['HTML page', '<html><body>Not a feed</body></html>'],
    ['non-RSS XML', '<?xml version="1.0"?><note><to>you</to></note>'],
    ['plain text', 'not xml at all'],
  ])('returns notAFeed for %s without writing to the store', async (_case, body) => {
    fakeHttp({ [showUrl]: body })
    const flow = feedHandlers()

    expect(await flow.previewPodcast(showUrl)).toEqual({ outcome: 'notAFeed', podcast: null })
    expect(flow.data.takeWrites()).toEqual([])
  })

  it('defensively caps oversized description, oversized show notes, and combined payload size', async () => {
    const hugeDescription = 'D'.repeat(100_000)
    // Include multibyte emoji so truncation is verified not to leave broken UTF-16 surrogates.
    const hugeNotes = '🎙️'.repeat(40_000)
    const items = Array.from({ length: 25 }, (_, i) => {
      const n = i + 1
      const date = new Date(Date.UTC(2026, 0, n)).toUTCString()
      return `<item><title>Ep ${n}</title><guid>g-${n}</guid><pubDate>${date}</pubDate>
        <enclosure url="https://cdn.example.com/${n}.mp3" type="audio/mpeg"/>
        <description>${hugeNotes}</description></item>`
    }).join('')
    fakeHttp({
      [showUrl]: feed(`<title>Huge Show</title><description>${hugeDescription}</description>${items}`),
    })
    const flow = feedHandlers()

    const result = await flow.previewPodcast(showUrl)

    expect(result.outcome).toBe('found')
    expect(result.podcast!.episodes).toHaveLength(25)
    expect(Buffer.byteLength(result.podcast!.description!, 'utf8')).toBeLessThanOrEqual(20 * 1024)
    for (const episode of result.podcast!.episodes) {
      if (episode.showNotes !== null) {
        expect(Buffer.byteLength(episode.showNotes, 'utf8')).toBeLessThanOrEqual(50 * 1024)
        expect(Buffer.from(episode.showNotes, 'utf8').toString('utf8')).toBe(episode.showNotes)
      }
    }
    expect(result.podcast!.episodes[0].showNotes).not.toBeNull()
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeLessThanOrEqual(512 * 1024)
  })

  it.each([
    ['omits <title>', '<description>A show without a title tag.</description>'],
    ['has a blank <title>', '<title>   </title><description>A show with a blank title tag.</description>'],
  ])('returns an empty title when the feed %s, while ingestFeed still falls back to Untitled podcast', async (_case, channelBody) => {
    fakeHttp({ [showUrl]: feed(channelBody) })
    const flow = feedHandlers()

    const preview = await flow.previewPodcast(showUrl)
    expect(preview.outcome).toBe('found')
    expect(preview.podcast!.title).toBe('')

    const { podcastId } = await flow.subscribeAndIngest(showUrl)
    expect(flow.data.podcast(podcastId!)?.title).toBe('Untitled podcast')
  })

  it('preserves a feed that is literally titled Untitled podcast', async () => {
    fakeHttp({ [showUrl]: feed('<title>Untitled podcast</title>') })
    const flow = feedHandlers()

    const preview = await flow.previewPodcast(showUrl)
    expect(preview.outcome).toBe('found')
    expect(preview.podcast!.title).toBe('Untitled podcast')
  })
})
