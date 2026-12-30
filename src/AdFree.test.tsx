import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import type { DataApi, AdRemovalJobs } from './services'
import { App } from './App'
import { adFreeStatus, usePreparedEpisodes } from './preparedEpisodes'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download } from './test/nativePlayback'
import { first, second, show, owner } from './test/shows'
import { chooseAction, episodeRow, openActions, openExampleShow, openShowNotes, pull, setIphoneVisibility } from './test/ui'

afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'visibilityState')
})

const ready = (id: string) => new Map([[id, Math.floor(Date.now() / 1000) + 3600]])

async function phone(allowed = true, read = vi.fn(async () => ready('first')),
  removal: Pick<DataApi, 'requestAdRemoval' | 'adRemovalJobs'> = {}) {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const data = fakeDataApi()
  const podcast = data.seedPodcast('https://example.com/feed', show)
  data.ingest(podcast, [{ ...first, id: 'first' }, { ...second, id: 'second' }])
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const eligible = vi.fn(async () => allowed)
  const launch = () => render(<App services={fakeIphoneServices({
    auth: { ...auth, refreshPreparedAccess: eligible },
    data: { ...data, preparedEpisodes: read, ...removal },
    native, device,
  })} />)
  const { unmount } = launch()
  const user = userEvent.setup()
  await screen.findByRole('list', { name: 'Latest episodes' })
  return { device, native, data, podcast, user, read, eligible, launch, unmount }
}

it('shows the same online result on Latest, the show, Queue and show notes without looking up rows separately', async () => {
  const { user, read, device } = await phone()
  const latest = within(screen.getByRole('list', { name: 'Latest episodes' }))
  expect(await latest.findByText('Ad-free ready')).toBeVisible()
  expect(latest.getAllByText(/Ad-free/)).toHaveLength(1)
  await openExampleShow(user)
  expect(within(episodeRow(first.title)).getByText('Ad-free ready')).toBeVisible()
  expect(within(episodeRow(second.title)).queryByText(/Ad-free/)).toBeNull()
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  await user.click(screen.getByRole('button', { name: 'Queue' }))
  const queue = await screen.findByRole('list', { name: 'Queued episodes' })
  expect(within(queue).getByText('Ad-free ready')).toBeVisible()
  await openShowNotes(user, queue)
  expect(await screen.findByText('Ad-free ready')).toBeVisible()
  expect(read).toHaveBeenCalledTimes(1)
  for (const key of device.storage.keys()) {
    expect(device.storage.get(key)).not.toMatch(/adFree|preparedEpisodes|Ad-free/)
  }
})

it('distinguishes an unchanged download from an ad-free file and updates matching-size receipts offline', async () => {
  const app = await phone()
  const { user, native, device, read } = app
  await openExampleShow(user)
  await download(app, first.title, episodeRow(first.title))
  expect(within(episodeRow(first.title)).getByText('Ad-free online')).toBeVisible()
  await chooseAction(user, episodeRow(first.title), 'Add to queue')
  await user.click(screen.getByRole('button', { name: 'Queue' }))
  const queue = within(await screen.findByRole('list', { name: 'Queued episodes' }))
  act(() => device.goOffline())
  expect(queue.queryByText(/Ad-free/)).toBeNull()
  act(() => native.downloads.finish(first.title, 1000, true))
  expect(queue.getByText('Ad-free')).toBeVisible()
  act(() => native.downloads.finish(first.title, 1000))
  expect(queue.queryByText(/Ad-free/)).toBeNull()
  act(() => native.downloads.finish(first.title, 1000, true))
  await user.click(screen.getByRole('button', { name: 'Downloads' }))
  expect(await screen.findByText('Ad-free')).toBeVisible()
  app.unmount()
  app.launch()
  await openExampleShow(user)
  expect(within(episodeRow(first.title)).getByText('Ad-free')).toBeVisible()
  expect(read).toHaveBeenCalledTimes(1)
  act(() => native.downloads.lose(first.title))
  expect(within(episodeRow(first.title)).queryByText(/Ad-free/)).toBeNull()
})

