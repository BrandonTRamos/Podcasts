import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amplifyServices, isLegacyOwner } from './amplifyServices'
import { configureAmplify } from './configureAmplify'
import { FakeCognito, fakeOutputs } from './test/fakeCognito'

// Private libraries: exercise the real generated operations, including their
// transport and variable selection, against a disposable Cognito session.
const owner = 'example-user'
const binding = { owner, current: () => true }
const change = { bookId: 'a'.repeat(64), position: 100.5, finished: false, at: 1704067200000 }
const record = { id: change.bookId, position: change.position, finished: false, changedAt: '2024-01-01T00:00:00.000Z' }
const endpoint = 'https://data.example.com/graphql'
const calls: { query: string; variables: Record<string, unknown> }[] = []
const reply = vi.fn()

function fields(types: Record<string, string>) {
  return Object.fromEntries(Object.entries(types).map(([name, type]) => [name, {
    name, isArray: false, type: type.replace('!', ''), isRequired: type.endsWith('!'), attributes: [],
  }]))
}
function model(name: string, types: Record<string, string>) {
  return {
    name, fields: fields({ id: 'ID!', owner: 'String!', ...types, updatedAt: 'AWSDateTime' }),
    syncable: true, pluralName: `${name}s`, attributes: [{ type: 'model', properties: {} }],
    primaryKeyInfo: { isCustomPrimaryKey: false, primaryKeyFieldName: 'id', sortKeyFieldNames: [] },
  }
}
const book = { position: 'Float!', finished: 'Boolean!', changedAt: 'AWSDateTime!' }
const episode = { podcastId: 'ID!', changedAt: 'AWSDateTime!', played: 'Boolean', positionSeconds: 'Float', queueOrder: 'Float', addedAt: 'AWSDateTime' }

beforeEach(async () => {
  calls.length = 0
  reply.mockReset()
  new FakeCognito()
  configureAmplify({ ...fakeOutputs, data: {
    url: endpoint, aws_region: 'us-east-1', default_authorization_type: 'AMAZON_COGNITO_USER_POOLS', authorization_types: [],
    model_introspection: {
      version: 1, enums: {}, nonModels: {},
      models: { BookState: model('BookState', book), EpisodeState: model('EpisodeState', episode) },
      queries: { legacyOwner: { name: 'legacyOwner', isArray: false, type: 'Boolean', isRequired: true } },
      mutations: {
        saveBook: { name: 'saveBook', isArray: false, type: { model: 'BookState' }, isRequired: true, arguments: fields({ bookId: 'ID!', ...book }) },
        saveEpisode: { name: 'saveEpisode', isArray: false, type: { model: 'EpisodeState' }, isRequired: true, arguments: fields({ id: 'ID!', ...episode }) },
      },
    },
  } })
  const auth = amplifyServices().auth
  expect(await auth.signIn('owner@example.com', 'correct horse battery')).toMatchObject({ ok: true })
  const cognito = globalThis.fetch
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (String(url) !== endpoint) return cognito(url, init)
    if (!new Headers(init.headers).get('authorization')?.startsWith('fake-access.')) return Response.json({}, { status: 401 })
    calls.push(JSON.parse(String(init.body)))
    return Response.json(await reply())
  })
})
afterEach(() => vi.unstubAllGlobals())

const library = () => amplifyServices(undefined, binding).data

it('creates a first place using only book ID, recorded seconds, finish and device time', async () => {
  reply.mockResolvedValue({ data: { saveBook: record } })
  await expect(library().saveBookState({ ...change, owner: 'local', title: 'private' } as typeof change)).resolves.toEqual(change)
  expect(calls[0].variables).toEqual({ bookId: change.bookId, position: change.position, finished: false, changedAt: record.changedAt })
})

it('sends a rewind at equal device time through the guarded save without a raw retry', async () => {
  reply.mockResolvedValueOnce({ data: { saveBook: { ...record, position: 500 } } }).mockResolvedValue({ data: { saveBook: record } })
  const data = library()
  await data.saveBookState({ ...change, position: 500 })
  await expect(data.saveBookState(change)).resolves.toEqual(change)
  expect(calls.map(({ variables }) => [variables.position, variables.changedAt])).toEqual([[500, record.changedAt], [100.5, record.changedAt]])
})

it('returns a newer finish after losing a race, but never acknowledges an unreadable winner', async () => {
  reply.mockResolvedValueOnce({ data: { saveBook: { ...record, finished: true } } }).mockResolvedValueOnce({ errors: [{ message: 'Offline' }] })
  const late = { ...change, at: change.at - 100, position: 90 }
  await expect(library().saveBookState(late)).resolves.toEqual({ ...change, finished: true })
  await expect(library().saveBookState(late)).rejects.toThrow()
})

it('recovers every page independently of episodes and ignores server timestamps', async () => {
  reply.mockResolvedValueOnce({ data: { listBookStates: { items: [{ ...record, updatedAt: '2026-01-01T00:00:00.000Z' }], nextToken: 'more' } } })
    .mockResolvedValueOnce({ data: { listBookStates: { items: [{ ...record, id: 'b'.repeat(64), finished: true }], nextToken: null } } })
  await expect(library().listBookStates()).resolves.toEqual([change, { ...change, bookId: 'b'.repeat(64), finished: true }])
  expect(calls[1].variables.nextToken).toBe('more')
})

it('never retries or acknowledges a response after the session has changed', async () => {
  let active = true
  reply.mockImplementation(() => {
    active = false
    return { data: { saveBook: record } }
  })
  await expect(library().saveBookState(change, () => active)).rejects.toThrow()
  expect(calls).toHaveLength(1)
})

it('leaves episode defaults to the server and reads the whole winning episode', async () => {
  reply.mockResolvedValue({ data: { saveEpisode: { id: 'a', podcastId: 'show', positionSeconds: 15, played: false, queueOrder: 2, updatedAt: record.changedAt } } })
  const saved = await library().saveEpisodeState('a', 'show', { queueOrder: null }, record.changedAt)
  expect(saved).toMatchObject({ episodeId: 'a', podcastId: 'show', positionSeconds: 15, played: false, queueOrder: 2 })
  expect(calls[0].variables).toEqual({ id: 'a', podcastId: 'show', queueOrder: null, changedAt: record.changedAt })
})

it('refuses unbound, superseded and mismatched sessions before sending any request', async () => {
  reply.mockResolvedValue({ data: { legacyOwner: false } })
  await expect(amplifyServices().data.listBookStates()).rejects.toThrow()
  await expect(isLegacyOwner('a-different-user')).rejects.toThrow()
  const mutable = { ...binding, owner: 'previous-user' }
  const service = amplifyServices(undefined, mutable)
  mutable.owner = owner
  await expect(service.data.saveBookState(change)).rejects.toThrow()
  let active = true
  const pending = amplifyServices(undefined, { owner, current: () => active }).data.listBookStates()
  active = false
  await expect(pending).rejects.toThrow()
  expect(calls).toEqual([])
  await expect(isLegacyOwner(owner)).resolves.toBe(false)
  expect(calls[0].variables).toEqual({})
})
