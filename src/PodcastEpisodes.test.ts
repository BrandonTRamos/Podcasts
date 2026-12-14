import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'
import { withLocalCopy } from './localCopy'
import type { Episode, Observer } from './services'
import { FakeDevice } from './test/fakes'
import { first, second, third } from './test/shows'

// Library reopens must never replace the saved list with a page or a live event alone.
const api = vi.hoisted(() => ({
  graphql: vi.fn(),
  models: {
    Episode: { onCreate: vi.fn(), onUpdate: vi.fn(), onDelete: vi.fn(), listEpisodesByDate: vi.fn() },
    SubscribeRequest: { onUpdate: vi.fn(), get: vi.fn() },
  },
}))
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ ...api }) }))
vi.mock('aws-amplify', () => ({ Amplify: { getConfig: () => ({ API: { GraphQL: { endpoint: 'https://data.example.com/graphql' } } }) } }))
vi.mock('aws-amplify/auth', () => ({ fetchAuthSession: async () => ({
  tokens: { accessToken: { payload: { sub: 'example-user' }, toString: () => 'fake-access' } },
}) }))
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
    const result = await api.graphql(JSON.parse(String(request.body)))
    return Response.json(result)
  })
})
afterEach(() => vi.unstubAllGlobals())

const podcastId = 'example'
const one = { ...first, id: 'example:1', podcastId }
const two = { ...second, id: 'example:2', podcastId }
const three = { ...third, id: 'example:3', podcastId }
const page = (items: typeof one[], nextToken: string | null = null) => ({
  data: { getPodcast: { episodes: { items, nextToken } } },
})

function library() {
  const device = new FakeDevice()
  const data = withLocalCopy(amplifyServices(undefined, { owner: 'example-user', current: () => true }).data, device)
  function stream(method: typeof api.models.Episode.onCreate) {
    let listener: Observer<typeof one | null>
    const unsubscribe = vi.fn()
    method.mockReturnValue({ subscribe(observer: typeof listener) {
      listener = observer
      return { unsubscribe }
    } })
    return { send: (record: typeof one | null) => listener.next(record), unsubscribe }
  }
  const { onCreate, onUpdate, onDelete } = api.models.Episode
  const open = () => {
    const seen: string[][] = []
    const error = vi.fn()
    const stop = data.observeEpisodes(podcastId, {
      next: (rows: Episode[]) => seen.push(rows.map(row => row.title).sort()), error,
    })
    return { seen, stop, error }
  }
  const saved = () => JSON.parse(device.storage.get(`copy:episodes:${podcastId}`) ?? 'null') as Episode[] | null
  return { open, saved, create: stream(onCreate), update: stream(onUpdate), remove: stream(onDelete) }
}

it('queries only this podcast’s metadata and delivers the first visit after the last token', async () => {
  const { open, saved } = library()
  api.graphql.mockResolvedValueOnce(page([one], 'more')).mockResolvedValueOnce(page([two]))
  const visit = open()
  await vi.waitFor(() => expect(visit.seen).toEqual([[one.title, two.title]]))
  expect(saved()?.map(row => row.id)).toEqual([one.id, two.id])
  expect(api.graphql.mock.calls.map(([request]) => request.variables)).toEqual([
    { id: podcastId, nextToken: null }, { id: podcastId, nextToken: 'more' },
  ])
  const query = `query PodcastEpisodes($id: ID!, $nextToken: String) {
    getPodcast(id: $id) {
      episodes(limit: 1000, nextToken: $nextToken) {
        items { id podcastId title publishedAt durationSeconds enclosureUrl transcriptKind }
        nextToken
      }
    }
  }`
  for (const [request] of api.graphql.mock.calls) {
    expect(request.query.replace(/\s+/g, ' ').trim()).toBe(query.replace(/\s+/g, ' '))
  }
  visit.stop()
})

it('keeps the complete copy through Back, a late reply and a failed reopen until an authoritative deletion', async () => {
  const { open, saved } = library()
  api.graphql.mockResolvedValueOnce(page([one, two]))
  const initial = open()
  await vi.waitFor(() => expect(saved()).toHaveLength(2))
  initial.stop()
  const complete = saved()
  let finish!: (result: ReturnType<typeof page>) => void
  api.graphql.mockResolvedValueOnce(page([one], 'more')).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const interrupted = open()
  await vi.waitFor(() => expect(api.graphql).toHaveBeenCalledTimes(3))
  expect(interrupted.seen).toEqual([[one.title, two.title]])
  expect(saved()).toEqual(complete)
  interrupted.stop()
  finish(page([three]))
  api.graphql.mockResolvedValueOnce(page([one], 'more')).mockRejectedValueOnce(new Error('Offline'))
  const failed = open()
  await vi.waitFor(() => expect(api.graphql).toHaveBeenCalledTimes(5))
  expect(failed.seen).toEqual([[one.title, two.title]])
  expect(failed.error).not.toHaveBeenCalled()
  expect(saved()).toEqual(complete)
  failed.stop()
  api.graphql.mockResolvedValueOnce(page([two]))
  const fresh = open()
  await vi.waitFor(() => expect(fresh.seen).toEqual([[one.title, two.title], [two.title]]))
  expect(saved()?.map(row => row.id)).toEqual([two.id])
  fresh.stop()
})

