import { expect, it } from 'vitest'
import { fakeHttp } from '../test/fakes'
import { feedHandlers, firstListener, identityOf } from '../test/feedHandlers'
import { createArchiveHandler } from './archive'
import { createKeepEpisodeHandler } from './keepEpisode'

const url = 'https://example.org/rss?token=secret'
const older = 'https://example.org/older?key=private'
const next = (href: string) => `<atom:link rel="next" href="${href}"/>`
function feed(first: number, last: number, link = '') {
  const items = Array.from({ length: last - first + 1 }, (_, index) => {
    const n = first + index
    return `<item><guid>${n}</guid><title>Release ${n}</title><pubDate>${new Date(Date.UTC(2020, 0, n)).toUTCString()}</pubDate>
      <enclosure url="https://audio.example.org/${n}.mp3"/><description>Full notes</description></item>`
  })
  return `<rss><channel><title>Show</title>${link}${items.join('')}</channel></rss>`
}

async function library() {
  fakeHttp({ [url]: feed(400, 500, next('/older?key=private')), [older]: feed(20, 401) })
  const flow = feedHandlers()
  const podcastId = (await flow.subscribeAndIngest(url)).podcastId!
  // Exercise continuation handling with smaller pages than the live budget.
  const archive = createArchiveHandler({ store: flow.data.store, pageBytes: 64 * 1024 })
  const read = (token?: string, sub = firstListener) =>
    archive({ identity: identityOf(sub), arguments: { podcastId, token } })
  return { ...flow, podcastId, read }
}

it('reads a typical two-thousand-episode archive in a single publisher request', async () => {
  const { data, podcastId } = await library()
  const http = fakeHttp({ [url]: feed(1, 2000) })
  const read = createArchiveHandler({ store: data.store })
  const result = await read({ identity: identityOf(firstListener), arguments: { podcastId } })
  expect(result.episodes).toHaveLength(2000)
  expect(result.token).toBeNull()
  expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThanOrEqual(1024 * 1024)
  expect(http.requested).toEqual([url])
})

it('counts UTF-8 bytes and JSON escapes, keeping long enclosures and continuing without duplicates', async () => {
  const { data, podcastId } = await library()
  const suffix = '界'.repeat(80)
  const long = feed(1, 16).replaceAll('Release ', '“🚲” \\ "Release ').replaceAll('.mp3', '.mp3?q=' + suffix)
  fakeHttp({ [url]: long })
  const pageBytes = 1800
  const read = createArchiveHandler({ store: data.store, pageBytes })
  let token: string | null = null
  let pages = 0
  const titles: string[] = []
  do {
    const page = await read({ identity: identityOf(firstListener), arguments: { podcastId, token } })
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(pageBytes)
    expect(page.episodes.length).toBeGreaterThan(0)
    titles.push(...page.episodes.map(item => item.title))
    token = page.token
    pages++
    expect(pages).toBeLessThanOrEqual(16)
  } while (token)
  expect(pages).toBeGreaterThan(1)
  expect(titles).toEqual(Array.from({ length: 16 }, (_, i) => '“🚲” \\ "Release ' + (i + 1)))
})

it('pages through the overlapping publisher archive without importing the backlog or exposing continuation URLs', async () => {
  const { data, read, podcastId } = await library()
  data.takeWrites()
  let page = await read()
  expect(page.token).toBeTruthy()
  const all = [...page.episodes]
  while (page.token) {
    expect(JSON.stringify(page)).not.toMatch(/private|secret|Full notes/)
    page = await read(page.token)
    all.push(...page.episodes)
  }
  expect(all).toHaveLength(481)
  expect(all.filter(e => e.title === 'Release 401')).toHaveLength(1)
  expect(all.find(e => e.title === 'Release 21')).toMatchObject({ podcastId, enclosureUrl: 'https://audio.example.org/21.mp3' })
  expect(data.episodesOf(podcastId)).toHaveLength(100)
  expect(data.takeWrites()).toEqual([])
})

it('rejects a changed snapshot, broken continuation or cycle instead of claiming a partial order', async () => {
  const { read } = await library()
  const first = await read()
  fakeHttp({ [url]: feed(21, 500) })
  await expect(read(first.token!)).rejects.toThrow('Archive unavailable')
  fakeHttp({ [url]: feed(401, 500, next(older)) })
  await expect(read()).rejects.toThrow('Archive unavailable')
  fakeHttp({ [url]: feed(401, 500, next(url)) })
  await expect(read()).rejects.toThrow('Archive unavailable')
})

