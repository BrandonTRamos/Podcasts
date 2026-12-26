import { BatchGetItemCommand, DynamoDBClient, GetItemCommand, QueryCommand, type AttributeValue } from '@aws-sdk/client-dynamodb'
import { S3Client } from '@aws-sdk/client-s3'
import { marshall } from '@aws-sdk/util-dynamodb'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { handler } from '../functions/prepared-playback/handler'

const owner = '11111111-1111-1111-1111-111111111111'
const other = '22222222-2222-2222-2222-222222222222'
const identity = { sub: owner, claims: { sub: owner } }
const request = { fieldName: 'preparedEpisodes', identity, arguments: {} }
const expires = Math.floor(Date.now() / 1000) + 3600
const gate = (subject = owner, enabled = true) => ({ Item: marshall({ owner: subject, enabled }) })
const manifest = {
  version: 2, analysisVersion: 'astra-6.3-v7', recordingId: 'edited', digest: 'a'.repeat(64),
  timelineDigest: 'b'.repeat(64), durationSeconds: 1800, intervals: [],
}
const row = (episodeId: string, override = {}) => marshall({
  episodeId, listenerId: owner, status: 'ready', objectVersion: 'storage-pin', expires, manifest, ...override,
})
const episode = (id: string, listenerId = owner) => marshall({ id, listenerId })
type Command = GetItemCommand | QueryCommand | BatchGetItemCommand
type Row = Record<string, AttributeValue>
const db: { send(command: Command): Promise<{
  Item?: Row, Items?: Row[], Responses?: Record<string, Row[]>, LastEvaluatedKey?: Row,
  UnprocessedKeys?: Record<string, { Keys: Row[] }>,
}> } = DynamoDBClient.prototype

beforeEach(() => {
  vi.stubEnv('AD_SKIPPING_GATE_TABLE', 'Gate')
  vi.stubEnv('PREPARED_AUDIO_TABLE', 'Recordings')
  vi.stubEnv('PREPARED_AUDIO_BUCKET', 'private')
  vi.stubEnv('PLAYBACK_EPISODES_TABLE', 'Episodes')
  vi.spyOn(S3Client.prototype, 'send').mockRejectedValue(new Error('No S3 reads for markers'))
})