it('merges live changes over stale pages and continues observing just this show until Back', async () => {
  const { open, create, update, remove, saved } = library()
  api.graphql.mockResolvedValueOnce(page([one], 'more')).mockImplementationOnce(async () => {
    create.send(three)
    remove.send(two)
    update.send({ ...one, title: 'Corrected' })
    return page([two, three])
  })
  const visit = open()
  await vi.waitFor(() => expect(visit.seen).toEqual([['Corrected', three.title]]))
  const { onCreate, onUpdate, onDelete } = api.models.Episode
  for (const method of [onCreate, onUpdate, onDelete]) {
    expect(method).toHaveBeenCalledWith(expect.objectContaining({ filter: { podcastId: { eq: podcastId } } }))
  }
  for (const stream of [create, update, remove]) stream.send(null)
  create.send({ ...two, podcastId: 'elsewhere' })
  expect(visit.seen).toHaveLength(1)
  create.send(two)
  update.send({ ...two, title: 'Revised' })
  remove.send(three)
  expect(visit.seen.at(-1)).toEqual(['Corrected', 'Revised'])
  expect(saved()?.map(row => row.title).sort()).toEqual(['Corrected', 'Revised'])
  visit.stop()
  for (const stream of [create, update, remove]) expect(stream.unsubscribe).toHaveBeenCalledOnce()
})

it('uses the bound Latest partition and fills a deleted place even when the date index still contains that episode', async () => {
  const episodes = Array.from({ length: 51 }, (_, index) => ({
    ...one, id: `example:${index}`, publishedAt: new Date(Date.UTC(2026, 10, 20 - index)).toISOString(),
  }))
  const list = api.models.Episode.listEpisodesByDate.mockResolvedValueOnce({ data: episodes.slice(0, 50) })
    .mockResolvedValueOnce({ data: episodes.slice(0, 50), nextToken: 'more' })
    .mockResolvedValueOnce({ data: episodes.slice(50) })
  const { remove } = library()
  const observer = { next: vi.fn(), error: vi.fn() }
  const stop = amplifyServices(undefined, { owner: 'example-user', current: () => true }).data.observeLatestEpisodes(observer)
  try {
    await vi.waitFor(() => expect(observer.next).toHaveBeenCalledOnce())
    expect(list.mock.calls[0][0]).toEqual({ listing: 'example-user' })
    remove.send(episodes[0])
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(3))
    expect(observer.next.mock.calls.at(-1)![0].map((row: Episode) => row.id)).toEqual(episodes.slice(1).map(row => row.id))
  } finally {
    stop()
  }
})

it('recovers a settled subscribe before live updates start but never reports a different attempt in the same slot', async () => {
  const data = amplifyServices(undefined, { owner: 'example-user', current: () => true }).data
  const requests = api.models.SubscribeRequest
  const id = 'a'.repeat(64)
  const attempt = crypto.randomUUID()
  requests.onUpdate.mockReturnValue({ subscribe: () => ({ unsubscribe: vi.fn() }) })
  requests.get.mockResolvedValue({ data: { id, attempt, status: 'subscribed', podcastId } })
  const observer = { next: vi.fn(), error: vi.fn() }
  const stop = data.observeSubscribeRequest(`${id}:${attempt}`, observer)
  await vi.waitFor(() => expect(observer.next).toHaveBeenCalledWith({ status: 'subscribed', podcastId }))
  stop()
  const stale = data.observeSubscribeRequest(`${id}:${crypto.randomUUID()}`, observer)
  await vi.waitFor(() => expect(observer.error).toHaveBeenCalledOnce())
  expect(observer.next).toHaveBeenCalledOnce()
  expect(requests.get.mock.calls[0][0]).toEqual({ id })
  stale()
})

// The same abandoned-job deadline applies to a manual subscription, not just an OPML worker.
it('ends an unanswered subscription even when the status read never returns', async () => {
  const data = amplifyServices(undefined, { owner: 'example-user', current: () => true }).data
  api.models.SubscribeRequest.onUpdate.mockReturnValue({ subscribe: () => ({ unsubscribe: vi.fn() }) })
  api.models.SubscribeRequest.get.mockReturnValue(new Promise(() => {}))
  const observer = { next: vi.fn(), error: vi.fn() }
  vi.useFakeTimers()
  const stop = data.observeSubscribeRequest(`${'a'.repeat(64)}:${crypto.randomUUID()}`, observer)
  try {
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(observer.error).toHaveBeenCalledOnce()
    expect(observer.next).not.toHaveBeenCalled()
  } finally {
    stop()
    vi.useRealTimers()
  }
})
