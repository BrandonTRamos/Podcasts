import { describe, expect, it } from 'vitest'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'
import { FEED_READER_VERSION, parseFeed } from './parseFeed'

const feedUrl = 'https://feeds.example.com/show.xml'

const feedWithChannel = (tags: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>The Example Show</title>
    ${tags}
  </channel>
</rss>`

describe('parseFeed podcast description', () => {
  it('reads the trimmed channel description', () => {
    const parsed = parseFeed(feedWithChannel('<description>  A weekly show about history.  </description>'))

    expect(parsed?.podcast.description).toBe('A weekly show about history.')
  })

  it('prefers channel description when both description and itunes:summary are present', () => {
    const parsed = parseFeed(
      feedWithChannel(
        '<description>Full channel description.</description><itunes:summary>Shorter summary.</itunes:summary>',
      ),
    )

    expect(parsed?.podcast.description).toBe('Full channel description.')
  })

  it('falls back to itunes:summary when channel description is absent or blank', () => {
    expect(parseFeed(feedWithChannel('<itunes:summary>  From iTunes summary.  </itunes:summary>'))?.podcast.description).toBe(
      'From iTunes summary.',
    )
    expect(
      parseFeed(feedWithChannel('<description>   </description><itunes:summary>Fallback summary.</itunes:summary>'))?.podcast
        .description,
    ).toBe('Fallback summary.')
  })

  it('returns null when both description and itunes:summary are absent or blank', () => {
    expect(parseFeed(feedWithChannel(''))?.podcast.description).toBeNull()
    expect(parseFeed(feedWithChannel('<description>   </description><itunes:summary>\n\t</itunes:summary>'))?.podcast.description).toBeNull()
  })
})

describe('storing podcast descriptions on ingest', () => {
  it('stores the podcast description and records feedReaderVersion 2', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const { data, subscribeAndIngest } = feedHandlers()

    const { podcastId } = await subscribeAndIngest(feedUrl)

    expect(FEED_READER_VERSION).toBe(2)
    expect(data.podcast(podcastId!)).toMatchObject({
      description: 'A show used in tests.',
      feedReaderVersion: 2,
    })
  })

  it('stores null when the feed has no description', async () => {
    fakeHttp({ [feedUrl]: fixture('messy.xml') })
    const { data, subscribeAndIngest } = feedHandlers()

    const { podcastId } = await subscribeAndIngest(feedUrl)

    expect(data.podcast(podcastId!)).toMatchObject({ description: null })
  })
})

describe('backfilling podcast descriptions on refresh', () => {
  it.each([
    ['version 1', 1],
    ['no recorded version', null],
  ])('reads a podcast with %s in full once to backfill its description, then resumes conditional GETs', async (_case, oldVersion) => {
    fakeHttp({ [feedUrl]: { body: fixture('show.xml'), headers: { ETag: '"v1"' } } })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)
    await flow.data.store.updatePodcast(podcastId!, { description: null, feedReaderVersion: oldVersion })
    flow.data.takeWrites()
    const http = fakeHttp({ [feedUrl]: { body: fixture('show.xml'), headers: { ETag: '"v1"' } } })

    await flow.refreshAll()
    flow.data.takeWrites()
    await flow.refreshAll()

    expect(http.requests.map((request) => request.headers.get('If-None-Match'))).toEqual([null, '"v1"'])
    expect(flow.data.podcast(podcastId!)).toMatchObject({
      description: 'A show used in tests.',
      feedReaderVersion: 2,
    })
    expect(flow.data.takeWrites()).toEqual([])
  })

  it('updates the stored description when a feed changes, and clears it when removed', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)

    fakeHttp({
      [feedUrl]: fixture('show.xml').replace(
        '<description>A show used in tests.</description>',
        '<description>Updated show summary.</description>',
      ),
    })
    await flow.refreshAll()
    expect(flow.data.podcast(podcastId!)).toMatchObject({ description: 'Updated show summary.' })

    fakeHttp({
      [feedUrl]: fixture('show.xml').replace('<description>A show used in tests.</description>', ''),
    })
    await flow.refreshAll()
    expect(flow.data.podcast(podcastId!)).toMatchObject({ description: null })
  })
})
