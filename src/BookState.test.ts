import { beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'

// Amplify rejects raw GraphQL calls with the result. Model calls resolve with errors.
const api = vi.hoisted(() => ({
  graphql: vi.fn(),
  models: {
    BookState: { create: vi.fn(), get: vi.fn(), list: vi.fn() },
    EpisodeState: { create: vi.fn(), get: vi.fn() },
  },
}))
vi.mock('aws-amplify/data', () => ({ generateClient: () => api }))
beforeEach(() => vi.resetAllMocks())

const change = { bookId: 'a', position: 100.5, finished: false, at: 1704067200000 }
const record = { id: 'a', position: 100.5, finished: false, changedAt: '2024-01-01T00:00:00.000Z' }
const conflict = { data: null, errors: [{ errorType: 'DynamoDB:ConditionalCheckFailedException', message: 'Condition failed' }] }

it('creates a first place using only book ID, recorded seconds, finish and device time', async () => {
  api.graphql.mockRejectedValueOnce(conflict)
  api.models.BookState.create.mockResolvedValueOnce({ data: record })
  const { data } = amplifyServices()
  await expect(data.saveBookState({ ...change, owner: 'local', title: 'private' } as typeof change)).resolves.toEqual(change)
  expect(api.models.BookState.create.mock.calls[0][0]).toEqual(record)
})

it('accepts a rewind at equal device time, including a retry after a competing first save', async () => {
  // Both updates see no record. The first create wins, then the second save
  // must retry its update using the same device time, even though it rewinds.
  api.graphql.mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict)
    .mockResolvedValue({ data: { updateBookState: record } })
  api.models.BookState.create.mockResolvedValueOnce({ data: { ...record, position: 500 } }).mockResolvedValueOnce(conflict)
  const { data } = amplifyServices()
  const further = { ...change, position: 500 }
  await expect(Promise.all([data.saveBookState(further), data.saveBookState(change)])).resolves.toEqual([further, change])
  await expect(data.saveBookState(change)).resolves.toEqual(change)
  expect(api.graphql).toHaveBeenLastCalledWith({
    query: expect.stringContaining('updateBookState'),
    variables: {
      input: record,
      condition: { or: [{ changedAt: { attributeExists: false } }, { changedAt: { le: record.changedAt } }] },
    },
  })
})

it('returns the newer finish after losing a race, but never acknowledges an unreadable winner', async () => {
  api.graphql.mockRejectedValue(conflict)
  api.models.BookState.create.mockResolvedValue(conflict)
  api.models.BookState.get
    .mockResolvedValueOnce({ data: { ...record, finished: true } })
    .mockResolvedValueOnce({ data: null, errors: [{ message: 'Offline' }] })
  const { data } = amplifyServices()
  const late = { ...change, at: change.at - 100, position: 90 }
  await expect(data.saveBookState(late)).resolves.toEqual({ ...change, finished: true })
  await expect(data.saveBookState(late)).rejects.toThrow()
})

it('recovers every page independently of episodes and ignores server timestamps', async () => {
  api.models.BookState.list
    .mockResolvedValueOnce({ data: [{ ...record, updatedAt: '2026-01-01T00:00:00.000Z' }], nextToken: 'more' })
    .mockResolvedValueOnce({ data: [{ ...record, id: 'b', finished: true }] })
  await expect(amplifyServices().data.listBookStates()).resolves.toEqual([
    change, { ...change, bookId: 'b', finished: true },
  ])
})

it('does not retry a missing record under a session that replaced the original one', async () => {
  let active = true
  api.graphql.mockImplementationOnce(async () => {
    active = false
    throw conflict
  })
  api.models.BookState.create.mockResolvedValueOnce({ data: record })
  await expect(amplifyServices().data.saveBookState(change, () => active)).rejects.toThrow()
  expect(api.models.BookState.create).not.toHaveBeenCalled()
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
