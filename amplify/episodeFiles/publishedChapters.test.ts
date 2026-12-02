import { afterEach, describe, expect, it, vi } from 'vitest'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'

const feedUrl = 'https://feeds.example.com/show.xml'
const chaptersUrl = 'https://cdn.example.com/show/ep2-chapters.json'

const chaptersFile = (chapters: unknown[]) => JSON.stringify({ version: '1.2.0', chapters })

/** Subscribes to the example show, whose second episode has a chapters file, and returns that episode's ID. */
async function subscribed(files: Parameters<typeof fakeHttp>[0] = {}) {
  const http = fakeHttp({ [feedUrl]: fixture('show.xml'), ...files })
  const flow = feedHandlers()
  const { podcastId } = await flow.subscribeAndIngest(feedUrl)
  const episodes = flow.data.episodesOf(podcastId!)
  const withChapters = episodes.find((episode) => episode.guid === 'example-show-ep-2')!.id
  const without = episodes.find((episode) => episode.guid === 'example-show-ep-1')!.id
  return { flow, http, podcastId: podcastId!, withChapters, without }
}

describe('the publishedChapters query', () => {
  it('answers with the chapters in the file the episode’s feed points to', async () => {
    const { flow, withChapters } = await subscribed({
      [chaptersUrl]: chaptersFile([
        { startTime: 0, title: 'Intro' },
        { startTime: 330.5, title: 'Why RSS still wins', img: 'https://cdn.example.com/rss.jpg', url: 'https://example.com/rss' },
        { startTime: 720, title: 'Local AI' },
      ]),
    })

    expect(await flow.publishedChapters(withChapters)).toEqual({
      outcome: 'found',
      chapters: [
        { start: 0, title: 'Intro', picture: null, link: null },
        { start: 330.5, title: 'Why RSS still wins', picture: 'https://cdn.example.com/rss.jpg', link: 'https://example.com/rss' },
        { start: 720, title: 'Local AI', picture: null, link: null },
      ],
    })
  })

  it('answers none without fetching anything when the episode has no chapters file, or no longer exists', async () => {
    const { flow, http, podcastId, without, withChapters } = await subscribed()
    const fetchedBefore = http.requested.length

    expect(await flow.publishedChapters(without)).toEqual({ outcome: 'none', chapters: [] })
    await flow.unsubscribe(podcastId)
    expect(await flow.publishedChapters(withChapters)).toEqual({ outcome: 'none', chapters: [] })
    expect(await flow.publishedChapters('no-such-episode')).toEqual({ outcome: 'none', chapters: [] })
    expect(http.requested.length).toBe(fetchedBefore)
  })
})

describe('reading a chapters file', () => {
  /** What the query answers for an episode whose chapters file is this. */
  async function read(file: string) {
    const { flow, withChapters } = await subscribed({ [chaptersUrl]: file })
    return flow.publishedChapters(withChapters)
  }
  const chapter = (start: number, title: string) => ({ start, title, picture: null, link: null })

  it('puts the chapters in order of start, keeping the first of two with one start', async () => {
    const file = chaptersFile([
      { startTime: 600, title: 'Third' },
      { startTime: 0, title: 'First' },
      { startTime: 300, title: 'Second' },
      { startTime: 300, title: 'Second again' },
    ])

    expect(await read(file)).toEqual({
      outcome: 'found',
      chapters: [chapter(0, 'First'), chapter(300, 'Second'), chapter(600, 'Third')],
    })
  })

  it('keeps only chapters whose start is a number of seconds, zero or more', async () => {
    const file = chaptersFile([
      { startTime: 0, title: 'Kept' },
      { startTime: -5, title: 'Negative' },
      { startTime: '120', title: 'A string' },
      { title: 'No start' },
      { startTime: null, title: 'Null' },
      'not a chapter',
      null,
      { startTime: 90.25, title: 'Also kept' },
    ])

    expect(await read(file)).toEqual({ outcome: 'found', chapters: [chapter(0, 'Kept'), chapter(90.25, 'Also kept')] })
  })

  it('drops chapters flagged as not for the table of contents', async () => {
    const file = chaptersFile([
      { startTime: 0, title: 'Intro' },
      { startTime: 60, title: 'A picture change', toc: false },
      { startTime: 120, title: 'Listed', toc: true },
      { startTime: 180, title: 'Ending' },
    ])

    expect(await read(file)).toEqual({
      outcome: 'found',
      chapters: [chapter(0, 'Intro'), chapter(120, 'Listed'), chapter(180, 'Ending')],
    })
  })

  it('keeps a picture or link only if it is an absolute http or https address, and the chapter either way', async () => {
    const file = chaptersFile([
      { startTime: 0, title: 'Good', img: 'http://cdn.example.com/a.jpg', url: 'https://example.com/a#part' },
      { startTime: 10, title: 'Script', img: 'javascript:alert(1)', url: 'javascript:alert(1)' },
      { startTime: 20, title: 'Relative', img: '/b.jpg', url: 'b.html' },
      { startTime: 30, title: 'Data', img: 'data:image/png;base64,AAAA', url: 'mailto:host@example.com' },
      { startTime: 40, title: 'Not text', img: 42, url: { href: 'https://example.com' } },
    ])

    expect(await read(file)).toEqual({
      outcome: 'found',
      chapters: [
        { start: 0, title: 'Good', picture: 'http://cdn.example.com/a.jpg', link: 'https://example.com/a#part' },
        chapter(10, 'Script'),
        chapter(20, 'Relative'),
        chapter(30, 'Data'),
        chapter(40, 'Not text'),
      ],
    })
  })

  it('calls a chapter with no title "Chapter N", by its place', async () => {
    const file = chaptersFile([
      { startTime: 200 },
      { startTime: 0, title: 'Intro' },
      { startTime: 100, title: '   ' },
      { startTime: 300, title: 7 },
    ])

    expect(await read(file)).toEqual({
      outcome: 'found',
      chapters: [chapter(0, 'Intro'), chapter(100, 'Chapter 2'), chapter(200, 'Chapter 3'), chapter(300, 'Chapter 4')],
    })
  })

  it.each([
    ['one chapter', chaptersFile([{ startTime: 0, title: 'Only' }])],
    ['one chapter left once the rest are dropped', chaptersFile([{ startTime: 0 }, { startTime: 60, toc: false }, { startTime: -1 }])],
    ['two with one start', chaptersFile([{ startTime: 0, title: 'A' }, { startTime: 0, title: 'B' }])],
    ['no chapters', chaptersFile([])],
    ['no list of chapters', JSON.stringify({ version: '1.2.0', chapters: 'none' })],
    ['a list, not an object', JSON.stringify([{ startTime: 0 }, { startTime: 60 }])],
    ['not JSON', '<html><body>Not found</body></html>'],
    ['empty', ''],
  ])('answers none for a file with %s', async (_case, file) => {
    expect(await read(file)).toEqual({ outcome: 'none', chapters: [] })
  })
})

