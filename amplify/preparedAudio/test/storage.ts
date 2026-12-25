// Disposable S3 + DynamoDB contract test. See local.py. Never use ambient endpoints or credentials.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { CreateBucketCommand, DeleteObjectCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { CreateTableCommand, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb'
import { createPreparedAudio } from '../audio'
import { awsAudioStorage } from '../aws'

const port = Number(process.argv[2])
assert(Number.isInteger(port) && port > 0 && port <= 65535)
const config = {
  endpoint: 'http://127.0.0.1:' + port, region: 'us-east-1', maxAttempts: 1,
  credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' },
}
const s3 = new S3Client({ ...config, forcePathStyle: true })
const db = new DynamoDBClient(config)
const Bucket = 'test-audio'
const TableName = 'test-recordings'
await s3.send(new CreateBucketCommand({ Bucket }))
await s3.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
await db.send(new CreateTableCommand({
  TableName, BillingMode: 'PAY_PER_REQUEST',
  AttributeDefinitions: [{ AttributeName: 'listenerId', AttributeType: 'S' }, { AttributeName: 'episodeId', AttributeType: 'S' }],
  KeySchema: [{ AttributeName: 'listenerId', KeyType: 'HASH' }, { AttributeName: 'episodeId', KeyType: 'RANGE' }],
}))

const owner = '11111111-1111-1111-1111-111111111111'
process.env.AD_SKIPPING_GATE_TABLE = 'Gate'
for (const name of ['Gate', 'Episodes']) {
  await db.send(new CreateTableCommand({
    TableName: name, BillingMode: 'PAY_PER_REQUEST', AttributeDefinitions: [{ AttributeName: 'id', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'id', KeyType: 'HASH' }],
  }))
}
const gate = (enabled: boolean) => db.send(new PutItemCommand({ TableName: 'Gate',
  Item: { id: { S: 'pilot' }, owner: { S: owner }, enabled: { BOOL: enabled } } }))
await gate(true)
const caller = { identity: { sub: owner, claims: { sub: owner } } }
const storage = awsAudioStorage({ s3, db, Bucket, TableName })
const audio = createPreparedAudio(storage, async () => ({ listenerId: owner }), async () => true)
// Four seconds of synthetic 440 Hz mono PCM. No real feeds or audio fixtures.
const bytes = Buffer.alloc(44 + 4 * 8000)
bytes.write('RIFF')
bytes.writeUInt32LE(bytes.length - 8, 4)
bytes.write('WAVEfmt ', 8)
bytes.writeUInt32LE(16, 16)
bytes.writeUInt16LE(1, 20)
bytes.writeUInt16LE(1, 22)
bytes.writeUInt32LE(8000, 24)
bytes.writeUInt32LE(8000, 28)
bytes.writeUInt16LE(1, 32)
bytes.writeUInt16LE(8, 34)
bytes.write('data', 36)
bytes.writeUInt32LE(bytes.length - 44, 40)
for (let i = 44; i < bytes.length; i++) bytes[i] = 128 + 64 * Math.sin(2 * Math.PI * 440 * (i - 44) / 8000)
const recording = { recordingId: 'take-1', digest: createHash('sha256').update(bytes).digest('hex'), durationSeconds: 4 }
const manifest = { ...recording, version: 1, analysisVersion: 'test', intervals: [] }

test('publication serves exactly the analyzed bytes via a five-minute signed GET and byte ranges', async () => {
  await audio.publish(owner, 'episode', bytes, recording, manifest)
  const grant = await audio.grant(caller, 'episode')
  assert(grant)
  const url = new URL(grant.url)
  assert.equal(url.origin, config.endpoint)
  assert.equal(url.searchParams.get('versionId'), grant.objectVersion)
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300')
  assert(url.searchParams.get('X-Amz-Signature'))
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'host')
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
  const range = await fetch(url, { headers: { Range: 'bytes=2-6' } })
  assert.equal(range.status, 206)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), bytes.subarray(2, 7))
})

