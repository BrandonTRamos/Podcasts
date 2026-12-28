import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'
import { App } from './App'
import { createListeningStore } from './listening'
import { withLocalCopy } from './localCopy'
import type { Observer, SavedEpisodeState } from './services'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { first, owner } from './test/shows'
import { setIphoneVisibility } from './test/ui'

const api = vi.hoisted(() => ({
  session: vi.fn(),
  graphql: vi.fn(),
  states: { list: vi.fn(), onCreate: vi.fn(), onUpdate: vi.fn(), onDelete: vi.fn() },
  get: vi.fn(),
}))
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ graphql: api.graphql, models: { EpisodeState: api.states, Episode: { get: api.get } } }) }))
vi.mock('aws-amplify/auth', () => ({ fetchAuthSession: api.session }))

const row = (podcastId: string, positionSeconds = 600, updatedAt = '2026-11-01T00:00:00.000Z') =>
  ({ id: 'ep-' + podcastId, podcastId, positionSeconds, played: false, updatedAt })
type Record = ReturnType<typeof row> & { queueOrder?: number | null }
type Page = { data: Record[]; nextToken?: string | null }

const { list, onCreate, onUpdate, onDelete } = api.states
function events(start: typeof onCreate) {
  const connections: (Observer<Record> & { unsubscribe: () => void })[] = []
  start.mockImplementation(() => ({
    subscribe(observer: Observer<Record>) {
      const unsubscribe = vi.fn()
      connections.push({ ...observer, unsubscribe })
      return { unsubscribe }
    },
  }))
  return connections
}

function hold() {
  let finish!: (page: Page) => void
  const response = new Promise<Page>(resolve => { finish = resolve })
  return { response, finish }
}

const subject = 'fake-' + owner.email
beforeEach(() => {
  vi.resetAllMocks()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: subject }, toString: () => 'test-only' } } })
  for (const start of [onCreate, onUpdate, onDelete]) events(start)
  list.mockResolvedValue({ data: [] })
})
afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
  vi.useRealTimers()
})

it('shares one set of three subscriptions and one paged listing across forty shows, tabs and a foreground refresh', async () => {
  const data = fakeDataApi()
  const shows = Array.from({ length: 40 }, (_, index) => {
    const id = data.seedPodcast('https://example.test/' + index, { title: 'Show ' + index })
    data.ingest(id, [{ ...first, title: 'Release ' + index, id: 'ep-' + id }])
    return id
  })
  const library = { ...data, openListening: amplifyServices().data.openListening }
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  const native = new FakeNativeBridge()
  await auth.signIn(owner.email, owner.password)
  const updates = events(onUpdate)
  let position = 600
  list.mockImplementation(({ filter, nextToken }) => {
    if (!filter.or) return Promise.resolve({ data: [] })
    return Promise.resolve(nextToken ? { data: [row(shows[0], position)] } : { data: [], nextToken: 'last' })
  })
  const app = render(<App services={fakeIphoneServices({ auth, native, data: library, device })} />)
  const episodes = () => screen.findByRole('list', { name: 'Latest episodes' })
  const reads = () => list.mock.calls.map(([request]) => request).filter(request => request.filter.or)
  expect(await within(await episodes()).findByText('35 min left')).toBeInTheDocument()
  expect(reads()).toHaveLength(2)
  expect(reads()[0]).toMatchObject({ limit: 1000, nextToken: null, authToken: 'test-only' })
  expect(reads()[0].filter.or).toHaveLength(40)
  expect(reads()[1].nextToken).toBe('last')
  for (const start of [onCreate, onUpdate, onDelete]) expect(start).toHaveBeenCalledTimes(1)
  // Drive the handoff clock explicitly. jsdom layout and accessibility
  // queries must not consume the handoff window on a loaded CI runner.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const tap = (name: string) => act(async () => {
    fireEvent.click(screen.getByRole('button', { name }))
    await vi.advanceTimersByTimeAsync(10)
  })
  await tap('Library')
  expect(screen.getByRole('heading', { level: 1, name: 'Library' })).toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(300))
  await tap('Latest')
  await act(() => vi.advanceTimersByTimeAsync(300))
  expect(screen.getByRole('list', { name: 'Latest episodes' })).toBeInTheDocument()
  expect(reads()).toHaveLength(2)
  await setIphoneVisibility({ native }, 'hidden')
  position = 1500
  await setIphoneVisibility({ native }, 'visible')
  expect(screen.getByText('20 min left')).toBeInTheDocument()
  expect(reads()).toHaveLength(4)
  expect(updates[0].unsubscribe).toHaveBeenCalledOnce()
  act(() => updates[0].next(row(shows[0], 1800, '2026-12-01T00:00:00.000Z')))
  expect(screen.getByText('20 min left')).toBeInTheDocument()
  act(() => updates[1].next(row(shows[0], 1200, '2026-12-02T00:00:00.000Z')))
  expect(screen.getByText('25 min left')).toBeInTheDocument()
  app.unmount()
  expect(updates[1].unsubscribe).toHaveBeenCalledOnce()
})

