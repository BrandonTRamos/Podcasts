import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreviewPodcastHandler } from './previewPodcast'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'

// Private feeds carry access tokens in their URLs, so a feed URL is a secret.
const secret = 's3cret-token'
const feedUrl = `https://feeds.example.com/private.xml?token=${secret}`

let logged: string[]

beforeEach(() => {
  logged = []
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack}` : String(arg))).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('feed URLs are not written to logs', () => {
  it('when subscribing, ingesting and re-subscribing', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const { data, subscribe, subscribeAndIngest } = feedHandlers()

    const { podcastId } = await subscribeAndIngest(feedUrl)
    await subscribe(feedUrl)

    expect(data.episodesOf(podcastId!)).toHaveLength(2)
    expect(logged.join('\n')).not.toContain(secret)
  })

  it.each([
    ['unreachable', {}],
    ['not a feed', { [feedUrl]: '<html></html>' }],
  ])('when the feed is %s', async (_case, responses) => {
    fakeHttp(responses)
    const { subscribeAndIngest } = feedHandlers()

    await subscribeAndIngest(feedUrl)

    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when refreshing, whether the feed changed, is unchanged or fails', async () => {
    fakeHttp({ [feedUrl]: { body: fixture('show.xml'), headers: { ETag: '"v1"' } } })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)

    await flow.refreshAll()
    fakeHttp({ [feedUrl]: { body: fixture('show.xml').replace('ep2.mp3', 'ep2b.mp3'), headers: { ETag: '"v2"' } } })
    await flow.refreshPodcast(podcastId!)
    fakeHttp({})
    await flow.refreshAll()

    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when storing a refreshed feed fails with the URL in its error, which is not passed on either', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const flow = feedHandlers()
    await flow.subscribeAndIngest(feedUrl)
    flow.data.store.updatePodcast = async (id, changes) => {
      throw new Error(`Write failed for ${id} ${JSON.stringify(changes)} (${feedUrl})`)
    }
    flow.data.store.getEpisode = async () => {
      throw new Error(`Read failed (${encodeURIComponent(feedUrl)})`)
    }

    const error = await flow.refreshAll().then(
      () => null,
      (reason: Error) => reason,
    )

    expect(error).toBeInstanceOf(Error)
    expect(`${error!.message}\n${error!.stack}`).not.toContain(secret)
    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when the data store fails with the URL in its error, which is not passed on either', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const leakyFailure = async (record: unknown): Promise<never> => {
      throw new Error(`Write failed for ${JSON.stringify(record)} (${feedUrl}, ${encodeURIComponent(feedUrl)})`)
    }
    const subscribing = feedHandlers()
    subscribing.data.store.createSubscribeRequest = leakyFailure
    const ingesting = feedHandlers()
    ingesting.data.store.createPodcast = leakyFailure
    await ingesting.subscribe(feedUrl)

    const failures = await Promise.allSettled([subscribing.subscribe(feedUrl), ingesting.runBackground()])

    for (const failure of failures) {
      expect(failure.status).toBe('rejected')
      const error = (failure as PromiseRejectedResult).reason as Error
      expect(`${error.message}\n${error.stack}`).not.toContain(secret)
    }
    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when searching a feed for episodes and keeping one, whether the feed answers or fails', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)

    const found = await flow.searchEpisodes(podcastId!, 'sequel')
    await flow.keepEpisode(podcastId!, found.episodes[0].id)
    fakeHttp({})
    await flow.searchEpisodes(podcastId!, 'sequel')
    await flow.keepEpisode(podcastId!, found.episodes[0].id)

    expect(JSON.stringify(found)).not.toContain(secret)
    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when keeping an episode fails in the data store with the URL in its error, which is not passed on either', async () => {
    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(feedUrl)
    const found = await flow.searchEpisodes(podcastId!, 'sequel')
    flow.data.store.getEpisode = async () => {
      throw new Error(`Read failed (${feedUrl})`)
    }

    const error = await flow.keepEpisode(podcastId!, found.episodes[0].id).then(
      () => null,
      (reason: Error) => reason,
    )

    expect(error).toBeInstanceOf(Error)
    expect(`${error!.message}\n${error!.stack}`).not.toContain(secret)
    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when searching the directory fails in the data store with the URL in its error, which is not passed on either', async () => {
    const search = 'https://itunes.apple.com/search?media=podcast&entity=podcast&limit=25&term=private'
    fakeHttp({ [search]: JSON.stringify({ results: [{ collectionName: 'Private', feedUrl: 'https://feeds.example.com/p.xml' }] }) })
    const flow = feedHandlers()
    flow.data.store.listPodcasts = async () => {
      throw new Error(`List failed (${feedUrl})`)
    }

    const error = await flow.search('private').then(
      () => null,
      (reason: Error) => reason,
    )

    expect(error).toBeInstanceOf(Error)
    expect(`${error!.message}\n${error!.stack}`).not.toContain(secret)
    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when previewing a feed, whether it answers, fails, or is not a feed', async () => {
    const flow = feedHandlers()

    fakeHttp({ [feedUrl]: fixture('show.xml') })
    const found = await flow.previewPodcast(feedUrl)
    fakeHttp({})
    await flow.previewPodcast(feedUrl)
    fakeHttp({ [feedUrl]: '<html></html>' })
    await flow.previewPodcast(feedUrl)

    expect(JSON.stringify(found)).not.toContain(secret)
    expect(logged.join('\n')).not.toContain(secret)
  })

  it('when previewing fails unexpectedly with the URL in its error, which is not passed on either', async () => {
    const preview = createPreviewPodcastHandler({
      readFeed: async () => {
        throw new Error(`Fetch exploded for ${feedUrl} (${encodeURIComponent(feedUrl)})`)
      },
    })

    const error = await preview({ arguments: { feedUrl } }).then(
      () => null,
      (reason: Error) => reason,
    )

    expect(error).toBeInstanceOf(Error)
    expect(`${error!.message}\n${error!.stack}`).not.toContain(secret)
    expect(logged.join('\n')).not.toContain(secret)
  })
})

describe('chapters and transcript addresses are not written to logs', () => {
  // A private feed's chapters and transcript addresses can carry its token, as its own address does.
  const fileSecret = 'f1le-token'
  const publicFeedUrl = 'https://feeds.example.com/show.xml'
  const tokenedFeed = fixture('show.xml')
    .replace('ep2-chapters.json', `ep2-chapters.json?token=${fileSecret}`)
    .replace('ep2.vtt', `ep2.vtt?token=${fileSecret}`)

  it('when subscribing, refreshing, searching and keeping, and the episodes have them', async () => {
    fakeHttp({ [publicFeedUrl]: { body: tokenedFeed, headers: { ETag: '"v1"' } } })
    const flow = feedHandlers()
    const { podcastId } = await flow.subscribeAndIngest(publicFeedUrl)

    await flow.refreshAll()
    fakeHttp({ [publicFeedUrl]: { body: tokenedFeed.replace(/ep2/g, 'ep2b'), headers: { ETag: '"v2"' } } })
    await flow.refreshPodcast(podcastId!)
    const found = await flow.searchEpisodes(podcastId!, 'sequel')
    await flow.keepEpisode(podcastId!, found.episodes[0].id)
    const preview = await flow.previewPodcast(publicFeedUrl)

    expect(flow.data.episodesOf(podcastId!).map((episode) => episode.transcriptUrl)).toContain(
      `https://cdn.example.com/show/ep2b.vtt?token=${fileSecret}`,
    )
    expect(JSON.stringify(found)).not.toContain(fileSecret)
    expect(JSON.stringify(preview)).not.toContain(fileSecret)
    expect(logged.join('\n')).not.toContain(fileSecret)
  })

  it.each(['createEpisode', 'updateEpisode'] as const)(
    'when %s fails with them in its error, which is not passed on either',
    async (write) => {
      fakeHttp({ [publicFeedUrl]: fixture('show.xml') })
      const flow = feedHandlers()
      const { podcastId } = await flow.subscribeAndIngest(publicFeedUrl)
      if (write === 'createEpisode') await flow.unsubscribe(podcastId!)
      fakeHttp({ [publicFeedUrl]: tokenedFeed })
      flow.data.store[write] = async (episode) => {
        throw new Error(`Write failed for ${JSON.stringify(episode)} (${encodeURIComponent(episode.chaptersUrl ?? '')})`)
      }

      const failure = write === 'createEpisode' ? flow.subscribeAndIngest(publicFeedUrl) : flow.refreshAll()
      const error = await failure.then(
        () => null,
        (reason: Error) => reason,
      )

      expect(error).toBeInstanceOf(Error)
      expect(`${error!.message}\n${error!.stack}`).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    },
  )

  describe('when asked for an episode’s published chapters', () => {
    const chaptersUrl = `https://cdn.example.com/show/ep2-chapters.json?token=${fileSecret}`
    const chapters = JSON.stringify({
      version: '1.2.0',
      chapters: [
        { startTime: 0, title: 'Intro' },
        { startTime: 60, title: 'Main' },
      ],
    })

    /** Subscribes to the tokened feed, with its chapters file served so, and returns the second episode's ID. */
    async function subscribed(file: Parameters<typeof fakeHttp>[0][string] | undefined) {
      fakeHttp({ [publicFeedUrl]: tokenedFeed, ...(file === undefined ? {} : { [chaptersUrl]: file }) })
      const flow = feedHandlers()
      const { podcastId } = await flow.subscribeAndIngest(publicFeedUrl)
      const episodeId = flow.data.episodesOf(podcastId!).find((episode) => episode.chaptersUrl === chaptersUrl)!.id
      return { flow, episodeId }
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    it.each([
      ['found', chapters, 'found'],
      ['missing', { status: 404, body: `Not found: ${chaptersUrl}` }, 'unavailable'],
      ['unreachable', undefined, 'unavailable'],
      ['too large', { body: chapters, headers: { 'Content-Length': String(2 * 1024 * 1024) } }, 'unavailable'],
      ['not readable', `<html>${chaptersUrl}</html>`, 'none'],
    ])('and the file is %s', async (_case, file, outcome) => {
      const { flow, episodeId } = await subscribed(file)

      const answer = await flow.publishedChapters(episodeId)

      expect(answer.outcome).toBe(outcome)
      expect(JSON.stringify(answer)).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    })

    it('and the file is too slow', async () => {
      const { flow, episodeId } = await subscribed({ hangs: true })
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      const answering = flow.publishedChapters(episodeId)
      await vi.advanceTimersByTimeAsync(10_000)
      const answer = await answering

      expect(answer.outcome).toBe('unavailable')
      expect(JSON.stringify(answer)).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    })

    it('and the data store fails with the address in its error, which is not passed on either', async () => {
      const { flow, episodeId } = await subscribed(chapters)
      flow.data.store.getEpisode = async (id) => {
        throw new Error(`Read failed for ${id} (${chaptersUrl}, ${encodeURIComponent(chaptersUrl)})`)
      }

      const error = await flow.publishedChapters(episodeId).then(
        () => null,
        (reason: Error) => reason,
      )

      expect(error).toBeInstanceOf(Error)
      expect(`${error!.message}\n${error!.stack}`).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    })
  })
  describe('when asked for an episode’s transcript', () => {
    const transcriptUrl = `https://cdn.example.com/show/ep2.vtt?token=${fileSecret}`
    const transcript = `WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n<v Ann>Hello from ${transcriptUrl.replace(fileSecret, 'elsewhere')}.\n`

    /** Subscribes to the tokened feed, with its transcript served so, and returns the second episode's ID. */
    async function subscribed(file: Parameters<typeof fakeHttp>[0][string] | undefined) {
      fakeHttp({ [publicFeedUrl]: tokenedFeed, ...(file === undefined ? {} : { [transcriptUrl]: file }) })
      const flow = feedHandlers()
      const { podcastId } = await flow.subscribeAndIngest(publicFeedUrl)
      const episodeId = flow.data.episodesOf(podcastId!).find((episode) => episode.transcriptUrl === transcriptUrl)!.id
      return { flow, episodeId }
    }

    afterEach(() => {
      vi.useRealTimers()
    })

    it.each([
      ['found', transcript, 'found'],
      ['missing', { status: 404, body: `Not found: ${transcriptUrl}` }, 'unavailable'],
      ['unreachable', undefined, 'unavailable'],
      ['too large', { body: transcript, headers: { 'Content-Length': String(11 * 1024 * 1024) } }, 'unavailable'],
      ['plainly not a transcript', `<html>${transcriptUrl}</html>`, 'none'],
      ['empty', 'WEBVTT\n', 'none'],
    ])('and the file is %s', async (_case, file, outcome) => {
      const { flow, episodeId } = await subscribed(file)

      const answer = await flow.transcript(episodeId)

      expect(answer.outcome).toBe(outcome)
      expect(JSON.stringify(answer)).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    })

    it('and the file is too slow', async () => {
      const { flow, episodeId } = await subscribed({ hangs: true })
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

      const answering = flow.transcript(episodeId)
      await vi.advanceTimersByTimeAsync(10_000)
      const answer = await answering

      expect(answer.outcome).toBe('unavailable')
      expect(JSON.stringify(answer)).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    })

    it('and the data store fails with the address in its error, which is not passed on either', async () => {
      const { flow, episodeId } = await subscribed(transcript)
      flow.data.store.getEpisode = async (id) => {
        throw new Error(`Read failed for ${id} (${transcriptUrl}, ${encodeURIComponent(transcriptUrl)})`)
      }

      const error = await flow.transcript(episodeId).then(
        () => null,
        (reason: Error) => reason,
      )

      expect(error).toBeInstanceOf(Error)
      expect(`${error!.message}\n${error!.stack}`).not.toContain(fileSecret)
      expect(logged.join('\n')).not.toContain(fileSecret)
    })
  })
})
