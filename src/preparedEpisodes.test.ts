import { beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'

const api = vi.hoisted(() => ({ session: vi.fn(), queries: { preparedEpisodes: vi.fn(), adRemovalJobs: vi.fn() },
  mutations: { requestAdRemoval: vi.fn() } }))
vi.mock('aws-amplify/data', () => ({ generateClient: () => api }))
vi.mock('aws-amplify/auth', () => ({ fetchAuthSession: api.session }))

beforeEach(() => {
  vi.resetAllMocks()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'first' }, toString: () => 'one-token' } } })
})

const read = (active: (subject: string) => boolean = subject => subject === 'first') => amplifyServices().data.preparedEpisodes!(active)
const first = { episodeId: 'a', expires: 2_000_000_000 }
const more = { data: JSON.stringify({ episodes: [first], next: 'a' }) }

it('reads the complete ad-free index under one listener token and retains only IDs and expirations', async () => {
  api.queries.preparedEpisodes.mockResolvedValueOnce(more).mockResolvedValueOnce({
    data: JSON.stringify({ episodes: [{ episodeId: 'b', expires: first.expires + 20, extra: 'ignore me' }] }),
  })
  await expect(read()).resolves.toEqual(new Map([['a', first.expires], ['b', first.expires + 20]]))
  expect(api.session).toHaveBeenCalledTimes(1)
  expect(api.queries.preparedEpisodes.mock.calls).toEqual([
    [{}, { authToken: 'one-token' }],
    [{ after: 'a' }, { authToken: 'one-token' }],
  ])
})

it('stops before another page if the account changed during the first request', async () => {
  let active = true
  api.queries.preparedEpisodes.mockImplementationOnce(async () => {
    active = false
    return more
  })
  await expect(read(() => active)).rejects.toThrow()
  expect(api.queries.preparedEpisodes).toHaveBeenCalledTimes(1)
})

it.each([
  { data: null },
  { data: 'invalid' },
  { data: JSON.stringify({ episodes: [first] }), errors: [{ message: 'denied' }] },
  { data: JSON.stringify({ episodes: [{ episodeId: 'b', expires: 'never' }] }) },
  { data: JSON.stringify({ episodes: [{ episodeId: '', expires: first.expires }] }) },
  { data: JSON.stringify({ episodes: [], next: 'a' }) },
])('discards every partial result after a missing or malformed page %#', async result => {
  api.queries.preparedEpisodes.mockResolvedValueOnce(more).mockResolvedValueOnce(result)
  await expect(read()).rejects.toThrow()
  expect(api.queries.preparedEpisodes).toHaveBeenCalledTimes(2)
})

it('pins removal and progress to the current session and sends only an episode ID', async () => {
  const { data } = amplifyServices()
  api.mutations.requestAdRemoval.mockResolvedValue({ data: 'queued' })
  api.queries.adRemovalJobs.mockResolvedValue({ data: JSON.stringify({ active: true, jobs: [{ episodeId: 'a', status: 'processing' }] }) })
  await expect(data.requestAdRemoval!('a', () => false)).rejects.toThrow()
  expect(api.mutations.requestAdRemoval).not.toHaveBeenCalled()
  await expect(data.requestAdRemoval!('a', () => true)).resolves.toBe('queued')
  expect(api.mutations.requestAdRemoval).toHaveBeenCalledWith({ episodeId: 'a' }, { authToken: 'one-token' })
  await expect(data.adRemovalJobs!()).resolves.toEqual({ active: true, jobs: new Map([['a', 'processing']]) })
  expect(api.queries.adRemovalJobs).toHaveBeenCalledWith({ authToken: 'one-token' })
  api.queries.adRemovalJobs.mockResolvedValue({ data: JSON.stringify({ active: true, jobs: [{ episodeId: 'a', status: 'ready' }] }) })
  await expect(data.adRemovalJobs!()).rejects.toThrow()
})