afterEach(() => {
  expect(S3Client.prototype.send).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

test('one partition query and one ownership batch return only current owned edited markers in key order', async () => {
  const send = vi.spyOn(db, 'send')
    .mockResolvedValueOnce(gate())
    .mockResolvedValueOnce({ Items: [
      row('a'), row('b', { status: 'correction' }), row('c', { manifest: { ...manifest, version: 1 } }),
      row('d', { listenerId: other }), row('e', { expires: 0 }), row('f', { correctionFor: 'g' }),
      row('g', { manifest: { ...manifest, intervals: [{ start: 1, end: 2 }] } }),
      row('h', { manifest: { ...manifest, timelineDigest: 'invalid' } }), row('i', { objectVersion: '' }),
      row('j', { manifest: { ...manifest, durationSeconds: 0 } }), row('k', { expires: expires * 1000 }),
      row('l', { manifest: { ...manifest, digest: 'incomplete' } }), row('missing'), row('second'), row('transferred'),
    ], LastEvaluatedKey: marshall({ episodeId: 'transferred', listenerId: owner }) })
    .mockResolvedValueOnce({ Responses: { Episodes: [episode('second'), episode('transferred', other), episode('a')] } })
    .mockResolvedValueOnce(gate())
  expect(await handler(request)).toBe(JSON.stringify({
    episodes: [{ episodeId: 'a', expires }, { episodeId: 'second', expires }], next: 'second',
  }))
  expect(send).toHaveBeenCalledTimes(4)
  const [before, query, batch, after] = send.mock.calls.map(([command]) => command)
  expect(before).toBeInstanceOf(GetItemCommand)
  expect(after).toBeInstanceOf(GetItemCommand)
  expect(query).toBeInstanceOf(QueryCommand)
  expect(query.input).toMatchObject({
    TableName: 'Recordings', ConsistentRead: true, Limit: 100, KeyConditionExpression: 'listenerId = :owner',
    ExpressionAttributeValues: { ':owner': { S: owner } },
  })
  expect(batch).toBeInstanceOf(BatchGetItemCommand)
  expect(batch.input).toEqual({ RequestItems: { Episodes: {
    ConsistentRead: true, ProjectionExpression: 'id, listenerId',
    Keys: ['a', 'missing', 'second', 'transferred'].map(id => ({ id: { S: id } })),
  } } })
})

test('a cursor only advances the authenticated partition, even across a completely filtered page', async () => {
  const send = vi.spyOn(db, 'send')
    .mockResolvedValueOnce(gate())
    .mockResolvedValueOnce({ Items: [], LastEvaluatedKey: marshall({ episodeId: 'legacy', listenerId: owner }) })
    .mockResolvedValueOnce(gate())
    .mockResolvedValueOnce({ Items: [row('next')], LastEvaluatedKey: {} })
    .mockResolvedValueOnce({ Responses: { Episodes: [episode('next')] } })
    .mockResolvedValueOnce(gate())
  const result = await handler({ identity, info: { fieldName: 'preparedEpisodes' }, arguments: { after: 'abc:01' } })
  expect(result).toBe(JSON.stringify({ episodes: [{ episodeId: 'next', expires }] }))
  for (const [i, cursor] of ['abc:01', 'legacy'].entries()) {
    expect(send.mock.calls[1 + i * 2][0].input).toMatchObject({
      KeyConditionExpression: 'listenerId = :owner AND episodeId > :after',
      ExpressionAttributeValues: { ':owner': { S: owner }, ':after': { S: cursor } },
    })
  }
})

test('invalid identity, cursor, configuration or live gate never reads recordings', async () => {
  const send = vi.spyOn(db, 'send')
  expect(await handler({ ...request, identity: { ...identity, sub: other } })).toBeNull()
  for (const after of ['', 'x'.repeat(1025), '{"listenerId":"foreign"}']) {
    expect(await handler({ ...request, arguments: { after } })).toBeNull()
  }
  expect(send).not.toHaveBeenCalled()
  for (const reply of [gate(owner, false), gate(other), {}]) {
    send.mockResolvedValueOnce(reply)
    expect(await handler(request)).toBeNull()
  }
  vi.stubEnv('PREPARED_AUDIO_TABLE', '')
  expect(await handler(request)).toBeNull()
  expect(send).toHaveBeenCalledTimes(3)
  for (const [command] of send.mock.calls) expect(command.input).toMatchObject({ TableName: 'Gate', ConsistentRead: true })
})

test('a revoked gate, partial ownership check or read failure cannot return a partial or stale page', async () => {
  const send = vi.spyOn(db, 'send')
  send.mockResolvedValueOnce(gate()).mockResolvedValueOnce({ Items: [row('one')] })
    .mockResolvedValueOnce({ Responses: { Episodes: [episode('one')] } }).mockResolvedValueOnce(gate(owner, false))
  expect(await handler(request)).toBeNull()
  send.mockResolvedValueOnce(gate()).mockResolvedValueOnce({ Items: [row('one'), row('two')] })
    .mockResolvedValueOnce({ Responses: { Episodes: [episode('one')] }, UnprocessedKeys: { Episodes: { Keys: [{ id: { S: 'two' } }] } } })
  expect(await handler(request)).toBeNull()
  send.mockResolvedValueOnce(gate()).mockRejectedValueOnce(new Error('Private state'))
  expect(await handler(request)).toBeNull()
  send.mockRejectedValueOnce(new Error('Gate read failed'))
  expect(await handler(request)).toBeNull()
})
