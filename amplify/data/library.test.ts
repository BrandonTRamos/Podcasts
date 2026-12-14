import { randomUUID } from 'node:crypto'
import { GetCommand, ScanCommand, TransactWriteCommand, type TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { amplifyFeedStore } from '../feeds/amplifyFeedStore'
import { parseFeed } from '../feeds/parseFeed'
import { episodeId } from '../feeds/storeEpisodes'
import { handler as library } from '../functions/library/handler'
import { handler as refresh } from '../functions/refresh-feeds/handler'
import { handler as commit } from '../functions/write-model/handler'
import { fakeHttp, fixture } from '../test/fakes'
import { feedHandlers } from '../test/feedHandlers'
import { requestKey } from './requestKey'
import { db } from './tables'

// Separate libraries and original-owner-only books. Observe the actual
// DynamoDB command boundary; these checks don't emulate DynamoDB conditions.
const owner = randomUUID()
const guest = randomUUID()
const podcastId = randomUUID()
const feedUrl = 'https://feeds.example.com/show.xml'
const identity = (sub: string) => ({ sub, claims: { sub } })
const episode = parseFeed(fixture('show.xml'))!.episodes[0]
const id = episodeId(podcastId, episode.guid)
const changedAt = '2026-11-14T09:00:00.000Z'
const bookId = 'a'.repeat(64)
const transaction: TransactWriteCommandInput[] = []
let existing: Record<string, unknown> | undefined

beforeEach(() => {
  for (const model of ['Podcast', 'Episode', 'SubscribeRequest', 'Category', 'EpisodeState', 'BookState']) {
    vi.stubEnv(`TABLE_${model}`, model)
  }
  vi.stubEnv('TINCAN_LEGACY_SUB', owner)
  existing = undefined
  transaction.length = 0
  vi.spyOn(db, 'send').mockImplementation(async (command: unknown) => {
    if (command instanceof GetCommand) return { Item: existing }
    if (!(command instanceof TransactWriteCommand)) throw new Error('Unexpected request')
    transaction.push(command.input)
    return {}
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it('proves entitlement to the original caller only and refuses guest books before data access', async () => {
  const fieldName = 'legacyOwner'
  await expect(library({ fieldName, identity: identity(owner), arguments: {} })).resolves.toBe(true)
  await expect(library({ fieldName, identity: identity(guest), arguments: { owner } })).resolves.toBe(false)
  await expect(library({ fieldName, identity: { sub: owner, claims: { sub: guest } }, arguments: {} })).rejects.toThrow()
  await expect(library({ fieldName: 'saveBook', identity: identity(guest), arguments: {
    bookId, position: 128, finished: false, changedAt,
  } })).rejects.toThrow()
  vi.stubEnv('TINCAN_LEGACY_SUB', undefined)
  await expect(library({ fieldName, identity: identity(owner), arguments: {} })).resolves.toBe(false)
  expect(db.send).not.toHaveBeenCalled()
})

it('keeps bare recording keys, honors a newer finish and permits an equal-time rewind only for the original listener', async () => {
  const input = { id: bookId, changedAt, position: 30, finished: false }
  existing = { ...input, updatedAt: changedAt, owner, finished: true, position: 650 }
  await expect(commit({ owner: guest, field: 'createBookState', input: { ...input, id: `${guest}:${bookId}` } })).rejects.toThrow()
  await expect(commit({ owner: guest, field: 'createBookState', input })).rejects.toThrow()
  const late = { ...input, changedAt: new Date(Date.parse(changedAt) - 1).toISOString() }
  await expect(commit({ owner, field: 'updateBookState', input: late })).resolves.toMatchObject({ finished: true, position: 650 })
  expect(transaction[0].TransactItems?.[0]).toHaveProperty('ConditionCheck')
  const rewind = await commit({ owner, field: 'updateBookState', input })
  expect(rewind).toMatchObject({ owner, id: bookId, position: 30, finished: false })
  expect(transaction[1].TransactItems?.[0].Put?.Item).toEqual(rewind)
})

it('checks both episode and podcast in the save transaction and preserves fields omitted by a racing first writer', async () => {
  existing = { id, owner, podcastId, positionSeconds: 98, played: true, addedAt: changedAt, queueOrder: 1, updatedAt: changedAt }
  const input = { id, podcastId, changedAt, positionSeconds: 0, played: false, queueOrder: null }
  const saved = await commit({ field: 'createEpisodeState', input, owner, attempt: '[false,false]' })
  expect(saved).toMatchObject({ owner, positionSeconds: 98, played: true, addedAt: changedAt })
  expect(saved).not.toHaveProperty('queueOrder')
  expect(transaction[0].TransactItems).toMatchObject([
    { ConditionCheck: { TableName: 'Podcast', Key: { id: podcastId }, ExpressionAttributeValues: { ':owner': owner } } },
    { ConditionCheck: { TableName: 'Episode', Key: { id }, ExpressionAttributeValues: { ':owner': owner, ':podcast': podcastId } } },
    { Put: { TableName: 'EpisodeState', Item: saved, ExpressionAttributeValues: { ':owner': owner } } },
  ])
  await expect(commit({ owner, field: 'updateEpisodeState', input: { ...input, podcastId: randomUUID() } })).rejects.toThrow()
  expect(transaction).toHaveLength(1)
})

it('refuses transfer, foreign deletes and feed rewrites; checks the category in the same transaction as placement', async () => {
  const categoryId = randomUUID()
  existing = { id: podcastId, owner, feedUrl, updatedAt: changedAt }
  const input = { id: podcastId, categoryId }
  await expect(commit({ owner: guest, field: 'deletePodcast', input })).rejects.toThrow()
  await expect(commit({ owner, field: 'updatePodcast', input: { ...input, owner: guest } })).rejects.toThrow()
  await expect(commit({ owner, field: 'updatePodcast', input: { ...input, feedUrl: null } })).rejects.toThrow()
  await commit({ owner, field: 'updatePodcast', input })
  expect(transaction).toHaveLength(1)
  expect(transaction[0].TransactItems?.[0].ConditionCheck).toMatchObject({
    TableName: 'Category', Key: { id: categoryId }, ExpressionAttributeValues: { ':owner': owner },
  })
})

it('claims one feed slot per listener and fences refreshed episodes against a deleting podcast', async () => {
  const attempt = randomUUID()
  for (const listener of [owner, guest]) {
    await commit({ owner: listener, field: 'createPodcast', input: { id: randomUUID(), feedUrl }, attempt })
  }
  const slots = transaction.map(t => t.TransactItems?.[0].Update?.Key?.id)
  expect(slots[0]).toBe(requestKey(owner, feedUrl))
  expect(slots[1]).not.toBe(slots[0])
  expect(transaction[0].TransactItems?.[0].Update?.ExpressionAttributeValues).toMatchObject({ ':attempt': attempt, ':owner': owner })
  const result = await commit({ owner, field: 'createEpisode', input: { ...episode, id, podcastId, listing: guest } })
  expect(result).toMatchObject({ owner, listing: owner, id })
  expect(transaction[2].TransactItems?.[0].ConditionCheck).toMatchObject({
    Key: { id: podcastId }, ConditionExpression: '#owner = :owner AND attribute_not_exists(deleting)',
  })
})

it('does not fetch, sweep or enumerate for foreign IDs or malformed refresh requests', async () => {
  const http = fakeHttp({ [feedUrl]: fixture('show.xml') })
  existing = { id: podcastId, owner, feedUrl }
  const store = amplifyFeedStore(guest)
  await expect(store.beginDelete(podcastId)).resolves.toBe(false)
  await refresh({ identity: identity(guest), arguments: { podcastId } })
  await expect(refresh({ identity: identity(owner), arguments: { podcastId: ' ' } })).rejects.toThrow()
  expect(() => refresh({ arguments: { podcastId } })).toThrow()
  expect(http.requested).toEqual([])
  expect(transaction).toEqual([])
  expect(vi.mocked(db.send).mock.calls.every(([command]) => command instanceof GetCommand)).toBe(true)
})

it('follows empty filtered pages to find the correct subscription, not the first URL match', async () => {
  const cursor = { id: randomUUID() }
  vi.mocked(db.send).mockImplementation(async (command: unknown) => {
    if (!(command instanceof ScanCommand)) throw new Error('Not a scan')
    expect(command.input.ExpressionAttributeValues).toEqual({ ':owner': owner, ':value': feedUrl })
    return command.input.ExclusiveStartKey ? { Items: [{ id: podcastId, feedUrl, owner }] } : { Items: [], LastEvaluatedKey: cursor }
  })
  await expect(amplifyFeedStore(owner).findPodcastByFeedUrl(feedUrl)).resolves.toMatchObject({ id: podcastId })
  expect(db.send).toHaveBeenCalledTimes(2)
})

it('never fetches or recreates episodes on a stream replay after unsubscribe', async () => {
  const http = fakeHttp({ [feedUrl]: fixture('show.xml') })
  const flow = feedHandlers()
  const { requestId } = await flow.subscribe(feedUrl)
  const event = flow.data.takeStreamEvent()
  await flow.ingest(event)
  const subscription = flow.data.request(requestId!)!.podcastId!
  await flow.unsubscribe(subscription)
  await flow.ingest(event)
  expect(http.requested).toEqual([feedUrl])
  expect(flow.data.episodesOf(subscription)).toEqual([])
})

// A dead ingest must not keep a listener waiting for DynamoDB's asynchronous TTL sweep.
it('allows replacement only of the same abandoned subscribe attempt and fences its late results', async () => {
  const slot = requestKey(owner, feedUrl)
  const attempt = randomUUID()
  const now = Date.now()
  const expiresAt = Math.floor(now / 1000) + 86400
  existing = { id: slot, owner, status: 'pending', feedUrl, attempt, expiresAt, createdAt: new Date(now).toISOString() }
  const remove = () => commit({ owner, field: 'deleteSubscribeRequest', input: { id: slot }, attempt })
  await expect(remove()).rejects.toThrow()
  existing.createdAt = new Date(now - 11 * 60_000).toISOString()
  await remove()
  expect(transaction[0].TransactItems?.[0].Delete?.Key).toEqual({ id: slot })
  existing.attempt = randomUUID()
  await expect(remove()).rejects.toThrow()
  existing.createdAt = new Date(now).toISOString()
  existing.expiresAt = expiresAt - 86401
  existing.attempt = attempt
  await remove()
  await expect(commit({ owner, field: 'updateSubscribeRequest', input: { id: slot, status: 'failed' }, attempt })).rejects.toThrow()
  expect(transaction).toHaveLength(2)
})
