import { beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'

// Amplify rejects raw GraphQL calls with the result. Model calls resolve with errors.
const api = vi.hoisted(() => ({
  graphql: vi.fn(),
  session: vi.fn(),
  mutations: { saveBookState: vi.fn() },
  models: {
    BookState: { create: vi.fn(), get: vi.fn(), list: vi.fn() },
    EpisodeState: { create: vi.fn(), get: vi.fn() },
  },
}))
vi.mock('aws-amplify/data', () => ({ generateClient: () => api }))
vi.mock('aws-amplify/auth', () => ({ fetchAuthSession: api.session }))
beforeEach(() => {
  vi.resetAllMocks()
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'first' }, toString: () => 'synthetic-token' } } })
})

const change = { bookId: 'a', position: 100.5, finished: false, at: 1704067200000 }
const input = { bookId: 'a', position: 100.5, finished: false, changedAt: '2024-01-01T00:00:00.000Z' }
const record = { ...input, id: 'private-key' }
const conflict = { data: null, errors: [{ errorType: 'DynamoDB:ConditionalCheckFailedException', message: 'Condition failed' }] }

it('sends only the recording and its place under the original session and adopts the newer finish', async () => {
  api.mutations.saveBookState.mockResolvedValueOnce({ data: { ...record, finished: true } }).mockResolvedValueOnce(conflict)
  const { data } = amplifyServices()
  const local = { ...change, listenerId: 'untrusted', title: 'private' }
  await expect(data.saveBookState(local)).resolves.toEqual({ ...change, finished: true })
  expect(api.mutations.saveBookState).toHaveBeenCalledWith(input, { authToken: 'synthetic-token' })
  await expect(data.saveBookState(change)).rejects.toThrow()
})

it('recovers every page by recording ID, including after an empty filtered page', async () => {
  api.models.BookState.list
    .mockResolvedValueOnce({ data: [], nextToken: 'first' })
    .mockResolvedValueOnce({ data: [{ ...record, updatedAt: '2026-01-01T00:00:00.000Z' }], nextToken: 'more' })
    .mockResolvedValueOnce({ data: [{ ...record, bookId: 'b', finished: true }] })
  await expect(amplifyServices().data.listBookStates()).resolves.toEqual([
    change, { ...change, bookId: 'b', finished: true },
  ])
})

it('does not send a queued save if the account changes while obtaining credentials', async () => {
  let active = true
  api.session.mockImplementationOnce(async () => {
    active = false
    return { tokens: { accessToken: { payload: { sub: 'first' }, toString: () => 'replacement' } } }
  })
  await expect(amplifyServices().data.saveBookState(change, () => active)).rejects.toThrow()
  expect(api.mutations.saveBookState).not.toHaveBeenCalled()
  expect(api.graphql).not.toHaveBeenCalled()
})

it('keeps podcast creation defaults and reads the whole winning episode after a competing first save', async () => {
  api.graphql.mockRejectedValue(conflict)
  api.models.EpisodeState.create.mockResolvedValueOnce(conflict)
  api.models.EpisodeState.get.mockResolvedValueOnce({
    data: { id: 'a', podcastId: 'show', positionSeconds: 15, played: false, queueOrder: 2, updatedAt: record.changedAt },
  })
  const saved = await amplifyServices().data.saveEpisodeState('a', 'show', { queueOrder: null }, record.changedAt)
  expect(saved).toMatchObject({ episodeId: 'a', podcastId: 'show', positionSeconds: 15, played: false, queueOrder: 2 })
  expect(api.models.EpisodeState.create).toHaveBeenCalledWith({
    id: 'a', podcastId: 'show', positionSeconds: 0, played: false, changedAt: record.changedAt,
  })
  expect(api.models.BookState.create).not.toHaveBeenCalled()
})

it('rejects replacement credentials before sending a pending save or reading a shelf of places', async () => {
  const { data } = amplifyServices()
  const original = (subject: string) => subject === 'first'
  api.session.mockResolvedValue({ tokens: { accessToken: { payload: { sub: 'second' }, toString: () => 'other-token' } } })
  api.models.BookState.list.mockResolvedValue({ data: [record] })
  await expect(data.saveBookState(change, original)).rejects.toThrow()
  await expect(data.listBookStates(original)).rejects.toThrow()
  expect(api.mutations.saveBookState).not.toHaveBeenCalled()
  expect(api.models.BookState.list).not.toHaveBeenCalled()
})
