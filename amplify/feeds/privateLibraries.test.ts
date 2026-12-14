import { expect, it } from 'vitest'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'
import { createSubscribeHandler } from './subscribe'

const first = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'
const shared = 'https://feeds.example.com/history-of-rome.xml'
const paid = 'https://feeds.example.com/paid?token=fixture'

it('keeps delayed requests, duplicate answers and initial episodes in the requesting library', async () => {
  fakeHttp({ [shared]: fixture('show.xml'), [paid]: fixture('messy.xml') })
  const { subscribe, data, ingest, runBackground } = feedHandlers()
  const a = await subscribe(shared, first)
  const privateRequest = await subscribe(paid, first)
  const delayed = data.takeStreamEvent()
  expect(data.request(a.requestId!)).toMatchObject({ listenerId: first, status: 'pending' })
  expect(data.request(privateRequest.requestId!)).toMatchObject({ listenerId: first, status: 'pending' })
  const b = await subscribe(shared, second)
  await runBackground()
  expect(data.podcasts()).toMatchObject([{ listenerId: second, feedUrl: shared }])
  expect(data.request(a.requestId!)?.status).toBe('pending')
  await ingest(delayed)
  await ingest(delayed)

  for (const [request, listenerId] of [[a, first], [b, second], [privateRequest, first]] as const) {
    const settled = data.request(request.requestId!)!
    expect(settled).toMatchObject({ listenerId, status: 'subscribed' })
    expect(data.podcast(settled.podcastId!)).toMatchObject({ listenerId, feedUrl: settled.feedUrl })
    const episodes = data.episodesOf(settled.podcastId!)
    expect(episodes.length).toBeGreaterThan(0)
    expect(episodes.every((episode) => episode.listenerId === listenerId)).toBe(true)
    expect(await subscribe(settled.feedUrl, listenerId)).toMatchObject({
      outcome: 'alreadySubscribed', podcastId: settled.podcastId,
    })
  }
  expect(data.podcasts()).toHaveLength(3)
  expect((await subscribe(paid, second)).outcome).toBe('pending')
})

it('settles competing ingests against just one subscription per listener', async () => {
  fakeHttp({ [shared]: fixture('show.xml') })
  const { data, subscribe, ingest } = feedHandlers()
  const pending = await Promise.all([first, second, second, first].map((id) => subscribe(shared, id)))
  const { Records } = data.takeStreamEvent()
  await Promise.all(Records.map((record) => ingest({ Records: [record] })))

  for (const listenerId of [first, second]) {
    const podcasts = data.podcasts().filter((podcast) => podcast.listenerId === listenerId)
    expect(podcasts).toHaveLength(1)
    const requests = pending.map((r) => data.request(r.requestId!)!).filter((r) => r.listenerId === listenerId)
    expect(requests.map((r) => r.status).sort()).toEqual(['alreadySubscribed', 'subscribed'])
    expect(requests.every((r) => r.podcastId === podcasts[0].id)).toBe(true)
    expect(data.episodesOf(podcasts[0].id)).toHaveLength(2)
  }
})

it('never fetches unowned or ambiguously owned pending requests, or a retry pointing at another library', async () => {
  const http = fakeHttp({ [paid]: fixture('show.xml') })
  const { data, subscribeAndIngest, runBackground } = feedHandlers()
  const b = await subscribeAndIngest(paid, second)
  const before = data.episodesOf(b.podcastId!)
  await data.store.createSubscribeRequest(paid, '')
  await data.store.createSubscribeRequest(paid, first + '::' + second)
  const retry = await data.store.createSubscribeRequest(paid, first)
  await data.store.settleSubscribeRequest(retry.id, { status: 'subscribed', podcastId: b.podcastId })
  await runBackground()
  expect(http.requested).toEqual([paid])
  expect(data.podcasts()).toMatchObject([{ listenerId: second }])
  expect(data.episodesOf(b.podcastId!)).toEqual(before)
})

it('checks membership anew for each search and cached chart without sharing badges', async () => {
  fakeHttp({
    [shared]: fixture('show.xml'),
    'https://itunes.apple.com/search?media=podcast&entity=podcast&limit=25&term=rome': fixture('itunes-search.json'),
    'https://itunes.apple.com/us/rss/toppodcasts/limit=50/json': fixture('itunes-chart.json'),
    'https://itunes.apple.com/lookup?id=261654474%2C1111111111%2C2222222222%2C3333333333%2C4444444444': fixture('itunes-lookup.json'),
  })
  const { subscribeAndIngest, search, top } = feedHandlers()
  async function badges(listenerId: string) {
    const results = await Promise.all([search('rome', listenerId), top(undefined, listenerId)])
    return results.map(({ podcasts }) => podcasts[0].podcastId)
  }
  const a = await subscribeAndIngest(shared, first)
  expect(await badges(first)).toEqual([a.podcastId, a.podcastId])
  expect(await badges(second)).toEqual([null, null])
  const b = await subscribeAndIngest(shared, second)
  expect(await badges(second)).toEqual([b.podcastId, b.podcastId])
  expect(await badges(first)).toEqual([a.podcastId, a.podcastId])
})

