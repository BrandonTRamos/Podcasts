import { beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'
import { watchNewReleases } from './episodeOrder'
import { withLocalCopy } from './localCopy'
import type { Episode, Observer } from './services'
import { FakeDevice } from './test/fakes'
import { first, second, third } from './test/shows'

// Library reopens must never replace the saved list with a page or a live event alone.
const api = vi.hoisted(() => ({
  graphql: vi.fn(),
  session: vi.fn(),
  queries: { episodeArchive: vi.fn() },
  mutations: { keepEpisode: vi.fn() },
  models: { Podcast: { observeQuery: vi.fn() }, Episode: { onCreate: vi.fn(), onUpdate: vi.fn(), onDelete: vi.fn() } },
}))
vi.mock('aws-amplify/data', () => ({ generateClient: () => api }))
vi.mock('aws-amplify/auth', () => ({ fetchAuthSession: api.session }))
beforeEach(() => vi.resetAllMocks())

const podcastId = 'example'
const one = { ...first, id: 'example:1', podcastId }
const two = { ...second, id: 'example:2', podcastId }
const three = { ...third, id: 'example:3', podcastId }
const page = (items: typeof one[], nextToken: string | null = null) => ({
  data: { getPodcast: { episodes: { items, nextToken } } },
})

function library() {
  const device = new FakeDevice()
  const data = withLocalCopy(amplifyServices().data, device)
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
  return { data, device, open, saved, create: stream(onCreate), update: stream(onUpdate), remove: stream(onDelete) }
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

it('stops pagination when a page arrives after the listener has left the podcast', async () => {
  const { open, saved } = library()
  let finish!: (result: ReturnType<typeof page>) => void
  const pending = new Promise<ReturnType<typeof page>>(resolve => { finish = resolve })
  api.graphql.mockReturnValueOnce(pending).mockResolvedValueOnce(page([two]))
  const visit = open()
  expect(api.graphql).toHaveBeenCalledTimes(1)
  visit.stop()
  finish(page([one], 'more'))
  await pending
  expect(api.graphql).toHaveBeenCalledTimes(1)
  expect(visit.seen).toEqual([])
  expect(saved()).toBeNull()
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
  for (const method of Object.values(api.models.Episode)) {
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

it('reads all archive pages with the original credentials and rejects stale or incomplete answers', async () => {
  const { data } = amplifyServices()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'a' }, toString: () => 'token-a' } } })
  const read = () => data.episodeArchive(podcastId, sub => sub === 'a')
  api.queries.episodeArchive.mockResolvedValueOnce({ data: { episodes: [one], token: 'continue' } })
    .mockResolvedValueOnce({ data: { episodes: [two], token: null } })
  expect((await read()).map(e => e.id)).toEqual([one.id, two.id])
  expect(api.queries.episodeArchive).toHaveBeenLastCalledWith({ podcastId, token: 'continue' }, { authToken: 'token-a' })
  api.queries.episodeArchive.mockResolvedValueOnce({ data: { episodes: [one] } })
  await expect(read()).rejects.toThrow()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'b' } } } })
  await expect(read()).rejects.toThrow()
  await expect(data.keepEpisode(podcastId, one.id, { stillSignedIn: sub => sub === 'a' })).rejects.toThrow()
  expect(api.mutations.keepEpisode).not.toHaveBeenCalled()
})

it('stops archive paging as soon as the original listener leaves', async () => {
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'a' }, toString: () => 'token-a' } } })
  let connected = true
  api.queries.episodeArchive.mockImplementationOnce(async () => {
    connected = false
    return { data: { episodes: [one], token: 'more' } }
  }).mockResolvedValueOnce({ data: { episodes: [two], token: null } })
  await expect(amplifyServices().data.episodeArchive(podcastId, () => connected)).rejects.toThrow()
  expect(api.queries.episodeArchive).toHaveBeenCalledTimes(1)
})

it('offers 51 after 50 only once the feed pages behind a live release of 53 are complete', async () => {
  const { create, data, device } = library()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'a' }, toString: () => 'token-a' } } })
  const [end, firstNew, middle, newest] = [50, 51, 52, 53].map(n => ({
    ...one, id: podcastId + ':' + n, title: 'Release ' + n, publishedAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
  }))
  api.graphql.mockResolvedValueOnce(page([end]))
  api.queries.episodeArchive.mockResolvedValueOnce({ data: { episodes: [end], token: null } })
  const seen: string[][] = []
  const stop = watchNewReleases(data, device.storage, podcastId, end.id, following => {
    seen.push(following.map(e => e.title))
  })
  await vi.waitFor(() => expect(seen).toEqual([[]]))
  let complete!: () => void
  api.queries.episodeArchive.mockResolvedValueOnce({ data: { episodes: [newest, middle], token: 'older' } })
    .mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve({ data: { episodes: [middle, firstNew, end], token: null } })
    }))
  create.send(newest)
  await vi.waitFor(() => expect(complete).toBeDefined())
  expect(seen).toEqual([[]])
  complete()
  await vi.waitFor(() => expect(seen.at(-1)).toEqual(['Release 51', 'Release 52', 'Release 53']))
  stop()
})

it('does not combine a newer saved release with a feed snapshot taken before it arrived', async () => {
  const { data, device, create } = library()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'a' }, toString: () => 'token-a' } } })
  api.graphql.mockResolvedValueOnce(page([one]))
  let complete!: () => void
  api.queries.episodeArchive.mockImplementationOnce(() => new Promise(resolve => {
    complete = () => resolve({ data: { episodes: [one], token: null } })
  })).mockResolvedValueOnce({ data: { episodes: [three, two, one], token: null } })
  const seen: string[] = []
  const stop = watchNewReleases(data, device.storage, podcastId, one.id, following => {
    if (following.length) seen.push(following[0].title)
  })
  await vi.waitFor(() => expect(complete).toBeDefined())
  create.send(three)
  complete()
  await vi.waitFor(() => expect(seen).toEqual([two.title]))
  stop()
})

it('only treats a complete subscription list as evidence that a podcast disappeared', () => {
  const { data } = library()
  api.models.Podcast.observeQuery.mockReturnValue({
    subscribe(observer: Observer<{ items: unknown[]; isSynced: boolean }>) {
      observer.next({ items: [], isSynced: false })
      observer.next({ items: [{ id: podcastId, sourceRequestId: 'first' }], isSynced: true })
      observer.next({ items: [], isSynced: true })
      return { unsubscribe() {} }
    },
  })
  const seen: (string | null | undefined)[][] = []
  data.observePodcasts({ next: rows => seen.push(rows.map(row => row.sourceRequestId)), error: vi.fn() })()
  expect(seen).toEqual([['first'], []])
})
