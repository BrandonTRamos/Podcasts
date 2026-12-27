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

test('version 2 pairs the edited bytes with a private timing map, even across interrupted publications', async () => {
  const source = { ...recording, recordingId: 'edited' }
  const id = 'edited-episode'
  const timeline = { sourceDurationSeconds: 6, removed: [{ start: 1, end: 3 }] }
  const edited = { ...manifest, ...source, version: 2, timeline }
  const publish = () => audio.publish(owner, id, bytes, source, edited)
  await publish()
  await publish()
  const grant = await audio.grant(caller, id)
  assert(grant)
  assert.deepEqual(grant.timeline, timeline)
  assert.deepEqual(grant.intervals, [])
  assert.equal(grant.version, 2)
  assert.deepEqual(Buffer.from(await (await fetch(grant.url)).arrayBuffer()), bytes)
  const row = await storage.read(owner, id)
  assert(row?.manifest.timelineDigest)
  assert(!JSON.stringify(row).includes('removed'))
  assert(!JSON.stringify(row).includes('sourceDurationSeconds'))
  assert(!('timelineDigest' in grant))
  const replacement = { ...edited, timeline: { ...timeline, removed: [{ start: 0, end: 2 }] } }
  await assert.rejects(audio.publish(owner, id, bytes, source, replacement))
  assert.deepEqual((await audio.grant(caller, id, grant))?.timeline, timeline)
  await s3.send(new DeleteObjectCommand({ Bucket, Key: owner + '/edited.timeline-' + row.manifest.timelineDigest }))
  assert.equal(await audio.grant(caller, id), null)
  assert.equal(await audio.grant(caller, id, grant), null)
})