it('refreshes on pull and foreground, and keeps local verification independent of a failed cloud read or setting', async () => {
  const app = await phone()
  const { user, native, read, eligible } = app
  expect(await screen.findByText('Ad-free ready')).toBeVisible()
  read.mockResolvedValueOnce(ready('second'))
  await pull(300)
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  await openExampleShow(user)
  expect(within(episodeRow(first.title)).queryByText(/Ad-free/)).toBeNull()
  expect(within(episodeRow(second.title)).getByText('Ad-free ready')).toBeVisible()
  await download(app, first.title, episodeRow(first.title))
  act(() => native.downloads.finish(first.title, 1000, true))
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await user.click(screen.getByRole('switch', { name: 'Automatically skip ads' }))
  await openExampleShow(user)
  expect(within(episodeRow(second.title)).getByText('Ad-free ready')).toBeVisible()
  await setIphoneVisibility(app, 'hidden')
  read.mockRejectedValueOnce(new Error('unavailable'))
  await setIphoneVisibility(app, 'visible')
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3))
  expect(within(episodeRow(second.title)).queryByText(/Ad-free/)).toBeNull()
  expect(within(episodeRow(first.title)).getByText('Ad-free')).toBeVisible()
  eligible.mockResolvedValue(false)
  await act(async () => app.device.goOnline())
  expect(screen.queryByText(/Ad-free/)).toBeNull()
})

it('never requests the index or marks even a native file for an ineligible account', async () => {
  const app = await phone(false)
  await openExampleShow(app.user)
  await download(app, first.title, episodeRow(first.title))
  act(() => app.native.downloads.finish(first.title, 1000, true))
  expect(app.read).not.toHaveBeenCalled()
  expect(screen.queryByText(/Ad-free/)).toBeNull()
})

it('uses current approval if storage is full and clears cloud markers if a later approval check fails', async () => {
  const { device, read, eligible } = await phone()
  await screen.findByText('Ad-free ready')
  device.storage.full = true
  read.mockResolvedValueOnce(ready('second'))
  vi.useFakeTimers()
  await pull(300)
  expect(read).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Ad-free ready').closest('li')).toHaveTextContent(second.title)
  device.storage.full = false
  // Flush the spinner's minimum duration and the effect that re-enables
  // the gesture listener together before starting the next pull.
  expect(screen.getByText('Refreshing…')).toBeInTheDocument()
  await act(() => vi.advanceTimersByTimeAsync(600))
  expect(screen.queryByText('Refreshing…')).toBeNull()
  vi.useRealTimers()
  eligible.mockRejectedValueOnce(new Error('Unavailable'))
  await pull(300)
  await waitFor(() => expect(eligible).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(screen.queryByText(/Ad-free/)).toBeNull())
  expect(read).toHaveBeenCalledTimes(2)
})

it('coalesces a burst of live releases into one library refresh', async () => {
  const { data, podcast, read } = await phone()
  await screen.findByText('Ad-free ready')
  read.mockResolvedValueOnce(ready('new'))
  vi.useFakeTimers()
  act(() => {
    data.ingest(podcast, [{ ...first, id: 'new', title: 'Just published' }])
    data.ingest(podcast, [{ ...second, id: 'another', title: 'Just published too' }])
  })
  await act(() => vi.advanceTimersByTimeAsync(1_999))
  expect(read).toHaveBeenCalledTimes(1)
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(read).toHaveBeenCalledTimes(2)
  const marked = screen.getByText('Ad-free ready').closest('li')!
  expect(marked).toHaveTextContent('Just published')
  expect(marked).not.toHaveTextContent('Just published too')
})

it('keeps the marker snapshot stable on an unchanged poll and updates a renewed expiry', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') })
  const expires = Date.now() / 1000 + 3600
  const read = vi.fn(async () => new Map([['a', expires]]))
  const { result } = renderHook(() => usePreparedEpisodes(read, 1))
  await act(() => vi.advanceTimersByTimeAsync(0))
  const before = result.current
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(read).toHaveBeenCalledTimes(2)
  expect(result.current).toBe(before)
  read.mockResolvedValueOnce(new Map([['a', expires + 60]]))
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(result.current.ready.get('a')).toBe(expires + 60)
})

it('drops expired cloud markers locally, keeps verified copies and polls only while visible', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') })
  const read = vi.fn(async () => ready('b')).mockResolvedValueOnce(new Map([['a', Date.now() / 1000 + 2]]))
  const { result } = renderHook(() => usePreparedEpisodes(read, 1))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(result.current.ready.has('a')).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(result.current.ready.size).toBe(0)
  expect(adFreeStatus(result.current, 'a', { status: 'downloaded', bytes: 100, adFree: true })).toBe('downloaded')
  expect(read).toHaveBeenCalledTimes(1)
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(read).toHaveBeenCalledTimes(1)
  Reflect.deleteProperty(document, 'visibilityState')
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(read).toHaveBeenCalledTimes(2)
  expect(result.current.ready.has('b')).toBe(true)
})