it('restarts the shared subscriptions and all three listings after suspension with In Progress open', async () => {
  const data = fakeDataApi()
  const id = data.seedPodcast('https://example.test/list', { title: 'Show' })
  const entry = row(id)
  data.ingest(id, [{ ...first, id: entry.id }])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const updates = events(onUpdate)
  list.mockImplementation(async ({ filter }) => ({ data: filter.queueOrder ? [] : [entry] }))
  api.get.mockResolvedValue({ data: { ...first, id: entry.id, podcastId: id } })
  const app = render(<App services={fakeIphoneServices({
    auth, native, data: { ...data, openListening: amplifyServices().data.openListening },
  })} />)
  await screen.findByRole('list', { name: 'Latest episodes' })
  fireEvent.click(screen.getByRole('button', { name: 'Library' }))
  fireEvent.click(await screen.findByRole('tab', { name: 'In Progress' }))
  await screen.findByRole('list', { name: 'In progress' })
  expect(updates).toHaveLength(1)
  list.mockClear()
  await setIphoneVisibility({ native }, 'hidden')
  await setIphoneVisibility({ native }, 'visible')
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(3))
  const filters = list.mock.calls.map(([request]) => request.filter)
  expect(filters).toContainEqual({ or: [{ podcastId: { eq: id } }] })
  expect(filters).toContainEqual({ queueOrder: { attributeExists: true } })
  expect(filters).toContainEqual({ played: { eq: false }, positionSeconds: { gt: 0 } })
  expect(updates).toHaveLength(2)
  expect(updates[0].unsubscribe).toHaveBeenCalledOnce()
  act(() => updates[1].next({ ...entry, played: true, updatedAt: '2026-12-20T00:00:00.000Z' }))
  expect(await screen.findByText('Nothing in progress. Episodes you start and don’t finish show here.')).toBeInTheDocument()
  app.unmount()
  expect(updates[1].unsubscribe).toHaveBeenCalledOnce()
})

it('holds live changes until the last page, preserving a rewind and a deletion over stale list rows', async () => {
  const update = events(onUpdate)
  const remove = events(onDelete)
  const device = new FakeDevice()
  const data = withLocalCopy(amplifyServices().data, device)
  const last = hold()
  list.mockResolvedValueOnce({ data: [row('a')], nextToken: 'last' }).mockReturnValueOnce(last.response)
  const observe = (id: string) => {
    const next = vi.fn<(rows: SavedEpisodeState[]) => void>()
    const stop = data.observeEpisodeStates(id, { next, error: vi.fn() })
    return { next, stop }
  }
  const a = observe('a')
  const b = observe('b')
  const c = observe('c')
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2))
  update[0].next(row('a', 15, '2026-11-02T00:00:00.000Z'))
  remove[0].next(row('b'))
  c.stop()
  expect(a.next).not.toHaveBeenCalled()
  expect(b.next).not.toHaveBeenCalled()
  last.finish({ data: [row('b'), row('c'), row('other')] })
  await vi.waitFor(() => expect(a.next).toHaveBeenCalledOnce())
  expect(a.next).toHaveBeenLastCalledWith([expect.objectContaining({ episodeId: 'ep-a', positionSeconds: 15 })])
  expect(b.next).toHaveBeenLastCalledWith([])
  expect(c.next).not.toHaveBeenCalled()
  expect(device.storage.get('copy:states:c')).toBeNull()
  expect(JSON.parse(device.storage.get('copy:states:a')!)).toEqual(a.next.mock.calls[0][0])
  update[0].next(row('a', 800))
  expect(a.next).toHaveBeenCalledTimes(1)
  a.stop()
  expect(update[0].unsubscribe).not.toHaveBeenCalled()
  b.stop()
  expect(update[0].unsubscribe).toHaveBeenCalledOnce()
})