it('allows only the creating listener to rename or remove a category', async () => {
  const { editCategory, data } = feedHandlers()
  const a = await editCategory({ name: 'News' }, first)
  const b = await editCategory({ name: 'News' }, second)
  expect(a.id).not.toBe(b.id)
  await expect(editCategory({ categoryId: b.id, name: 'Other' }, first)).rejects.toThrow()
  await expect(editCategory({ categoryId: a.id }, second)).rejects.toThrow()
  expect(await data.store.getCategory(a.id)).toMatchObject({ listenerId: first, name: 'News' })
  expect(await data.store.getCategory(b.id)).toMatchObject({ listenerId: second, name: 'News' })
  await editCategory({ categoryId: a.id, name: 'Local' }, first)
  await editCategory({ categoryId: b.id }, second)
  expect(await data.store.getCategory(a.id)).toMatchObject({ listenerId: first, name: 'Local' })
  expect(await data.store.getCategory(b.id)).toBeNull()
})

it('checks both the podcast and category before changing placement, and keeps favorites independent', async () => {
  fakeHttp({ [shared]: fixture('show.xml') })
  const { editCategory, organizePodcast, data, subscribeAndIngest } = feedHandlers()
  const a = (await subscribeAndIngest(shared, first)).podcastId!
  const b = (await subscribeAndIngest(shared, second)).podcastId!
  const news = await editCategory({ name: 'News' }, first)
  const unchanged = data.podcast(b)
  await organizePodcast({ podcastId: a, categoryId: news.id, libraryOrder: 3 }, first)
  await organizePodcast({ podcastId: a, favoriteOrder: 1.5 }, first)
  expect(data.podcast(a)).toMatchObject({ listenerId: first, categoryId: news.id, libraryOrder: 3, favoriteOrder: 1.5 })
  expect(data.podcast(b)).toEqual(unchanged)
  const placed = data.podcast(a)
  await expect(organizePodcast({ podcastId: b, categoryId: news.id }, second)).rejects.toThrow()
  await expect(organizePodcast({ podcastId: a, favoriteOrder: null }, second)).rejects.toThrow()
  await expect(organizePodcast({ podcastId: b, libraryOrder: 8 }, first)).rejects.toThrow()
  expect(data.podcast(a)).toEqual(placed)
  expect(data.podcast(b)).toEqual(unchanged)
  await organizePodcast({ podcastId: b, favoriteOrder: 9 }, second)
  await organizePodcast({ podcastId: a, categoryId: null, libraryOrder: null }, first)
  expect(data.podcast(a)).toMatchObject({ categoryId: null, libraryOrder: null, favoriteOrder: 1.5 })
  expect(data.podcast(b)).toMatchObject({ listenerId: second, favoriteOrder: 9 })
})

it('rejects missing or conflicting identities and ignores a caller-supplied listener ID', async () => {
  const { data } = feedHandlers()
  const subscribe = createSubscribeHandler({ store: data.store })
  const args = { feedUrl: paid, listenerId: first }
  await expect(subscribe({ arguments: args })).rejects.toThrow()
  await expect(subscribe({ identity: { sub: first, claims: { sub: second } }, arguments: args })).rejects.toThrow()
  expect(data.takeStreamEvent().Records).toHaveLength(0)
  const request = await subscribe({ identity: { sub: second, claims: { sub: second } }, arguments: args })
  expect(data.request(request.requestId!)?.listenerId).toBe(second)
})

it('keeps legacy podcasts untouched and out of the libraries read by feed jobs', async () => {
  fakeHttp({ [shared]: fixture('show.xml') })
  const { subscribeAndIngest, data, refreshAll } = feedHandlers()
  const a = await subscribeAndIngest(shared, first)
  const legacy = { ...data.podcast(a.podcastId!)!, id: 'legacy', listenerId: '', feedUrl: paid }
  await data.store.createPodcast(legacy)
  const http = fakeHttp({ [shared]: fixture('show.xml'), [paid]: fixture('messy.xml') })
  await refreshAll()
  expect(http.requested).toEqual([shared])
  expect(data.podcast('legacy')).toEqual(legacy)
  expect(data.episodesOf('legacy')).toEqual([])
  expect((await subscribeAndIngest(paid, second)).status).toBe('subscribed')
  expect(data.podcast('legacy')).toEqual(legacy)
})