it('keeps the library usable while a read is pending and rejects its result after gate revocation', async () => {
  let complete!: (result: Map<string, number>) => void
  const read = vi.fn(() => new Promise<Map<string, number>>(resolve => { complete = resolve }))
  const app = await phone(true, read)
  await openExampleShow(app.user)
  expect(read).toHaveBeenCalledTimes(1)
  expect(episodeRow(first.title)).toBeVisible()
  app.eligible.mockResolvedValue(false)
  await act(async () => app.device.goOnline())
  expect(app.native.audio.automaticAdSkipping).toBe(false)
  await act(async () => complete(ready('first')))
  expect(screen.queryByText(/Ad-free/)).toBeNull()
})

it('clears a stale cloud result after a timeout and ignores a reply arriving after the next poll', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-26T12:00:00Z') })
  let late!: (value: Map<string, number>) => void
  const read = vi.fn(async () => ready('new'))
    .mockResolvedValueOnce(ready('a'))
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve }))
  const { result } = renderHook(() => usePreparedEpisodes(read, 1))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(result.current.ready.has('a')).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(read).toHaveBeenCalledTimes(2)
  await act(() => vi.advanceTimersByTimeAsync(19_999))
  expect(result.current.ready.has('a')).toBe(true)
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(result.current.ready.size).toBe(0)
  await act(() => vi.advanceTimersByTimeAsync(280_000))
  expect(result.current.ready.has('new')).toBe(true)
  await act(async () => late(ready('old')))
  expect([...result.current.ready.keys()]).toEqual(['new'])
})

function removalApi() {
  const jobs = new Map<string, 'queued' | 'processing'>()
  const adRemovalJobs = vi.fn(async (): Promise<AdRemovalJobs> => ({ active: true, jobs: new Map(jobs) }))
  const requestAdRemoval = vi.fn(async (id: string) => {
    jobs.set(id, 'queued')
    return 'queued' as const
  })
  return { jobs, adRemovalJobs, requestAdRemoval }
}

it('requests one episode and updates its marker through the queue, active processing and verified publication', async () => {
  const api = removalApi()
  const read = vi.fn(async () => ready('first'))
  const { user, device } = await phone(true, read, api)
  await openExampleShow(user)
  await openActions(user, episodeRow(first.title))
  expect(screen.queryByRole('button', { name: 'Remove ads' })).toBeNull()
  await user.keyboard('{Escape}')
  await chooseAction(user, episodeRow(second.title), 'Remove ads')
  expect(api.requestAdRemoval).toHaveBeenCalledTimes(1)
  expect(api.requestAdRemoval.mock.calls[0][0]).toBe('second')
  expect(await within(episodeRow(second.title)).findByText('Ad removal queued')).toBeVisible()
  await openShowNotes(user, episodeRow(second.title))
  expect(await screen.findByText('Ad removal queued')).toBeVisible()
  await openActions(user, screen.getByRole('main'))
  expect(screen.queryByRole('button', { name: 'Remove ads' })).toBeNull()
  await user.keyboard('{Escape}')
  api.jobs.set('second', 'processing')
  await act(async () => device.goOnline())
  expect(screen.getByText('Processing ads…')).toBeVisible()
  api.jobs.clear()
  read.mockResolvedValue(ready('second'))
  await act(async () => device.goOnline())
  expect(screen.getByText('Ad-free ready')).toBeVisible()
  expect(screen.queryByText('Processing ads…')).toBeNull()
})

it.each([false, true])('requires fresh online approval to offer ad removal (eligible %s)', async allowed => {
  const api = removalApi()
  const { user, device } = await phone(allowed, undefined, api)
  await openExampleShow(user)
  if (allowed) act(() => device.goOffline())
  await openActions(user, episodeRow(second.title))
  expect(screen.queryByRole('button', { name: 'Remove ads' })).toBeNull()
  expect(api.adRemovalJobs).toHaveBeenCalledTimes(Number(allowed))
  expect(api.requestAdRemoval).not.toHaveBeenCalled()
})