describe('fetching a chapters file', () => {
  const MB = 1024 * 1024
  const twoChapters = chaptersFile([{ startTime: 0, title: 'Intro' }, { startTime: 60, title: 'Main' }])
  /** The chapters file, padded with spaces to this many bytes. */
  const fileOf = (bytes: number) => twoChapters.padEnd(bytes, ' ')
  const unavailable = { outcome: 'unavailable', chapters: [] }

  afterEach(() => {
    vi.useRealTimers()
  })

  it('reads a file of up to 1 MB', async () => {
    const { flow, withChapters } = await subscribed({ [chaptersUrl]: fileOf(MB) })

    expect(await flow.publishedChapters(withChapters)).toMatchObject({ outcome: 'found' })
  })

  it('answers unavailable for a file whose stated length is over 1 MB', async () => {
    const { flow, withChapters } = await subscribed({
      [chaptersUrl]: { body: twoChapters, headers: { 'Content-Length': String(MB + 1) } },
    })

    expect(await flow.publishedChapters(withChapters)).toEqual(unavailable)
  })

  it('answers unavailable for a file that runs past 1 MB as it is read', async () => {
    const { flow, withChapters } = await subscribed({ [chaptersUrl]: fileOf(MB + 1) })

    expect(await flow.publishedChapters(withChapters)).toEqual(unavailable)
  })

  it.each([
    ['never answers', { hangs: true }],
    ['stops part way through the file', { body: '{"chapters": [', stalls: true }],
  ])('answers unavailable after 10 seconds when the server %s', async (_case, response) => {
    const { flow, withChapters } = await subscribed({ [chaptersUrl]: response })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    let answer: unknown = 'waiting'
    void flow.publishedChapters(withChapters).then((result) => (answer = result))
    await vi.advanceTimersByTimeAsync(9_999)
    expect(answer).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)

    expect(answer).toEqual(unavailable)
  })

  it.each([
    ['the server can’t be reached', undefined],
    ['the server answers with an error', { status: 404, body: twoChapters }],
  ])('answers unavailable when %s', async (_case, response) => {
    const { flow, withChapters } = await subscribed(response ? { [chaptersUrl]: response } : {})

    expect(await flow.publishedChapters(withChapters)).toEqual(unavailable)
  })

  it('fetches only an http or https address', async () => {
    const { flow, http, withChapters } = await subscribed()
    const episode = (await flow.data.store.getEpisode(withChapters))!
    await flow.data.store.updateEpisode({ ...episode, chaptersUrl: 'file:///etc/passwd' })
    const fetchedBefore = http.requested.length

    expect(await flow.publishedChapters(withChapters)).toEqual({ outcome: 'none', chapters: [] })
    expect(http.requested.length).toBe(fetchedBefore)
  })
})
