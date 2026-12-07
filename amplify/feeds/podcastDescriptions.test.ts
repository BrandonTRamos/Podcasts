import { describe, expect, it } from 'vitest'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'
import { parseFeed } from './parseFeed'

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
  it('stores null when the feed has no description', async () => {
    fakeHttp({ [feedUrl]: fixture('messy.xml') })
    const { data, subscribeAndIngest } = feedHandlers()

    const { podcastId } = await subscribeAndIngest(feedUrl)

    expect(data.podcast(podcastId!)).toMatchObject({ description: null })
  })
})

describe('backfilling podcast descriptions on refresh', () => {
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