it('bounds groups, skips abandoned reads, and closes unused watches together after switching tabs', async () => {
  vi.useFakeTimers()
  const updates = events(onUpdate)
  const storage = new FakeDevice().storage
  const store = createListeningStore(amplifyServices().data, storage)
  const stopQueue = store.watchQueue()
  const stops = Array.from({ length: 107 }, (_, i) => store.watch(String(i)))
  await vi.advanceTimersByTimeAsync(0)
  expect(list.mock.calls.flatMap(([request]) => request.filter.or?.length ?? [])).toEqual([50, 50, 7])
  expect(updates).toHaveLength(1)
  stops.forEach(stop => stop())
  expect(vi.getTimerCount()).toBe(1)
  const stillOpen = store.watch('3')
  await vi.advanceTimersByTimeAsync(300)
  expect(store.status('2')).toBe('loading')
  expect(store.status('3')).toBe('loaded')
  expect(list).toHaveBeenCalledTimes(4)
  stillOpen()
  stopQueue()
  expect(vi.getTimerCount()).toBe(0)
  expect(updates[0].unsubscribe).toHaveBeenCalledOnce()
  store.watch('discarded')()
  await vi.advanceTimersByTimeAsync(0)
  expect(list).toHaveBeenCalledTimes(4)
})

it('recovers from a failed shared subscription without replacing offline data or accepting a late error', async () => {
  const updates = events(onUpdate)
  const device = new FakeDevice()
  const data = withLocalCopy(amplifyServices().data, device)
  const a = { next: vi.fn(), error: vi.fn() }
  const b = { next: vi.fn(), error: vi.fn() }
  list.mockResolvedValueOnce({ data: [row('a')] })
  const stopA = data.observeEpisodeStates('a', a)
  const stopB = data.observeEpisodeStates('b', b)
  await vi.waitFor(() => expect(a.next).toHaveBeenCalledOnce())
  updates[0].error()
  expect(updates[0].unsubscribe).toHaveBeenCalledOnce()
  expect(a.error).not.toHaveBeenCalled()
  expect(b.error).not.toHaveBeenCalled()
  expect(device.storage.get('copy:states:a')).toContain('ep-a')
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => expect(b.next).toHaveBeenCalledTimes(2))
  updates[0].error()
  updates[1].next(row('a', 20))
  expect(a.next).toHaveBeenLastCalledWith([expect.objectContaining({ positionSeconds: 20 })])
  expect(b.next).toHaveBeenCalledTimes(2)
  stopA()
  stopB()
})

it('keeps libraries separate and stops pagination when the original session ends', async () => {
  const updates = events(onUpdate)
  const data = amplifyServices().data
  let valid = true
  const first = data.openListening!(() => valid)
  const second = data.openListening!(() => true)
  const next = vi.fn()
  const error = vi.fn()
  const old = hold()
  list.mockReturnValueOnce(old.response)
  const stop = first.observeEpisodeStates('a', { next, error })
  await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1))
  valid = false
  old.finish({ data: [row('a')], nextToken: 'no' })
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce())
  expect(next).not.toHaveBeenCalled()
  expect(list).toHaveBeenCalledTimes(1)
  stop()
  const fresh = second.observeEpisodeStates('a', { next, error })
  await vi.waitFor(() => expect(next).toHaveBeenCalledWith([]))
  updates[0].next(row('a'))
  expect(next).toHaveBeenCalledTimes(1)
  fresh()
})

