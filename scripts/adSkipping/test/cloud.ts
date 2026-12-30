import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { CreateTableCommand, DeleteItemCommand, DynamoDBClient, PutItemCommand, ScanCommand } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'
import { createRemovalHandler } from '../../../amplify/favoriteJobs/requests.ts'
import { createFavoriteRefresh } from '../../../amplify/favoriteJobs/refresh.ts'
import { FavoriteQueue, minute, type Control } from '../../../amplify/favoriteJobs/queue.ts'
import { admissionChecks, authorizedShow, authorizedSource, releaseOf, sourceChecks } from '../../../amplify/favoriteJobs/source.ts'
import { S3Client } from '@aws-sdk/client-s3'
import { runSchedule } from '../worker.ts'
import { drain } from '../cloud/controller.ts'
import { request } from './astra.ts'

assert.match(process.env.AWS_ENDPOINT_URL ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
const db = new DynamoDBClient({})
const s3 = new S3Client({ forcePathStyle: true })
const owner = '11111111-1111-1111-1111-111111111111'
const gate = 'pilot-gate'
const config = {
  owner, jobs: 'test-jobs', instance: 'host', recordings: 'prepared', episodes: 'episodes', podcasts: 'podcasts',
  gate, bucket: 'pilot-audio', index: 'listingByDate', publisher: 'unused', region: 'us-east-1',
}
const queue = new FavoriteQueue(db, config.jobs, owner)
let now = Date.parse('2026-09-02T00:00:00Z')
const show = 'a'.repeat(64)
const feedUrl = 'https://publisher.example/verified'
const podcast = { id: show, listenerId: owner, favoriteOrder: 0, title: 'Verified Show', feedUrl }
const release = (key: string) => ({ id: show + ':' + key.repeat(32), listenerId: owner, podcastId: show,
  title: 'Public episode', listing: owner, publishedAt: new Date(now).toISOString(), enclosureUrl: origin + '/recording' })
let downloads = 0
const server = createServer((_req, res) => {
  downloads++
  res.end(readFileSync(new URL('./pilot/review.mp3', import.meta.url)))
})
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
after(() => server.close())
const address = server.address()
assert(address && typeof address === 'object')
const origin = 'http://publisher.example:' + address.port
const fetch = globalThis.fetch
let searches = 0
globalThis.fetch = async input => {
  assert.equal(new URL(String(input)).hostname, 'itunes.apple.com')
  searches++
  return Response.json({ results: [{ feedUrl }] })
}
after(() => { globalThis.fetch = fetch })
let starts = 0
const host = { id: 'host', status: async () => 'stopped', start: async () => { starts++ }, stop: async () => assert.fail() }
const refresh = createFavoriteRefresh(config, db, host, () => now)
const put = (TableName: string, item: object) => db.send(new PutItemCommand({ TableName, Item: marshall(item) }))
await db.send(new CreateTableCommand({
  TableName: config.jobs, BillingMode: 'PAY_PER_REQUEST',
  AttributeDefinitions: [{ AttributeName: 'listenerId', AttributeType: 'S' }, { AttributeName: 'id', AttributeType: 'S' }],
  KeySchema: [{ AttributeName: 'listenerId', KeyType: 'HASH' }, { AttributeName: 'id', KeyType: 'RANGE' }],
}))
await put(gate, { id: 'pilot', owner, enabled: true })
await put(config.podcasts, podcast)
const control: Control = { mode: 'active', instance: 'host', generation: 0, phase: 'idle',
  calendar: { at: now - minute, through: now - minute, since: { [show]: now - minute } } }
await put(config.jobs, { id: 'control', listenerId: owner, state: control, revision: 1 })

void test('hourly refresh and manual replay produce one owner job, one launch and an immutable recording', async () => {
  const first = release('1')
  await put(config.episodes, first)
  await refresh([{ ...podcast, listenerId: 'other' }], [first], false)
  assert.equal(searches, 0)
  assert.equal(starts, 0)
  await refresh([podcast], [], true)
  assert.equal(starts, 1)
  assert.equal(searches, 1)
  const [queued] = await queue.due(now)
  assert.equal(queued.episode, first.id)
  const data = await db.send(new ScanCommand({ TableName: config.jobs }))
  assert.equal(JSON.stringify(data.Items).includes('publisher.example'), false)
  const clock = () => now
  let attempts = 0
  await drain(queue, config, async work => {
    const job = work.job!
    assert.equal(job.episode, first.id)
    attempts++
    const favorite = await authorizedShow(db, config, job.show)
    assert(favorite)
    const source = await authorizedSource(db, config, favorite, job.episode, job.published)
    assert(source)
    const result = await runSchedule({
      owner, episodes: config.episodes, podcasts: config.podcasts, TableName: config.recordings, Bucket: config.bucket,
      index: 'never-query-the-full-library', activatedAt: job.published, approvedShows: { [job.show]: 'ordinary' },
      favoriteFeedHash: job.feedHash,
    }, {
      db, s3, now: clock, resolve: async () => '127.0.0.1', connect: () => ({
        request: method => request(method), readTurn: async () => '{"complete":true,"candidates":[]}', close() {},
      }),
      target: { ...source, authorize: () => queue.owns(job, now),
        checks: () => [...sourceChecks(config, source), queue.fence(job, now)] },
    })
    if (result.published !== 1 || !result.disposition?.ready) throw new Error('Synthetic publication failed')
    return { state: 'published' }
  }, async () => true, clock)
  assert.equal(attempts, 1)
  assert.equal(downloads, 1)
  assert.equal((await queue.control())?.phase, 'stopping')
  assert.deepEqual(await queue.due(now), [])
  assert(await queue.seen(first.id))
  await refresh([podcast], [first], false)
  assert.equal(starts, 1)
  assert.equal(searches, 2)
})

void test('deny private, paid and stale feeds before worker dispatch and recover an expired claim', async () => {
  now += minute
  const item = release('2')
  await put(config.episodes, item)
  const n = searches
  for (const changes of [{ feedUrl: feedUrl + '?token=secret' }, { title: 'Paid edition' }, { favoriteOrder: null }]) {
    await put(config.podcasts, { ...podcast, ...changes })
    await refresh([podcast], [item], false)
  }
  assert.equal(searches, n)
  assert.deepEqual(await queue.due(now), [])
  await put(config.podcasts, { ...podcast, feedUrl: feedUrl + '/other' })
  await refresh([podcast], [item], false)
  assert.deepEqual(await queue.due(now), [])
  await put(config.podcasts, podcast)
  await refresh([podcast], [item], false)
  const [candidate] = await queue.due(now)
  const first = await queue.claim(candidate, now)
  assert(first)
  assert.equal(await queue.claim(candidate, now), undefined)
  await queue.renew(first, now + minute)
  now += 30 * minute
  assert.deepEqual(await queue.due(now), [])
  now += minute
  const second = await queue.claim((await queue.due(now))[0], now)
  assert(second)
  assert.equal(await queue.owns(first, now), false)
  await assert.rejects(queue.finish(first, now, 'published'))
  await queue.defer(second, now, now + minute, true)
  assert.deepEqual(await queue.due(now), [])
  now += minute
  const last = await queue.claim((await queue.due(now))[0], now)
  assert(last)
  assert.equal(last.attempts, 2)
  await queue.finish(last, now, 'excluded')
  assert.deepEqual(await queue.due(now), [])
  assert.equal(downloads, 1)
})

void test('probe and maintenance never consume a recording, missing login keeps pending work and stops more starts', async () => {
  now += minute
  const third = release('3')
  await put(config.episodes, third)
  await refresh([podcast], [third], false)
  assert.equal((await queue.due(now)).length, 1)
  const boot = async (mode: Control['mode']) => {
    await queue.change(s => ({ ...s, mode, phase: 'starting', started: now }))
    const inputs: string[] = []
    await drain(queue, config, async input => {
      inputs.push(input.job ? 'work' : 'probe')
      return { state: input.job ? 'login' : 'verified' }
    }, async () => true, () => now)
    return inputs
  }
  assert.deepEqual(await boot('maintenance'), [])
  await queue.change(s => ({ ...s, mode: 'probe', phase: 'idle' }))
  await refresh([podcast], [], false)
  assert.equal((await queue.control())?.phase, 'starting')
  assert.equal((await queue.due(now)).length, 1)
  assert.deepEqual(await boot('probe'), ['probe'])
  assert.equal((await queue.control())?.verifiedAt, now)
  assert.equal((await queue.control())?.mode, 'off')
  assert.deepEqual(await boot('active'), ['work'])
  assert.equal((await queue.control())?.mode, 'login')
  const [deferred] = await queue.due(now)
  assert.equal(deferred.attempts, 0)
  const before = starts
  await assert.rejects(refresh([podcast], [], true), /needs attention/)
  assert.equal(starts, before)
  assert.equal(downloads, 1)
})

void test('eligibility and lease loss during analysis cannot commit ready data', async () => {
  const [item] = await queue.due(now)
  const job = await queue.claim(item, now)
  assert(job)
  const favorite = await authorizedShow(db, config, job.show)
  assert(favorite)
  const source = await authorizedSource(db, config, favorite, job.episode, job.published)
  assert(source)
  const report = await runSchedule({
    owner, episodes: config.episodes, podcasts: config.podcasts, TableName: config.recordings, Bucket: config.bucket,
    index: 'unused', activatedAt: job.published, approvedShows: { [job.show]: 'ordinary' }, favoriteFeedHash: job.feedHash,
  }, {
    db, s3, now: () => now, resolve: async () => '127.0.0.1',
    connect: () => ({
      request: method => request(method),
      async readTurn() {
        await queue.defer(job, now, now + minute)
        return '{"complete":true,"candidates":[]}'
      },
      close() {},
    }),
    // Simulate a stale worker whose last optimistic authorization read passed.
    // The transaction itself must fence the write.
    target: { ...source, authorize: async () => true, checks: () => [...sourceChecks(config, source), queue.fence(job, now)] },
  })
  assert.equal(report.failed, 1)
  assert.equal(report.published, 0)
})

void test('a pre-existing publication is remembered across recording expiry', async () => {
  now += minute
  const done = release('4')
  const key = { listenerId: owner, episodeId: done.id }
  await put(config.episodes, done)
  await put(config.recordings, { ...key, status: 'ready' })
  await queue.change(s => ({ ...s, mode: 'active', phase: 'idle' }))
  await refresh([podcast], [done], false)
  assert(await queue.seen(done.id))
  await db.send(new DeleteItemCommand({ TableName: config.recordings, Key: marshall(key) }))
  await refresh([podcast], [done], false)
  assert(!(await queue.due(now)).some(j => j.episode === done.id))
  assert.equal(downloads, 2)
})

void test('one explicit request admits an older public nonfavorite, with private live status through publication', async () => {
  const other = '22222222-2222-2222-2222-222222222222'
  const item = { ...release('5'), publishedAt: '2025-01-01T00:00:00.000Z' }
  const listener = (sub: string) => ({ sub, claims: { sub } })
  const identity = listener(owner)
  const handler = createRemovalHandler(config, db, host, () => now)
  const ask = { fieldName: 'requestAdRemoval', identity, arguments: { episodeId: item.id } }
  const status = { info: { fieldName: 'adRemovalJobs' }, identity }
  const jobs = async () => JSON.parse((await handler(status))!).jobs.filter((j: { episodeId: string }) => j.episodeId === item.id)
  const before = starts
  await put(config.podcasts, { ...podcast, favoriteOrder: null })
  await put(config.episodes, item)
  assert.equal(await handler({ ...ask, identity: listener(other) }), null)
  assert.equal(await handler({ ...status, identity: listener(other) }), null)
  assert.equal(await handler({ ...ask, identity: { sub: owner, claims: { sub: other } } }), null)
  assert.equal(await handler({ ...ask, arguments: { episodeId: 'invalid' } }), null)
  await put(gate, { id: 'pilot', owner, enabled: false })
  assert.equal(await handler(ask), null)
  assert.equal(await handler(status), null)
  await put(gate, { id: 'pilot', owner, enabled: true })
  await put(config.episodes, { ...item, listenerId: other })
  assert.equal(await handler(ask), null)
  await put(config.episodes, { ...item, enclosureUrl: item.enclosureUrl + '?token=secret' })
  assert.equal(await handler(ask), 'unavailable')
  await put(config.episodes, item)
  await put(config.podcasts, { ...podcast, feedUrl: feedUrl + '/private' })
  assert.equal(await handler(ask), 'unavailable')
  await put(config.podcasts, { ...podcast, favoriteOrder: null })
  assert.equal(await authorizedShow(db, config, show), undefined)
  assert.equal(starts, before)
  const calendar = (await queue.control())?.calendar
  assert.equal(await handler(ask), 'queued')
  assert.equal(await handler(ask), 'queued')
  assert.equal(starts, before + 1)
  assert.deepEqual((await queue.control())?.calendar, calendar)
  assert.deepEqual(await jobs(), [{ episodeId: item.id, status: 'queued' }])
  const entry = (await queue.due(now)).find(j => j.episode === item.id)!
  const job = await queue.claim(entry, now)
  assert(job?.requestId)
  await queue.change(s => ({ ...s, phase: 'running', beat: now }))
  assert.deepEqual(await jobs(), [{ episodeId: item.id, status: 'processing' }])
  await put(config.episodes, { ...item, listenerId: other })
  assert.deepEqual(await jobs(), [])
  await put(config.episodes, item)
  const approved = await authorizedShow(db, config, show, true)
  assert(approved)
  const source = await authorizedSource(db, config, approved, item.id, job.published)
  assert(source)
  const report = await runSchedule({
    owner, episodes: config.episodes, podcasts: config.podcasts, TableName: config.recordings, Bucket: config.bucket,
    index: 'unused', activatedAt: job.published, approvedShows: { [show]: 'ordinary' }, favoriteFeedHash: job.feedHash,
  }, {
    db, s3, now: () => now, resolve: async () => '127.0.0.1',
    connect: () => ({ request: method => request(method), readTurn: async () => '{"complete":true,"candidates":[]}', close() {} }),
    target: { ...source, requestId: job.requestId, authorize: () => queue.owns(job, now),
      checks: () => [...sourceChecks(config, source), queue.fence(job, now)] },
  })
  assert.equal(report.published, 1)
  await queue.finish(job, now, 'published')
  assert.deepEqual(await jobs(), [])
  assert.equal(await handler(ask), 'existing')
  assert.equal(starts, before + 1)
})

void test('an explicit request upgrades pending automatic work and retries a wake after shutdown', async () => {
  const item = release('6')
  const identity = { sub: owner, claims: { sub: owner } }
  const ask = { fieldName: 'requestAdRemoval', identity, arguments: { episodeId: item.id } }
  const status = { fieldName: 'adRemovalJobs', identity }
  await put(config.episodes, item)
  await put(config.podcasts, podcast)
  await queue.change(s => ({ ...s, phase: 'stopping', stopping: now }))
  const approved = await authorizedShow(db, config, show)
  assert(approved)
  const source = await authorizedSource(db, config, approved, item.id, item.publishedAt)
  assert(source)
  await queue.enqueue(releaseOf(source), admissionChecks(config, source))
  const automatic = await queue.claim((await queue.pending(item.id))!, now)
  assert(automatic)
  await queue.defer(automatic, now, now + minute)
  await put(config.podcasts, { ...podcast, favoriteOrder: null })
  let state = 'stopping'
  const before = starts
  const handler = createRemovalHandler(config, db, { ...host, status: async () => state }, () => now)
  assert.equal(await handler(ask), 'queued')
  const upgraded = await queue.pending(item.id)
  assert(upgraded?.requestId)
  assert.equal(upgraded.attempts, 1)
  assert.equal(upgraded.due, now + minute)
  assert.equal(await handler(ask), 'queued')
  assert.equal((await queue.pending(item.id))?.requestId, upgraded.requestId)
  now += minute
  assert(await handler(status))
  assert.equal(starts, before)
  state = 'stopped'
  assert(await handler(status))
  assert.equal(starts, before + 1)
  assert(await handler(status))
  assert.equal(starts, before + 1)
})