test('the playback resolver checks the live gate and Episode ownership for lookup and renewal', async () => {
  Object.assign(process.env, {
    AWS_ENDPOINT_URL_DYNAMODB: config.endpoint, AWS_ENDPOINT_URL_S3: config.endpoint,
    AWS_REGION: config.region, AWS_ACCESS_KEY_ID: 'fixture', AWS_SECRET_ACCESS_KEY: 'fixture',
    PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName,
    PLAYBACK_EPISODES_TABLE: 'Episodes', AD_SKIPPING_GATE_TABLE: 'Gate',
  })
  const { handler } = await import('../../functions/prepared-playback/handler')
  const other = '22222222-2222-2222-2222-222222222222'
  const episode = (listenerId: string) => db.send(new PutItemCommand({ TableName: 'Episodes',
    Item: { id: { S: 'episode' }, listenerId: { S: listenerId } } }))
  const request = { ...caller, arguments: { episodeId: 'episode' } }
  await episode(owner)
  await gate(false)
  assert.equal(await handler(request), null)
  await gate(true)
  assert.equal(await handler({ ...request, identity: { sub: other, claims: { sub: other } } }), null)
  const result = await handler(request)
  assert(result)
  const { recordingId, digest, objectVersion, size, format, url } = JSON.parse(result)
  assert.equal(size, bytes.length)
  assert.equal(format, 'WAV')
  assert.equal(new URL(url).origin, config.endpoint)
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
  const renew = { ...caller, arguments: { episodeId: 'episode', recordingId, digest, objectVersion } }
  assert(await handler(renew))
  assert.equal(await handler({ ...caller, arguments: { episodeId: 'episode', recordingId } }), null)
  assert.equal(await handler({ ...caller, arguments: { ...renew.arguments, digest: '0'.repeat(64) } }), null)
  await episode(other)
  assert.equal(await handler(renew), null)
  await episode(owner)
  process.env.AD_SKIPPING_GATE_TABLE = 'Unreadable'
  assert.equal(await handler(request), null)
  assert.equal(await handler(renew), null)
  process.env.AD_SKIPPING_GATE_TABLE = 'Gate'
  await gate(false)
  assert.equal(await handler(renew), null)
  await gate(true)
})

test('a deleted recording is unavailable even while the ready row remains', async () => {
  const source = { ...recording, recordingId: 'removed' }
  await audio.publish(owner, 'removed', bytes, source, { ...manifest, ...source })
  const grant = await audio.grant(caller, 'removed')
  assert(grant)
  await s3.send(new DeleteObjectCommand({ Bucket, Key: owner + '/removed' }))
  assert.equal(await audio.grant(caller, 'removed', grant), null)
})

test('a failed DynamoDB commit leaves no grant and an identical retry recovers without replacing the object', async () => {
  const source = { ...recording, recordingId: 'retry' }
  const analysis = { ...manifest, ...source }
  const broken = createPreparedAudio(awsAudioStorage({ s3, db, Bucket, TableName: 'unavailable' }),
    async () => ({ listenerId: owner }), async () => true)
  await assert.rejects(broken.publish(owner, 'retry', bytes, source, analysis), { name: 'ResourceNotFoundException' })
  assert.equal(await audio.grant(caller, 'retry'), null)
  await audio.publish(owner, 'retry', bytes, source, analysis)
  const grant = await audio.grant(caller, 'retry')
  assert(grant)
  const changed = { ...source, digest: createHash('sha256').update('different').digest('hex') }
  await assert.rejects(audio.publish(owner, 'retry', Buffer.from('different'), changed, { ...analysis, ...changed }))
  assert(await audio.grant(caller, 'retry', grant))
})

test('a second publication cannot replace a ready manifest under a pinned session', async () => {
  const source = { ...recording, recordingId: 'immutable' }
  const analysis = { ...manifest, ...source }
  await audio.publish(owner, 'immutable', bytes, source, analysis)
  await audio.publish(owner, 'immutable', bytes, source, analysis)
  await assert.rejects(audio.publish(owner, 'immutable', bytes, source, { ...analysis, intervals: [{ start: 1, end: 2 }] }))
  assert.deepEqual((await audio.grant(caller, 'immutable'))?.intervals, [])
})

test('unknown audio cannot be published under an MP3 label', async () => {
  const body = Buffer.from('OggS-unknown-format')
  const source = { ...recording, recordingId: 'unknown', digest: createHash('sha256').update(body).digest('hex') }
  await assert.rejects(audio.publish(owner, 'unknown', body, source, { ...manifest, ...source }), /Unsupported/)
  await assert.rejects(audio.publish(owner, 'unknown', body, { ...source, format: 'MP3' }, { ...manifest, ...source }), /Unsupported/)
  assert.equal(await audio.grant(caller, 'unknown'), null)
})