test('the playback resolver checks the live gate and Episode ownership for lookup and renewal', async t => {
  Object.assign(process.env, {
    AWS_ENDPOINT_URL_DYNAMODB: config.endpoint, AWS_ENDPOINT_URL_S3: config.endpoint,
    AWS_REGION: config.region, AWS_ACCESS_KEY_ID: 'fixture', AWS_SECRET_ACCESS_KEY: 'fixture',
    PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName,
    PLAYBACK_EPISODES_TABLE: 'Episodes', AD_SKIPPING_GATE_TABLE: 'Gate',
  })
  const { handler } = await import('../../functions/prepared-playback/handler')
  const logs: unknown[][] = []
  t.mock.method(console, 'info', (...args: unknown[]) => logs.push(args))
  type Request = Parameters<typeof handler>[0]
  async function resolve(event: Request, expected: string) {
    const result = await handler(event)
    assert.deepEqual(logs.splice(0), [[`prepared-playback ${expected}`]])
    return result
  }
  const other = '22222222-2222-2222-2222-222222222222'
  const episode = (listenerId: string) => db.send(new PutItemCommand({ TableName: 'Episodes',
    Item: { id: { S: 'episode' }, listenerId: { S: listenerId } } }))
  const request = { ...caller, arguments: { episodeId: 'episode' } }
  const initial = { ...request, arguments: { ...request.arguments, recordingId: null, digest: null, objectVersion: null } }
  t.after(async () => {
    process.env.AD_SKIPPING_GATE_TABLE = 'Gate'
    process.env.PLAYBACK_EPISODES_TABLE = 'Episodes'
    process.env.PREPARED_AUDIO_TABLE = TableName
    await gate(true)
  })
  await episode(owner)
  await gate(false)
  assert.equal(await resolve(initial, 'initial-null gate-off'), null)
  await gate(true)
  assert.equal(await resolve({ ...initial, identity: { sub: other, claims: { sub: other } } }, 'initial-null gate-denied'), null)
  const editedId = 'resolver-edit'
  await db.send(new PutItemCommand({ TableName: 'Episodes', Item: { id: { S: editedId }, listenerId: { S: owner } } }))
  await audio.publish(owner, editedId, bytes, recording, {
    ...manifest, version: 2, timeline: { sourceDurationSeconds: 7, removed: [{ start: 0, end: 3 }] },
  })
  assert(await resolve({ ...caller, arguments: { episodeId: editedId } }, 'initial-omitted granted-edited'))
  const result = await resolve(request, 'initial-omitted granted-no-skips')
  assert(result)
  const { recordingId, digest, objectVersion, size, format, url } = JSON.parse(result)
  assert.equal(size, bytes.length)
  assert.equal(format, 'WAV')
  assert.equal(new URL(url).origin, config.endpoint)
  assert.deepEqual(Buffer.from(await (await fetch(url)).arrayBuffer()), bytes)
  // A resolver can see each unset variable omitted or explicitly null.
  // Test every combination with a real value too. Even one supplied value
  // turns a partial request into an invalid renewal, never a fresh grant.
  const renew = { ...caller, arguments: { episodeId: 'episode', recordingId, digest, objectVersion } }
  const options = (value: string) => [undefined, null, value]
  for (const id of options(recordingId)) {
    for (const hash of options(digest)) {
      for (const version of options(objectVersion)) {
        const fields = {
          ...(id !== undefined && { recordingId: id }),
          ...(hash !== undefined && { digest: hash }),
          ...(version !== undefined && { objectVersion: version }),
        }
        const event = { ...caller, arguments: { ...request.arguments, ...fields } }
        const present = Object.values(fields).filter(v => typeof v === 'string').length
        if (present === 1 || present === 2) {
          assert.equal(await resolve(event, 'renewal invalid-pin'), null)
        } else {
          const mode = present === 3 ? 'renewal' : Object.values(fields).includes(null) ? 'initial-null' : 'initial-omitted'
          const grant = await resolve(event, mode + ' granted-no-skips')
          assert(grant)
          assert.partialDeepStrictEqual(JSON.parse(grant), { recordingId, digest, objectVersion, durationSeconds: 4 })
        }
      }
    }
  }
  const malformed: Request['arguments'][] = [
    { ...initial.arguments, recordingId: '' }, { ...renew.arguments, objectVersion: '' },
    // @ts-expect-error Exercise runtime validation outside the GraphQL string contract.
    { ...renew.arguments, recordingId: 42 },
  ]
  for (const pin of malformed) {
    assert.equal(await resolve({ ...caller, arguments: pin }, 'renewal invalid-pin'), null)
  }
  assert.equal(await resolve({ ...caller, arguments: { ...renew.arguments, digest: '0'.repeat(64) } }, 'renewal unavailable'), null)
  const intervals = [{ start: 1, end: 2 }]
  await audio.correct(owner, 'episode', { ...manifest, objectVersion, intervals })
  const mixed = await resolve({ ...caller, arguments: { episodeId: 'episode', digest: null } }, 'initial-null granted-skips')
  assert(mixed)
  const corrected = JSON.parse(mixed)
  assert.partialDeepStrictEqual(corrected, { intervals, durationSeconds: 4, digest, objectVersion })
  assert(await resolve({ ...caller, arguments: { ...renew.arguments, recordingId: corrected.recordingId } }, 'renewal granted-skips'))
  assert(await resolve(renew, 'renewal granted-no-skips'))
  await episode(other)
  assert.equal(await resolve(renew, 'renewal unavailable'), null)
  assert.equal(await resolve(initial, 'initial-null unavailable'), null)
  await episode(owner)
  assert.equal(await resolve({ ...initial, identity: { sub: other, claims: { sub: owner } } }, 'initial-null identity-error'), null)
  process.env.PREPARED_AUDIO_TABLE = 'Unreadable'
  assert.equal(await resolve(request, 'initial-omitted recording-error'), null)
  process.env.PREPARED_AUDIO_TABLE = TableName
  process.env.PLAYBACK_EPISODES_TABLE = 'Unreadable'
  assert.equal(await resolve(initial, 'initial-null episode-error'), null)
  process.env.PLAYBACK_EPISODES_TABLE = 'Episodes'
  delete process.env.AD_SKIPPING_GATE_TABLE
  assert.equal(await resolve(initial, 'initial-null config-error'), null)
  process.env.AD_SKIPPING_GATE_TABLE = 'Unreadable'
  assert.equal(await resolve(request, 'initial-omitted gate-error'), null)
  assert.equal(await resolve(renew, 'renewal gate-error'), null)
  process.env.AD_SKIPPING_GATE_TABLE = 'Gate'
  await gate(false)
  assert.equal(await resolve(renew, 'renewal gate-off'), null)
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

test('a verified correction keeps both grants renewable on the same immutable audio', async () => {
  const id = 'corrected'
  await audio.publish(owner, id, bytes, recording, manifest)
  const original = await audio.grant(caller, id)
  assert(original)
  const proposal = { ...original, analysisVersion: 'review', intervals: [{ start: 1, end: 2 }] }
  const write = audio.correct(owner, id, proposal)
  proposal.intervals[0].end = 3
  await write
  const fresh = await audio.grant(caller, id)
  assert(fresh)
  assert.notEqual(fresh.recordingId, original.recordingId)
  assert.deepEqual(fresh.intervals, [{ start: 1, end: 2 }])
  assert.equal(fresh.analysisVersion, 'review')
  assert.equal(fresh.digest, original.digest)
  assert.equal(fresh.objectVersion, original.objectVersion)
  assert.equal(new URL(fresh.url).pathname, new URL(original.url).pathname)
  assert.deepEqual(Buffer.from(await (await fetch(fresh.url)).arrayBuffer()), bytes)
  for (const grant of [original, fresh]) {
    const renewal = await audio.grant(caller, id, grant)
    assert(renewal)
    assert.deepEqual({ ...renewal, url: '', expiresAt: 0 }, { ...grant, url: '', expiresAt: 0 })
  }
})

const spots = { analysisVersion: 'astra-6.3-v5', intervals: [{ start: 1, end: 2 }, { start: 3, end: 3.5 }] }
const whole = { analysisVersion: 'astra-6.3-v6', intervals: [{ start: 0.5, end: 3.75 }] }

test('one reviewed commercial can join two fragments without switching any existing playback pin', async () => {
  const id = 'commercial'
  await audio.publish(owner, id, bytes, recording, manifest)
  const original = await audio.grant(caller, id)
  assert(original)
  await audio.correct(owner, id, { ...original, ...spots })
  const review = await audio.grant(caller, id)
  assert(review)
  assert.match(review.recordingId, /^review-/)
  assert.partialDeepStrictEqual(review, spots)
  await audio.extendSpots(owner, id, { ...review, ...whole })
  const latest = await audio.grant(caller, id)
  assert(latest)
  assert.partialDeepStrictEqual(latest, whole)
  assert.equal(new Set([original.recordingId, review.recordingId, latest.recordingId]).size, 3)
  assert.equal(latest.digest, original.digest)
  assert.equal(latest.objectVersion, original.objectVersion)
  assert.equal(new URL(latest.url).pathname, new URL(original.url).pathname)
  assert.deepEqual(Buffer.from(await (await fetch(latest.url)).arrayBuffer()), bytes)
  for (const pin of [original, review, latest]) {
    const renewal = await audio.grant(caller, id, pin)
    assert(renewal)
    assert.deepEqual({ ...renewal, url: '', expiresAt: 0 }, { ...pin, url: '', expiresAt: 0 })
  }
})

test('only an expansion anchored to all the verified v5 skips can publish once under the live pilot gate', async () => {
  const id = 'fragments'
  await audio.publish(owner, id, bytes, recording, { ...manifest, ...spots })
  const base = await audio.grant(caller, id)
  assert(base)
  const input = { ...base, ...whole }
  const other = '22222222-2222-2222-2222-222222222222'
  await assert.rejects(audio.extendSpots(other, id, input))
  await assert.rejects(audio.extendSpots(owner, 'missing', input))
  const transferred = createPreparedAudio(storage, async () => ({ listenerId: other }), async () => true)
  await assert.rejects(transferred.extendSpots(owner, id, input))
  for (const mismatch of [
    { recordingId: 'other' }, { digest: '0'.repeat(64) }, { objectVersion: 'other' },
    { durationSeconds: 5 }, { version: 2 }, { analysisVersion: 'test' },
    { intervals: [] }, { intervals: spots.intervals }, { intervals: [{ start: 1, end: 2.5 }] },
    { intervals: [{ start: 1.1, end: 3.75 }] }, { intervals: [{ start: 0, end: 3.4 }] },
    { intervals: [{ start: 0, end: 0.25 }, ...whole.intervals] },
    { intervals: [{ start: 0, end: 2.5 }, { start: 2.5, end: 3.75 }] },
    { intervals: [{ start: 0, end: 5 }] },
  ]) await assert.rejects(audio.extendSpots(owner, id, { ...input, ...mismatch }), /Cannot extend spots/)
  await gate(false)
  try {
    await assert.rejects(audio.extendSpots(owner, id, input), { name: 'TransactionCanceledException' })
  } finally {
    await gate(true)
  }
  assert.partialDeepStrictEqual(await audio.grant(caller, id), spots)
  await audio.extendSpots(owner, id, input)
  await assert.rejects(audio.extendSpots(owner, id, input), { name: 'TransactionCanceledException' })
  await assert.rejects(audio.extendSpots(owner, id, { ...input, intervals: [{ start: 0, end: 4 }] }),
    { name: 'TransactionCanceledException' })
  const latest = await audio.grant(caller, id)
  assert(latest)
  assert.partialDeepStrictEqual(latest, whole)
  await assert.rejects(audio.extendSpots(owner, id, { ...latest, intervals: [{ start: 0, end: 4 }] }))
  assert.partialDeepStrictEqual(await audio.grant(caller, id, base), spots)
})

test('a caller cannot repair a wrong review pin while authorization is in flight', async () => {
  const id = 'in-flight'
  await audio.publish(owner, id, bytes, recording, manifest)
  const original = await audio.grant(caller, id)
  assert(original)
  await audio.correct(owner, id, { ...original, ...spots })
  const base = await audio.grant(caller, id)
  assert(base)
  const input = { ...original, ...whole }
  const write = audio.extendSpots(owner, id, input)
  input.recordingId = base.recordingId
  await assert.rejects(write)
  await audio.extendSpots(owner, id, input)
  const latest = await audio.grant(caller, id)
  assert(latest)
  const pin = { ...latest, digest: '0'.repeat(64) }
  const renewal = audio.grant(caller, id, pin)
  pin.digest = latest.digest
  assert.equal(await renewal, null)
})

test('an unavailable or invalid spot revision leaves v5 audible as before and cannot renew a v6 pin', async () => {
  const id = 'revision-fallback'
  const another = 'same-bytes'
  for (const episodeId of [id, another]) {
    await audio.publish(owner, episodeId, bytes, recording, manifest)
    const original = await audio.grant(caller, episodeId)
    assert(original)
    await audio.correct(owner, episodeId, { ...original, ...spots })
  }
  const base = await audio.grant(caller, id)
  assert(base)
  const input = { ...base, ...whole }
  await assert.rejects(audio.extendSpots(owner, another, input))
  await audio.extendSpots(owner, id, input)
  const latest = await audio.grant(caller, id)
  assert(latest)
  assert.partialDeepStrictEqual(latest, whole)
  assert.equal(await audio.grant(caller, another, latest), null)
  const other = '22222222-2222-2222-2222-222222222222'
  assert.equal(await audio.grant({ identity: { sub: other, claims: { sub: other } } }, id, latest), null)
  for (const mismatch of [{ digest: '0'.repeat(64) }, { recordingId: 'other' }, { objectVersion: 'other' }]) {
    assert.equal(await audio.grant(caller, id, { ...latest, ...mismatch }), null)
  }
  for (const fault of ['unavailable', 'missing', 'wrong episode', 'wrong owner', 'wrong version', 'clipped']) {
    let attempts = 0
    const impaired = createPreparedAudio({
      ...storage,
      async read(listenerId, key) {
        const row = await storage.read(listenerId, key)
        if (row?.manifest.analysisVersion !== whole.analysisVersion) return row
        attempts++
        if (fault === 'unavailable') throw new Error('Unavailable')
        if (fault === 'missing') return undefined
        if (fault === 'wrong episode') return { ...row, correctionFor: another }
        if (fault === 'wrong owner') return { ...row, listenerId: other }
        if (fault === 'wrong version') return { ...row, objectVersion: 'other' }
        return { ...row, manifest: { ...row.manifest, intervals: [{ start: 0, end: 2 }] } }
      },
    }, async () => ({ listenerId: owner }), async () => true)
    assert.partialDeepStrictEqual(await impaired.grant(caller, id, base), spots)
    assert.equal(attempts, 0)
    assert.partialDeepStrictEqual(await impaired.grant(caller, id), { ...spots, recordingId: base.recordingId })
    assert.equal(await impaired.grant(caller, id, latest), null)
  }
})

test('the pilot gate protects a single correction against duplicate and conflicting writes', async () => {
  const id = 'one-review'
  await audio.publish(owner, id, bytes, recording, manifest)
  const original = await audio.grant(caller, id)
  assert(original)
  const input = { ...original, intervals: [{ start: 0, end: 1 }] }
  await gate(false)
  await assert.rejects(audio.correct(owner, id, input), { name: 'TransactionCanceledException' })
  await gate(true)
  await audio.correct(owner, id, input)
  await assert.rejects(audio.correct(owner, id, input), { name: 'TransactionCanceledException' })
  await assert.rejects(audio.correct(owner, id, { ...input, intervals: [{ start: 1, end: 2 }] }),
    { name: 'TransactionCanceledException' })
  assert.deepEqual((await audio.grant(caller, id))?.intervals, input.intervals)
})

test('only a verified nonempty correction of an empty result on the exact owned source can publish', async () => {
  const id = 'scope'
  await audio.publish(owner, id, bytes, recording, manifest)
  const original = await audio.grant(caller, id)
  assert(original)
  const input = { ...original, intervals: [{ start: 0, end: 1 }] }
  const other = '22222222-2222-2222-2222-222222222222'
  const transferred = createPreparedAudio(storage, async () => ({ listenerId: other }), async () => true)
  await assert.rejects(transferred.correct(owner, id, input))
  await assert.rejects(audio.correct(other, id, input))
  await assert.rejects(audio.correct(owner, 'missing', input))
  for (const mismatch of [
    { objectVersion: 'other' }, { recordingId: 'other' }, { digest: '0'.repeat(64) }, { durationSeconds: 5 },
    { intervals: [] }, { intervals: [{ start: 0, end: 5 }] },
  ]) await assert.rejects(audio.correct(owner, id, { ...input, ...mismatch }))
  await audio.publish(owner, 'nonempty', bytes, recording, input)
  await assert.rejects(audio.correct(owner, 'nonempty', input))
  await audio.correct(owner, id, input)
  const corrected = await audio.grant(caller, id)
  assert(corrected)
  assert.equal(await audio.grant({ identity: { sub: other, claims: { sub: other } } }, id, corrected), null)
  assert.equal(await transferred.grant(caller, id, corrected), null)
  assert.equal(await audio.grant(caller, 'nonempty', corrected), null)
  assert.equal(await audio.grant(caller, id, { ...corrected, objectVersion: 'other' }), null)
  assert.equal(await audio.grant(caller, id, { ...corrected, recordingId: 'other' }), null)
})

test('an unavailable or invalid correction leaves original playback intact and never changes a pin', async () => {
  const id = 'fallback'
  await audio.publish(owner, id, bytes, recording, manifest)
  const original = await audio.grant(caller, id)
  assert(original)
  await audio.correct(owner, id, { ...original, intervals: [{ start: 1, end: 2 }] })
  const corrected = await audio.grant(caller, id)
  assert(corrected)
  for (const fault of ['unavailable', 'missing', 'wrong episode', 'invalid interval']) {
    let attempts = 0
    const impaired = createPreparedAudio({
      ...storage,
      async read(listenerId, key) {
        if (key === id) return storage.read(listenerId, key)
        attempts++
        if (fault === 'unavailable') throw new Error('Unavailable')
        if (fault === 'missing') return undefined
        const row = await storage.read(listenerId, key)
        assert(row)
        if (fault === 'wrong episode') return { ...row, correctionFor: 'other' }
        return { ...row, manifest: { ...row.manifest, intervals: [{ start: 2, end: 1 }] } }
      },
    }, async () => ({ listenerId: owner }), async () => true)
    assert.deepEqual((await impaired.grant(caller, id, original))?.intervals, [])
    assert.equal(attempts, 0)
    assert.deepEqual((await impaired.grant(caller, id))?.intervals, [])
    assert.equal(await impaired.grant(caller, id, corrected), null)
  }
})

test('a correction never uploads audio and ends with the original object or its deadline', async context => {
  const id = 'short-lived'
  const source = { ...recording, recordingId: id }
  await audio.publish(owner, id, bytes, source, { ...manifest, ...source })
  const original = await audio.grant(caller, id)
  const row = await storage.read(owner, id)
  assert(original && row)
  const operator = createPreparedAudio({
    ...storage, async upload() { assert.fail('a correction must never upload') },
  }, async () => ({ listenerId: owner }), async () => true)
  await operator.correct(owner, id, { ...original, ...spots })
  const corrected = await audio.grant(caller, id)
  assert(corrected)
  await operator.extendSpots(owner, id, { ...corrected, ...whole })
  assert.deepEqual(await storage.read(owner, id), row)
  const latest = await audio.grant(caller, id)
  assert(latest)
  assert.partialDeepStrictEqual(latest, whole)
  const end = row.expires * 1000
  context.mock.timers.enable({ apis: ['Date'], now: end - 1000 })
  assert.equal((await audio.grant(caller, id, corrected))?.expiresAt, row.expires)
  assert.equal((await audio.grant(caller, id, latest))?.expiresAt, row.expires)
  context.mock.timers.tick(1000)
  assert.equal(await audio.grant(caller, id), null)
  assert.equal(await audio.grant(caller, id, corrected), null)
  assert.equal(await audio.grant(caller, id, latest), null)
  await assert.rejects(operator.extendSpots(owner, id, { ...corrected, ...whole }), /Cannot extend spots/)
  context.mock.timers.reset()
  await s3.send(new DeleteObjectCommand({ Bucket, Key: owner + '/' + id }))
  assert.equal(await audio.grant(caller, id), null)
  assert.equal(await audio.grant(caller, id, corrected), null)
  assert.equal(await audio.grant(caller, id, latest), null)
})

test('prepared markers enumerate owned edits through sparse pages without granting media', async () => {
  Object.assign(process.env, {
    AWS_ENDPOINT_URL_DYNAMODB: config.endpoint, AWS_ENDPOINT_URL_S3: config.endpoint,
    AWS_REGION: config.region, AWS_ACCESS_KEY_ID: 'fixture', AWS_SECRET_ACCESS_KEY: 'fixture',
    PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName,
    PLAYBACK_EPISODES_TABLE: 'Episodes', AD_SKIPPING_GATE_TABLE: 'Gate',
  })
  const id = 'ready-marker'
  await gate(true)
  await audio.publish(owner, id, bytes, recording, {
    ...manifest, version: 2, timeline: { sourceDurationSeconds: 4, removed: [] },
  })
  const row = await storage.read(owner, id)
  assert(row)
  const { verifyMarkers } = await import('./episodes')
  await verifyMarkers(db, TableName, row)
})