it('denies another subscriber before fetching and discards results after unsubscribe', async () => {
  const { read, subscribeAndIngest, podcastId, unsubscribe } = await library()
  const second = '00000000-0000-4000-8000-000000000002'
  await subscribeAndIngest(url, second)
  const http = fakeHttp({ [url]: feed(20, 500) })
  await expect(read(undefined, second)).rejects.toThrow('Archive unavailable')
  expect(http.requested).toEqual([])
  const fetchPage = fetch
  globalThis.fetch = async (...args) => {
    await unsubscribe(podcastId)
    return fetchPage(...args)
  }
  await expect(read()).rejects.toThrow('Archive unavailable')
})

it('finds and adds the older start and keeps only the reached successor, even on duplicate delivery', async () => {
  const { searchEpisodes, keepEpisode, data, podcastId } = await library()
  const [start] = (await searchEpisodes(podcastId, 'Release 20')).episodes.filter(e => e.title === 'Release 20')
  expect(start).toBeDefined()
  expect(await keepEpisode(podcastId, start.id)).toEqual({ outcome: 'kept' })
  expect(data.episodesOf(podcastId)).toHaveLength(101)
  const successor = (await searchEpisodes(podcastId, 'Release 21')).episodes.find(e => e.title === 'Release 21')!
  const keep = () => keepEpisode(podcastId, successor.id)
  expect(await Promise.all([keep(), keep()])).toEqual([{ outcome: 'kept' }, { outcome: 'kept' }])
  expect(data.episodesOf(podcastId)).toHaveLength(102)
})

it('cleans up a keep racing the last unsubscribe sweep', async () => {
  const { data, podcastId, keepEpisode, unsubscribe, searchEpisodes } = await library()
  const episode = (await searchEpisodes(podcastId, 'Release 20')).episodes.at(-1)!
  const create = data.store.createEpisode
  data.store.createEpisode = async record => {
    await unsubscribe(podcastId)
    await create(record)
  }
  expect(await keepEpisode(podcastId, episode.id)).toEqual({ outcome: 'notFound' })
  expect(data.episodesOf(podcastId)).toHaveLength(0)
})

it('acknowledges a reached episode already kept even when its publisher has since dropped the archive', async () => {
  const { data, podcastId, keepEpisode, searchEpisodes } = await library()
  const episode = (await searchEpisodes(podcastId, 'Release 20')).episodes.at(-1)!
  await keepEpisode(podcastId, episode.id)
  const http = fakeHttp({})
  const keep = createKeepEpisodeHandler({ store: data.store })
  expect(await keep({ identity: identityOf(firstListener), arguments: { podcastId, episodeId: episode.id, ifMissing: true } }))
    .toEqual({ outcome: 'kept' })
  expect(http.requested).toEqual([])
})

it('rejects truncated RSS and conflicting continuations instead of treating a page as the end', async () => {
  const { read } = await library()
  fakeHttp({ [url]: feed(401, 500).replace('</channel></rss>', '') })
  await expect(read()).rejects.toThrow('Archive unavailable')
  fakeHttp({ [url]: feed(401, 500, next(older) + next('/other')), [older]: feed(20, 400) })
  await expect(read()).rejects.toThrow('Archive unavailable')
})

it('invalidates an old page token when the same listener resubscribes to the same feed', async () => {
  const { read, podcastId, unsubscribe, subscribeAndIngest } = await library()
  const { token } = await read()
  await unsubscribe(podcastId)
  expect((await subscribeAndIngest(url)).podcastId).toBe(podcastId)
  await expect(read(token!)).rejects.toThrow('Archive unavailable')
})

it('still finds and adds a first-page match when the next page is unavailable', async () => {
  const { searchEpisodes, keepEpisode, podcastId, read } = await library()
  fakeHttp({ [url]: feed(400, 500, next(older)) })
  const found = await searchEpisodes(podcastId, 'Release 400')
  expect(found.episodes.map(e => e.title)).toEqual(['Release 400'])
  expect(await keepEpisode(podcastId, found.episodes[0].id)).toEqual({ outcome: 'kept' })
  await expect(read()).rejects.toThrow('Archive unavailable')
})