it('recovers live work on launch and never marks a failed job ready', async () => {
  const api = removalApi()
  api.jobs.set('second', 'processing')
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  const { user } = await phone(true, undefined, api)
  await openExampleShow(user)
  expect(await within(episodeRow(second.title)).findByText('Processing ads…')).toBeVisible()
  api.jobs.clear()
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(await within(episodeRow(second.title)).findByText('Ad removal failed')).toBeVisible()
  await chooseAction(user, episodeRow(second.title), 'Retry ad removal')
  expect(await within(episodeRow(second.title)).findByText('Ad removal queued')).toBeVisible()
})

it('polls active work while visible, then returns to the normal refresh interval', async () => {
  vi.useFakeTimers()
  const api = removalApi()
  api.jobs.set('second', 'queued')
  const read = vi.fn(async () => ready('first'))
  const { result } = renderHook(() => usePreparedEpisodes(read, 1, api))
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(result.current.jobs?.get('second')).toBe('queued')
  api.jobs.set('second', 'processing')
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(result.current.jobs?.get('second')).toBe('processing')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(read).toHaveBeenCalledTimes(2)
  Reflect.deleteProperty(document, 'visibilityState')
  api.jobs.clear()
  read.mockResolvedValue(ready('second'))
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(result.current.ready.has('second')).toBe(true)
  expect(result.current.jobs?.size).toBe(0)
  await act(() => vi.advanceTimersByTimeAsync(30_000))
  expect(read).toHaveBeenCalledTimes(3)
})

it('does not lose a request to an older poll or a renewal, and ignores replies after revocation', async () => {
  vi.useFakeTimers()
  const api = removalApi()
  const read = vi.fn(async () => ready('first'))
  const { result, rerender } = renderHook((approval: number) => usePreparedEpisodes(read, approval, api), { initialProps: 1 })
  await act(() => vi.advanceTimersByTimeAsync(0))
  let poll!: (value: AdRemovalJobs) => void
  api.adRemovalJobs.mockReturnValueOnce(new Promise(resolve => { poll = resolve }))
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  let accepted!: (value: 'queued') => void
  api.requestAdRemoval.mockReturnValueOnce(new Promise(resolve => { accepted = resolve }))
  act(() => {
    result.current.request!('second')
    result.current.request!('second')
  })
  expect(api.requestAdRemoval).toHaveBeenCalledTimes(1)
  await act(async () => poll({ active: true, jobs: new Map() }))
  expect(result.current.jobs?.get('second')).toBe('requesting')
  rerender(2)
  await act(async () => accepted('queued'))
  expect(result.current.jobs?.get('second')).toBe('queued')
  let late!: (value: AdRemovalJobs) => void
  api.adRemovalJobs.mockReturnValueOnce(new Promise(resolve => { late = resolve }))
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  rerender(0)
  await act(async () => late({ active: true, jobs: new Map([['second', 'processing']]) }))
  expect(result.current.jobs?.size).toBe(0)
  expect(result.current.request).toBeUndefined()
})

it('a slow job lookup cannot erase a ready recording or replace a later answer', async () => {
  vi.useFakeTimers()
  const api = removalApi()
  const read = vi.fn(async () => ready('first'))
  const { result } = renderHook(() => usePreparedEpisodes(read, 1, api))
  await act(() => vi.advanceTimersByTimeAsync(0))
  let reply!: (value: AdRemovalJobs) => void
  api.adRemovalJobs.mockReturnValueOnce(new Promise(resolve => { reply = resolve }))
  await act(() => vi.advanceTimersByTimeAsync(305_000))
  expect(read).toHaveBeenCalledTimes(2)
  expect(result.current.ready.has('first')).toBe(true)
  await act(async () => reply({ active: true, jobs: new Map([['second', 'queued']]) }))
  expect(result.current.jobs?.size).toBe(0)
})

it('distinguishes a retained recording from a rejected feed and never claims an unverified edit', async () => {
  vi.useFakeTimers()
  const api = { ...removalApi(), requestAdRemoval: async () => 'existing' as const }
  const read = vi.fn(async () => ready('first'))
  const { result } = renderHook(() => usePreparedEpisodes(read, 1, api))
  await act(() => vi.advanceTimersByTimeAsync(0))
  await act(async () => result.current.request!('second'))
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(adFreeStatus(result.current, 'second', { status: 'none' })).toBe('existing')
  expect(result.current.ready.has('second')).toBe(false)
})