it('shares an in-flight episode lookup across the queue and In Progress and sees an episode leave both', async () => {
  const states = events(onUpdate)
  const data = amplifyServices().data
  const next = vi.fn()
  const played = vi.fn()
  const entry = { ...row('a'), queueOrder: 1 }
  list.mockResolvedValue({ data: [entry] })
  api.get.mockResolvedValue({ data: { ...first, id: entry.id, podcastId: entry.podcastId } })
  const stopQueue = data.observeQueue({ next, error: vi.fn() })
  const stopInProgress = data.observeInProgress({ next: played, error: vi.fn() })
  await vi.waitFor(() => expect(played).toHaveBeenCalledTimes(1))
  expect(next.mock.calls[0][0].entries).toHaveLength(1)
  expect(api.get).toHaveBeenCalledOnce()
  expect(states).toHaveLength(1)
  states[0].next({ ...entry, played: true, queueOrder: null })
  expect(next).toHaveBeenLastCalledWith({ entries: [], asOf: entry.updatedAt })
  expect(played).toHaveBeenLastCalledWith([])
  stopQueue()
  stopInProgress()
})

it('retries In Progress after session renewal interrupts pagination without saving a partial list', async () => {
  const page = hold()
  const device = new FakeDevice()
  let confirmed = true
  const backend = amplifyServices().data
  const data = withLocalCopy({ ...backend, ...backend.openListening!(() => confirmed) }, device, () => confirmed)
  list.mockReturnValueOnce(page.response).mockResolvedValue({ data: [row('a')] })
  api.get.mockResolvedValue({ data: { ...first, id: 'ep-a', podcastId: 'a' } })
  const next = vi.fn()
  const error = vi.fn()
  const stop = data.observeInProgress({ next, error })
  await vi.waitFor(() => expect(list).toHaveBeenCalledOnce())
  confirmed = false
  page.finish({ data: [row('abandoned')], nextToken: 'ignored' })
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce())
  expect(next).not.toHaveBeenCalled()
  expect(list).toHaveBeenCalledOnce()
  confirmed = true
  // The device signals connectivity after the same listener's renewal.
  device.goOffline()
  device.goOnline()
  await vi.waitFor(() => expect(next).toHaveBeenCalledOnce())
  expect(next.mock.calls[0][0]).toMatchObject([{ state: { episodeId: 'ep-a' } }])
  expect(list.mock.calls[1][0].nextToken).toBeNull()
  expect(device.storage.keys()).toEqual([])
  stop()
})

it('loads metadata for forty queued episodes in two phone requests without asking for private feed fields', async () => {
  const data = amplifyServices().data
  const rows = Array.from({ length: 40 }, (_, index) => ({ ...row(String(index)), queueOrder: index }))
  list.mockResolvedValue({ data: rows })
  api.graphql.mockImplementation(async ({ variables }: { variables: { [key: string]: string } }) => ({
    data: Object.fromEntries(Object.values(variables).map((id, i) =>
      [`row${i}`, { ...first, id, podcastId: id.slice(3) }])),
  }))
  const next = vi.fn()
  const stop = data.observeQueue({ next, error: vi.fn() })
  await vi.waitFor(() => expect(next).toHaveBeenCalledOnce())
  expect(api.graphql).toHaveBeenCalledTimes(2)
  expect(api.get).not.toHaveBeenCalled()
  for (const [request] of api.graphql.mock.calls) {
    expect(request.authToken).toBe('test-only')
    expect(request.query).not.toMatch(/guid|showNotes|chaptersUrl|transcriptUrl|listenerId|ep-/)
    expect(request.query.match(/getEpisode\(/g)).toHaveLength(20)
  }
  expect(next.mock.calls[0][0].entries.map(({ episode }: { episode: { id: string } }) => episode.id)).toEqual(rows.map(item => item.id))
  stop()
})
