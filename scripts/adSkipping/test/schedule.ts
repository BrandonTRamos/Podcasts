import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { CreateTableCommand, DeleteItemCommand, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'
import { CreateBucketCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { adSkippingEligible } from '../../../amplify/data/adSkipping.ts'
import { createPreparedAudio } from '../../../amplify/preparedAudio/audio.ts'
import { awsAudioStorage } from '../../../amplify/preparedAudio/aws.ts'
import { openQueue, BudgetPaused } from '../queue.ts'
import { Transient } from '../appServer.ts'
import { runSchedule } from '../worker.ts'
import { request as sessionReply } from './astra.ts'

assert.match(process.env.AWS_ENDPOINT_URL ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
const db = new DynamoDBClient({})
const s3 = new S3Client({ forcePathStyle: true })
const Bucket = 'pilot-audio'
const TableName = 'prepared'
const episodes = 'episodes'
const podcasts = 'podcasts'
const index = 'listingByDate'
const owner = '11111111-1111-1111-1111-111111111111'
const activatedAt = '2026-01-01T00:00:00.000Z'
const config = { Bucket, TableName, episodes, podcasts, index, owner, activatedAt }
const storage = awsAudioStorage({ s3, db, Bucket, TableName })
const audio = createPreparedAudio(storage, async () => ({ listenerId: owner }), adSkippingEligible)
const caller = { identity: { sub: owner, claims: { sub: owner } } }
const grant = (id: string) => audio.grant(caller, id)

await s3.send(new CreateBucketCommand({ Bucket }))
await s3.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
for (const table of ['pilot-gate', podcasts, episodes, TableName]) {
  const fields = table === TableName ? ['listenerId', 'episodeId'] : ['id']
  const dateKeys = table === episodes ? ['listing', 'publishedAt'] : []
  const keys = (names: string[]) => names.map((AttributeName, i) => ({ AttributeName, KeyType: i ? 'RANGE' as const : 'HASH' as const }))
  await db.send(new CreateTableCommand({
    TableName: table, BillingMode: 'PAY_PER_REQUEST', KeySchema: keys(fields),
    AttributeDefinitions: [...fields, ...dateKeys].map(AttributeName => ({ AttributeName, AttributeType: 'S' })),
    GlobalSecondaryIndexes: dateKeys.length ? [{
      IndexName: index, KeySchema: keys(dateKeys), Projection: { ProjectionType: 'ALL' },
    }] : undefined,
  }))
}

const put = (TableName: string, row: object) => db.send(new PutItemCommand({ TableName, Item: marshall(row) }))
const gate = (enabled: boolean) => put('pilot-gate', { id: 'pilot', owner, enabled })
await gate(true)
const wav = process.env.TMPDIR + '/fixture.wav'
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=8', wav])
const twoWindows = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=481:sample_rate=16000',
  '-b:a', '16k', '-f', 'mp3', '-'], { maxBuffer: 2_000_000 })
const original = readFileSync(wav)
const downloads: string[] = []
const requests: string[] = []
const offline = new Set<string>()
const formats = new Map<string, Buffer>()
const publisher = createServer((req, res) => {
  downloads.push(req.url!)
  if (req.url === '/spots' || req.url === '/review') {
    return res.end(readFileSync(new URL('./pilot' + req.url + '.mp3', import.meta.url)))
  }
  const fixture = formats.get(req.url!)
  if (fixture) return res.end(fixture)
  if (offline.has(req.url!)) return req.socket.destroy()
  const curl = req.headers['user-agent']?.startsWith('curl/')
  requests.push((curl ? 'curl' : 'ordinary') + req.url)
  if (req.url === '/slow-down' || req.url === '/always-limited') return res.writeHead(429).end()
  if (req.url === '/redirect') {
    res.writeHead(302, { Location: '/ok' }).end()
  } else if (req.url === '/broken' || (curl && req.url === '/bad-curl')) {
    res.end('corrupt recording')
  } else if (req.url === '/truncated') {
    res.end(original.subarray(0, original.length / 2))
  } else if (req.url === '/short-response') {
    res.writeHead(206, { 'Content-Range': 'bytes 0-99/1000' }).end(original)
  } else if (req.url === '/unavailable' && curl) {
    res.writeHead(503).end()
  } else res.end(original)
})
await new Promise<void>(resolve => publisher.listen(0, '127.0.0.1', resolve))
after(() => publisher.close())
const address = publisher.address()
assert(address && typeof address === 'object')
const origin = 'http://publisher.example:' + address.port
async function release(id: string, podcastId: string, changes = {}) {
  await put(podcasts, { id: podcastId, listenerId: owner, feedUrl: origin + '/feed/' + podcastId })
  await put(episodes, { id, listenerId: owner, listing: owner, podcastId, publishedAt: activatedAt,
    enclosureUrl: origin + '/' + id, ...changes })
}

const turns: unknown[][] = []
let revoke = false
const connect = () => ({
  request: (method: string) => sessionReply(method),
  async readTurn() {
    if (revoke) await gate(false)
    return JSON.stringify({ complete: true, candidates: turns.shift() })
  },
  close() {},
})
const run = async (approvedShows: Record<string, 'ordinary' | 'curl'>) => {
  const { published, failed } = await runSchedule({ ...config, approvedShows }, { db, s3, connect, resolve: async () => '127.0.0.1' })
  return { published, failed }
}

const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const pcm = (path: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:a:0', '-f', 's16le', '-'],
  { maxBuffer: 4_000_000 })

void test('a scheduled run publishes the remaining WAV samples after an opening break over continuous audio', async () => {
  await release('first', 'news')
  const ad = { start: 0, end: 2, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }
  turns.push([ad])
  assert.deepEqual(await run({ news: 'ordinary' }), { published: 1, failed: 0 })
  const result = await grant('first')
  assert(result)
  assert.equal(result.version, 2)
  assert.equal(result.durationSeconds, 6)
  assert.deepEqual(result.intervals, [])
  assert.deepEqual(result.timeline, { sourceDurationSeconds: 8, removed: [{ start: 0, end: 2 }] })
  const ready = await storage.read(owner, 'first')
  assert(ready?.manifest.timelineDigest)
  assert(!('timeline' in ready.manifest))
  assert.deepEqual(ready.manifest.intervals, [])
  assert.equal(turns.length, 0)
  assert.equal(new URL(result.url).origin, process.env.AWS_ENDPOINT_URL)
  const edited = Buffer.from(await (await fetch(result.url)).arrayBuffer())
  assert.equal(result.digest, digest(edited))
  assert.equal(result.recordingId, 'sha256-' + digest(edited))
  assert.notEqual(result.digest, digest(original))
  const file = process.env.TMPDIR + '/opening.wav'
  writeFileSync(file, edited)
  assert(pcm(file).equals(pcm(wav).subarray(2 * 44_100 * 2)))
})

void test('only subscribed owner releases since activation and explicitly approved for analysis are sent, once', async () => {
  downloads.length = 0
  const other = '22222222-2222-2222-2222-222222222222'
  await release('history', 'news', { publishedAt: '2025-12-31T23:59:59.999Z' })
  await release('upcoming', 'news', { publishedAt: '2099-01-01T00:00:00.000Z' })
  await release('theirs', 'news', { listenerId: other, listing: other })
  await release('misindexed', 'news', { listenerId: other })
  await release('wrong-parent', 'foreign')
  await put(podcasts, { id: 'foreign', listenerId: other })
  for (const id of ['private', 'paid', 'unknown']) await release(id, id)
  const approved = { news: 'ordinary', foreign: 'ordinary', paid: 'ordinary' } as const
  turns.push([])
  assert.deepEqual(await run({}), { published: 0, failed: 0 })
  assert.deepEqual(await run(approved), { published: 1, failed: 0 })
  assert.deepEqual(await run(approved), { published: 0, failed: 0 })
  assert.deepEqual(downloads, ['/paid'])
  assert.deepEqual((await grant('paid'))?.intervals, [])
  assert.equal(await grant('private'), null)
  assert.equal(await grant('wrong-parent'), null)
})

void test('revocation during the first pass prevents another audio turn, publication and further downloads', async () => {
  downloads.length = 0
  formats.set('/revoked', twoWindows)
  await release('revoked', 'interviews')
  await release('next', 'interviews', { publishedAt: '2026-01-02T00:00:00.000Z' })
  turns.push([{ start: 0, end: 2, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }], [])
  revoke = true
  try {
    assert.deepEqual(await run({ interviews: 'ordinary' }), { published: 0, failed: 1 })
    assert.deepEqual(await run({ interviews: 'ordinary' }), { published: 0, failed: 0 })
    assert.deepEqual(downloads, ['/revoked'])
    assert.equal(turns.length, 1)
  } finally {
    turns.length = 0
    revoke = false
    await gate(true)
  }
  assert.equal(await grant('revoked'), null)
})

void test('a tested show uses curl, with ordinary retrieval only on HTTP or decode failure', async () => {
  requests.length = 0
  for (const id of ['redirect', 'bad-curl', 'unavailable']) await release(id, 'tested', { durationSeconds: 300 })
  turns.push([], [], [])
  assert.deepEqual(await run({ tested: 'curl' }), { published: 3, failed: 0 })
  assert.deepEqual(requests.sort(), [
    'curl/redirect', 'curl/ok', 'curl/bad-curl', 'ordinary/bad-curl', 'curl/unavailable', 'ordinary/unavailable',
  ].sort())
  assert.equal(turns.length, 0)
  assert.equal((await grant('redirect'))?.durationSeconds, 8)
})

void test('corrupt, truncated and partial sources never reach Astra or playback and leave no temp files', async () => {
  const ids = ['broken', 'truncated', 'short-response']
  for (const id of ids) await release(id, 'invalid')
  turns.push([])
  assert.deepEqual(await run({ invalid: 'ordinary' }), { published: 0, failed: 3 })
  for (const id of ids) assert.equal(await grant(id), null)
  assert.equal(turns.length, 1)
  turns.length = 0
  assert.deepEqual(readdirSync(process.env.TMPDIR!).filter(name => name.startsWith('tincan-')), [])
})

void test('the timer command defaults to no work and respects the clip concurrency override', () => {
  for (const override of [undefined, '4']) {
    const env = override ? { CLIP_CONCURRENCY: override } : {}
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/adSkipping/schedule.ts'], {
      encoding: 'utf8', env: {
        ...process.env, ...env, ACTIVATED_AT: activatedAt, PREPARED_AUDIO_LISTENER_ID: owner,
        PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName,
        PLAYBACK_EPISODES_TABLE: episodes, PODCASTS_TABLE: podcasts, EPISODES_DATE_INDEX: index,
      },
    })
    assert.partialDeepStrictEqual(JSON.parse(stdout), { published: 0, failed: 0, clipConcurrency: override ? 4 : 6 })
  }
})

const day = 86_400_000
let now = Date.now()
const clock = () => now
const poll = (show: string, options = {}) => runSchedule({
  ...config, approvedShows: { [show]: 'ordinary' }, ...options,
}, { db, s3, connect, now: clock, resolve: async () => '127.0.0.1' })

void test('checkpoint overlaps late index writes, skips older history and remembers playback TTL deletion', async () => {
  await release('prepared', 'daily')
  turns.push([])
  assert.equal((await poll('daily')).published, 1)
  await release('late', 'daily', { publishedAt: new Date(now - 60_000).toISOString() })
  await release('backfill', 'daily', { publishedAt: new Date(now - 2 * day).toISOString() })
  downloads.length = 0
  turns.push([])
  assert.equal((await poll('daily')).published, 1)
  assert.deepEqual(downloads, ['/late'])
  await db.send(new DeleteItemCommand({ TableName, Key: marshall({ listenerId: owner, episodeId: 'prepared' }) }))
  await db.send(new DeleteItemCommand({ TableName: episodes, Key: marshall({ id: 'backfill' }) }))
  now += 31 * day
  // Changing the approval list causes rediscovery from activation, even after TTL removal.
  const report = await runSchedule({ ...config, approvedShows: { daily: 'ordinary', added: 'ordinary' } },
    { db, s3, connect, now: clock, resolve: async () => '127.0.0.1' })
  assert.equal(report.expired, 2)
  assert(!downloads.includes('/prepared'))
  now = Date.now()
})

const media = () => readdirSync(process.env.HOME!, { recursive: true })
  .filter(file => /\/(recording|decoded\.pcm|source|\d+\.mp3|edited\.[a-z0-9]+|chapters\.ffmeta)$/.test(String(file)))

void test('an all-ad result cannot replace the episode with an empty recording', async () => {
  now += day
  await release('empty', 'all-ad')
  turns.push([{ start: 0, end: 8, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }])
  const report = await poll('all-ad')
  assert.partialDeepStrictEqual(report, { published: 0, failed: 1, retryable: 1, bytes: 0 })
  assert.equal(await grant('empty'), null)
  assert.deepEqual(media(), [])
})

void test('process death leaves one claim. Only an expired lease allows cleanup and recovery', async () => {
  await release('interrupted', 'recover')
  downloads.length = 0
  const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/adSkipping/test/crash.ts',
    JSON.stringify({ ...config, approvedShows: { recover: 'ordinary' } }), String(now)], { stdio: 'inherit' })
  assert.equal(await new Promise(resolve => child.once('exit', resolve)), 77)
  assert.equal(media().length, 4)
  assert.equal(await grant('interrupted'), null)
  assert.equal((await poll('recover')).processing, 1)
  assert.deepEqual(downloads, ['/interrupted'])
  assert.equal(media().length, 4)
  now += day * 2
  turns.push([])
  const runs = await Promise.all([poll('recover'), poll('recover')])
  assert.equal(runs[0].published + runs[1].published, 1)
  assert.deepEqual(downloads, ['/interrupted', '/interrupted'])
  assert(await grant('interrupted'))
  assert.deepEqual(media(), [])
})

void test('offline failures yield to later work, back off across polls and stop at the attempt limit', async () => {
  downloads.length = 0
  const options = { maxAttempts: 2 }
  for (const id of ['lost', 'stuck']) {
    await release(id, 'radio')
    offline.add('/' + id)
  }
  await release('working', 'radio', { publishedAt: new Date(now - 1_000).toISOString() })
  turns.push([])
  const first = await poll('radio', options)
  assert.partialDeepStrictEqual(first, { published: 1, failed: 2, retryable: 2, backlog: 2, retries: 0 })
  assert(await grant('working'))
  offline.delete('/lost')
  assert.equal((await poll('radio', options)).published, 0)
  assert.equal(downloads.length, 3)
  now += 2 * day
  turns.push([])
  const second = await poll('radio', options)
  assert.partialDeepStrictEqual(second, { published: 1, failed: 1, retries: 2, exhausted: 1, backlog: 0 })
  assert(await grant('lost'))
  now += day
  await poll('radio', options)
  assert.equal(downloads.length, 5)
  offline.delete('/stuck')
  turns.push([])
  assert.equal((await poll('radio', { maxAttempts: 3 })).published, 1)
  assert.deepEqual(downloads.filter(url => url === '/working'), ['/working'])
})

void test('concurrent timers share daily job and model budgets. Limits can be raised or reset at UTC midnight', async () => {
  now += day
  downloads.length = 0
  for (const id of ['budget-one', 'budget-two', 'budget-three']) await release(id, 'budget')
  const options = { dailyJobs: 1, dailyTurns: 2, concurrency: 2 }
  turns.push([], [], [])
  const results = await Promise.all([poll('budget', options), poll('budget', options)])
  assert.equal(results[0].published + results[1].published, 1)
  assert.partialDeepStrictEqual(await poll('budget', options), { paused: true, backlog: 2, pending: 2 })
  assert.equal(downloads.length, 1)
  options.dailyJobs = 3
  options.concurrency = 1
  const resumed = await poll('budget', options)
  assert.partialDeepStrictEqual(resumed, { published: 1, paused: true, backlog: 1, jobsToday: 2, turnsToday: 2 })
  assert.equal(downloads.length, 2)
  now += day
  assert.partialDeepStrictEqual(await poll('budget', options), { published: 1, backlog: 0, jobsToday: 1, turnsToday: 1 })
  assert.equal(new Set(downloads).size, 3)
  assert.equal(turns.length, 0)
})

void test('app-server throttling stops new work across runs and records only aggregate usage', async () => {
  now += day
  downloads.length = 0
  await release('limited', 'quota')
  await release('queued', 'quota')
  const home = process.env.HOME!
  writeFileSync(home + '/astra.ts', readFileSync(new URL('./astra.ts', import.meta.url)))
  writeFileSync(home + '/codex', readFileSync(new URL('./replay.mjs', import.meta.url)), { mode: 0o700 })
  writeFileSync(home + '/limit', '')
  const replay = () => runSchedule({ ...config, approvedShows: { quota: 'ordinary' } },
    { db, s3, now: clock, resolve: async () => '127.0.0.1' })
  try {
    const limited = await replay()
    assert.partialDeepStrictEqual(limited, { failed: 1, paused: true, modelTokens: 33, backlog: 2, clipCapacity: 3 })
    assert.doesNotMatch(JSON.stringify(limited), /private-error|publisher|quota|11111111|limited/)
    now += 15 * 60_000
    assert.equal((await replay()).paused, true)
    assert.equal(downloads.length, 1)
    for (let hour = 0; hour < 7; hour++) {
      now += 60 * 60_000
      assert.partialDeepStrictEqual(await replay(), { failed: 1, paused: true, exhausted: 0, backlog: 2 })
    }
    unlinkSync(home + '/limit')
    now += 15 * 60_000
    assert.equal((await replay()).paused, true)
    assert.equal(downloads.length, 8)
    now += 60 * 60_000
    const resumed = await replay()
    assert.partialDeepStrictEqual(resumed, { published: 2, retries: 2, modelTokens: 66, bytes: original.length * 2 })
    assert.equal(resumed.audioMinutes, 16 / 60)
    assert(resumed.elapsedMs > 0)
    assert.equal(resumed.paused, false)
    assert.equal(resumed.clipCapacity, 3)
  } finally {
    unlinkSync(home + '/codex')
    unlinkSync(home + '/astra.ts')
  }
})

void test('revocation at the final database write leaves the uploaded object unavailable', async () => {
  now += day
  await release('last-moment', 'withdrawn')
  turns.push([])
  const publisherDB = new DynamoDBClient({})
  publisherDB.middlewareStack.add((next, context) => async args => {
    if (['PutItemCommand', 'TransactWriteItemsCommand'].includes(context.commandName!)) await gate(false)
    return next(args)
  }, { step: 'initialize' })
  try {
    const report = await runSchedule({ ...config, approvedShows: { withdrawn: 'ordinary' } },
      { db: publisherDB, s3, connect, now: clock, resolve: async () => '127.0.0.1' })
    assert.equal(await adSkippingEligible(owner), false)
    assert.partialDeepStrictEqual(report, { published: 0, failed: 1 })
  } finally {
    await gate(true)
    publisherDB.destroy()
  }
  assert.equal(await grant('last-moment'), null)
  assert.deepEqual(media(), [])
})

void test('an interrupted upload stays unavailable and recovers the verified object on retry', async () => {
  now += day
  const Bucket = 'interrupted-upload'
  await s3.send(new CreateBucketCommand({ Bucket }))
  await s3.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }))
  const interrupted = new S3Client({ forcePathStyle: true })
  interrupted.middlewareStack.add((next, context) => async args => {
    const response = await next(args)
    if (context.commandName === 'PutObjectCommand') throw new Error('Connection lost after upload')
    return response
  }, { step: 'initialize' })
  await release('upload', 'partial')
  turns.push([], [])
  const options = { ...config, Bucket, approvedShows: { partial: 'ordinary' } as const }
  const services = { db, now: clock, connect, resolve: async () => '127.0.0.1' }
  const objects = awsAudioStorage({ ...options, db, s3 })
  const playback = createPreparedAudio(objects, async () => ({ listenerId: owner }), adSkippingEligible)
  const play = () => playback.grant({ identity: { sub: owner, claims: { sub: owner } } }, 'upload')
  assert.equal((await runSchedule(options, { ...services, s3: interrupted })).failed, 1)
  interrupted.destroy()
  const object = await objects.inspect(owner + '/sha256-' + createHash('sha256').update(original).digest('hex'))
  assert(object)
  assert.equal(await play(), null)
  assert.deepEqual(media(), [])
  now += day
  assert.equal((await runSchedule(options, { ...services, s3 })).published, 1)
  assert.equal((await play())?.objectVersion, object.version)
})

void test('lost acknowledgement on the last attempt reconciles ready without spending another job', async () => {
  now += day
  downloads.length = 0
  await release('ack', 'uncertain')
  turns.push([])
  const ambiguous = new DynamoDBClient({})
  ambiguous.middlewareStack.add((next, context) => async args => {
    const response = await next(args)
    if (context.commandName === 'TransactWriteItemsCommand') throw new Error('No acknowledgement')
    return response
  }, { step: 'initialize' })
  await runSchedule({ ...config, approvedShows: { uncertain: 'ordinary' }, maxAttempts: 1 },
    { db: ambiguous, s3, connect, now: clock, resolve: async () => '127.0.0.1' })
  ambiguous.destroy()
  assert(await grant('ack'))
  const resumed = await poll('uncertain', { maxAttempts: 1, dailyJobs: 1 })
  assert.partialDeepStrictEqual(resumed, { ready: 1, published: 0, exhausted: 0, jobsToday: 1 })
  assert.deepEqual(downloads, ['/ack'])
})

void test('an interrupted timeline upload cannot expose audio until a retry verifies both objects', async () => {
  now += day
  const show = 'lost-timeline'
  await release('edit', show)
  const ad = { start: 1, end: 4, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }
  turns.push([ad], [ad])
  const interrupted = new S3Client({ forcePathStyle: true })
  let recordingKey = ''
  let lost = false
  interrupted.middlewareStack.add((next, context) => async args => {
    const response = await next(args)
    if (context.commandName === 'PutObjectCommand') {
      const { Key } = args.input as { Key: string }
      if (Key.includes('.timeline-')) {
        lost = true
        throw new Error('Connection lost after writing timeline')
      }
      recordingKey = Key
    }
    return response
  }, { step: 'initialize' })
  const report = await runSchedule({ ...config, approvedShows: { [show]: 'ordinary' } },
    { db, s3: interrupted, now: clock, connect, resolve: async () => '127.0.0.1' })
  interrupted.destroy()
  assert(lost && recordingKey)
  assert.partialDeepStrictEqual(report, { published: 0, failed: 1, retryable: 1 })
  const object = await storage.inspect(recordingKey)
  assert(object)
  assert.equal(await grant('edit'), null)
  assert.deepEqual(media(), [])
  now += day
  assert.equal((await poll(show)).published, 1)
  const recovered = await grant('edit')
  assert.equal(recovered?.objectVersion, object.version)
  assert.deepEqual(recovered?.timeline, { sourceDurationSeconds: 8, removed: [{ start: 1, end: 4 }] })
})

void test('a throttled publisher backs off without an immediate fallback request', async () => {
  now += day
  await release('slow-down', 'polite')
  requests.length = 0
  const run = () => runSchedule({ ...config, approvedShows: { polite: 'curl' } },
    { db, s3, connect, now: clock, resolve: async () => '127.0.0.1' })
  assert.equal((await run()).retryable, 1)
  await run()
  assert.deepEqual(requests, ['curl/slow-down'])
})

void test('separate polls share slots, cooldown and recovery, including after a lease expires', async () => {
  const options = { ...config, Bucket: 'slots', concurrency: 2, approvedShows: { show: 'ordinary' as const } }
  let time = now
  const a = openQueue(options, () => time)
  const b = openQueue(options, () => time)
  try {
    a.enqueue('one', 'show')
    b.enqueue('two', 'show')
    const first = a.claim('one')!
    const second = b.claim('two')!
    const release = first.acquire()!
    assert(second.acquire())
    for (let i = 0; i < 2; i++) assert(first.acquire() && second.acquire())
    assert.equal(first.acquire(), undefined)
    assert.equal(second.acquire(), undefined)
    release()
    assert(second.acquire())
    a.throttle()
    assert.throws(() => second.reserveTurn(), BudgetPaused)
    assert.throws(() => first.acquire(), BudgetPaused)
    assert.equal(b.report().clipCapacity, 3)
    time += 60 * 60_000
    await b.recover()
    assert.throws(() => first.acquire(), /Lease lost/)
    const replacement = b.claim('one')!
    assert(replacement.acquire() && replacement.acquire() && replacement.acquire())
    assert.equal(replacement.acquire(), undefined)
    replacement.reserveTurn()
    replacement.ready(time / 1000 + 3600)
    assert.equal(a.report().clipCapacity, 4)
  } finally {
    a.close()
    b.close()
  }
})

// Choose a recording's reply by source window even when the short tail finishes first.
function byClip(reply: (index: number) => Promise<unknown[]>) {
  return () => {
    let index = -1
    return {
      async request(method: string, params: object) {
        if (method === 'turn/start') {
          const path = (params as { input: { path: string }[] }).input[1].path
          index = Number(path.split('/').pop()!.split('.')[0])
        }
        return sessionReply(method)
      },
      async readTurn() { return JSON.stringify({ complete: true, candidates: await reply(index) }) },
      close() {},
    }
  }
}

void test('parallel retries spend only the failed turn again and publish once after every clip succeeds', async () => {
  now += day
  downloads.length = 0
  formats.set('/retry-clip', twoWindows)
  await release('retry-clip', 'retry-clip')
  const counts = [0, 0]
  const report = await runSchedule({ ...config, approvedShows: { 'retry-clip': 'ordinary' }, dailyTurns: 3 }, {
    db, s3, now: clock, resolve: async () => '127.0.0.1',
    connect: byClip(async index => {
      counts[index]++
      if (index === 1 && counts[1] === 1) throw new Transient()
      assert.equal(await grant('retry-clip'), null)
      return []
    }),
  })
  assert.deepEqual(counts, [1, 2])
  assert.partialDeepStrictEqual(report, { clipConcurrency: 6, published: 1, failed: 0, turnsToday: 3, clipRetries: 1 })
  assert.deepEqual(downloads, ['/retry-clip'])
  assert(await grant('retry-clip'))
  assert.deepEqual(media(), [])
})

void test('overlapping polls share the clip ceiling and cancellation defers both without publishing', async () => {
  now += day
  const shows = ['cancel-one', 'cancel-two']
  const controller = new AbortController()
  let ready!: () => void
  const bothClaimed = new Promise<void>(resolve => { ready = resolve })
  let connections = 0, sent = 0, closed = 0
  for (const show of shows) {
    formats.set('/' + show, twoWindows)
    await release(show, show)
  }
  const reports = await Promise.all(shows.map(show => runSchedule({
    ...config, concurrency: 2, clipConcurrency: 2, approvedShows: { [show]: 'ordinary' },
  }, {
    db, s3, now: clock, signal: controller.signal, resolve: async () => '127.0.0.1',
    async connect() {
      if (++connections === 2) ready()
      await bothClaimed
      let release!: () => void
      const stopped = new Promise<void>(resolve => { release = resolve })
      return {
        request: (method: string) => sessionReply(method),
        async readTurn() {
          if (++sent === 2) controller.abort()
          await stopped
          throw new Error('Cancelled turn')
        },
        close() { closed++; release() },
      }
    },
  })))
  assert.equal(connections, 2)
  assert.equal(sent, 2)
  assert.equal(closed, 2)
  for (const report of reports) {
    assert.partialDeepStrictEqual(report, { published: 0, failed: 0, retryable: 1, processing: 0, turnsToday: 2 })
  }
  for (const show of shows) assert.equal(await grant(show), null)
  assert.deepEqual(media(), [])
})

void test('a second turn cannot exceed the cap or restart the same partial analysis forever', async () => {
  downloads.length = 0
  formats.set('/two-turns', twoWindows)
  await release('two-turns', 'multi')
  const ad = { start: 0, end: 2, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }
  const options = { maxAttempts: 2, dailyTurns: 1 }
  const analyze = (limits: typeof options) => runSchedule({ ...config, approvedShows: { multi: 'ordinary' }, ...limits }, {
    db, s3, now: clock, resolve: async () => '127.0.0.1', connect: byClip(async index => index === 0 ? [ad] : []),
  })
  for (let i = 0; i < 2; i++) {
    now += day
    assert.partialDeepStrictEqual(await analyze(options), { published: 0, turnsToday: 1, paused: true })
    assert.equal(await grant('two-turns'), null)
    assert.deepEqual(media(), [])
  }
  now += day
  assert.equal((await analyze(options)).exhausted, 1)
  assert.equal(downloads.length, 2)
  assert.equal((await analyze({ maxAttempts: 3, dailyTurns: 2 })).published, 1)
  const prepared = await grant('two-turns')
  assert.deepEqual(prepared?.timeline?.removed, [{ start: 0, end: 2 }])
  assert.deepEqual(prepared?.intervals, [])
})

void test('a sleeping publisher cannot finish after its slot expires and another timer takes over', async () => {
  now += day
  downloads.length = 0
  await release('sleeper', 'sleep')
  await release('other-slot', 'parallel')
  turns.push([], [], [])
  const delayed = new S3Client({ forcePathStyle: true })
  const publications: number[] = []
  delayed.middlewareStack.add((next, context) => async args => {
    const response = await next(args)
    if (context.commandName === 'HeadObjectCommand') {
      publications.push((await poll('parallel')).published)
      publications.push((await poll('parallel', { concurrency: 2 })).published)
      now += 31 * 60_000
      publications.push((await poll('sleep')).published)
    }
    return response
  }, { step: 'initialize' })
  const stale = await runSchedule({ ...config, approvedShows: { sleep: 'ordinary' } },
    { db, s3: delayed, connect, now: clock, resolve: async () => '127.0.0.1' })
  delayed.destroy()
  assert.deepEqual(publications, [0, 1, 1])
  assert.deepEqual(downloads, ['/sleeper', '/other-slot', '/sleeper'])
  assert.partialDeepStrictEqual(stale, { published: 0, ready: 1, retryable: 0 })
  assert(await grant('sleeper'))
  assert.deepEqual(media(), [])
})

void test('owner pilot delivers the two speech fixtures to native playback and rolls back without a build', async t => {
  const other = '22222222-2222-2222-2222-222222222222'
  Object.assign(process.env, {
    PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName, PLAYBACK_EPISODES_TABLE: episodes,
  })
  const { handler } = await import(new URL('../../../amplify/functions/prepared-playback/handler.ts', import.meta.url).href)
  const lookup = (sub: string, episodeId: string, pin = {}) =>
    handler({ identity: { sub, claims: { sub } }, arguments: { episodeId, ...pin } })
  const spot = (start: number, end: number, category = 'paid-spot') => ({
    start, end, category, confidence: 0.99, evidence: 'Explicit offer', continuesBefore: false, continuesAfter: false,
  })
  const review = { ...spot(2, 5, 'editorial'), evidence: 'Brand criticism' }
  // A new budget day keeps counts independent of the preceding retries.
  now += day
  downloads.length = 0
  await release('spots', 'pilot')
  await release('mine', 'unapproved')
  await release('shared', 'their-pilot', { listing: other, listenerId: other, enclosureUrl: origin + '/spots' })
  await release('theirs-private', 'their-private', { listing: other, listenerId: other })
  await put(podcasts, { id: 'their-pilot', listenerId: other, feedUrl: origin + '/feed/pilot' })
  await put(podcasts, { id: 'their-private', listenerId: other, feedUrl: origin + '/feed/their-private' })

  // The presenter voices both the review and sponsor read. The final two offers touch.
  turns.push([spot(0, 2), review, spot(5, 8, 'sponsor-read'), spot(11, 13), spot(13, 15)])
  const first = await poll('pilot')
  await release('review', 'pilot', { publishedAt: new Date(now - 1000).toISOString() })
  turns.push([{ ...review, start: 0, end: 18 }])
  const second = await poll('pilot')
  assert.equal(first.published, 1)
  assert.equal(second.published, 1)
  assert.equal(second.turnsToday, 2)
  assert.deepEqual(first.boundaries, { candidates: 4, skips: 3 })
  assert(Object.values(first.boundaries).every(Number.isSafeInteger))
  assert(Object.values(second.boundaries).every(count => count === 0))
  assert.equal(turns.length, 0)
  assert.deepEqual(downloads, ['/spots', '/review'])
  assert.equal(await lookup(owner, 'mine'), null)
  assert.equal(await lookup(owner, 'shared'), null)
  assert.equal(await lookup(other, 'shared'), null)
  assert.equal(await lookup(other, 'theirs-private'), null)

  async function delivered(id: string) {
    const response = await lookup(owner, id)
    assert(response)
    const { url, expiresAt, objectVersion, ...manifest } = JSON.parse(response)
    const signed = new URL(url)
    assert.equal(signed.origin, process.env.AWS_ENDPOINT_URL)
    assert.equal(signed.searchParams.get('versionId'), objectVersion)
    assert(expiresAt > Date.now() / 1000)
    const chunks = []
    const half = Math.floor(manifest.size / 2)
    for (const [start, end] of [[0, half - 1], [half, manifest.size - 1]]) {
      const part = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, redirect: 'error' })
      assert.equal(part.status, 206)
      assert.equal(part.headers.get('content-range'), `bytes ${start}-${end}/${manifest.size}`)
      assert.equal(part.headers.get('x-amz-version-id'), objectVersion)
      chunks.push(Buffer.from(await part.arrayBuffer()))
    }
    const bytes = Buffer.concat(chunks)
    assert.equal(manifest.version, 2)
    assert.equal(manifest.analysisVersion, 'astra-6.3-v8')
    assert.deepEqual(manifest.intervals, [])
    assert.equal(manifest.digest, digest(bytes))
    assert.equal(manifest.recordingId, 'sha256-' + digest(bytes))
    const input = fileURLToPath(new URL(`./pilot/${id}.mp3`, import.meta.url))
    const output = process.env.TMPDIR + '/' + id + '.mp3'
    writeFileSync(output, bytes)
    const full = pcm(input)
    const second = 44_100 * 2
    assert.equal(full.length, 18 * second)
    if (id === 'review') {
      assert(bytes.equals(readFileSync(input)))
      assert.deepEqual(manifest.timeline, { sourceDurationSeconds: 18, removed: [] })
    } else {
      // MP3 encoders need not produce identical bytes. Verify both this run
      // and the native fixture against the independently authored source windows.
      const fixture = fileURLToPath(new URL('./pilot/spots-edited.mp3', import.meta.url))
      const native = JSON.parse(readFileSync(new URL('./pilot/spots-edited.json', import.meta.url), 'utf8'))
      const stored = readFileSync(fixture)
      // The native v7 reference predates the worker's end-of-recording rule.
      assert.equal(native.analysisVersion, 'astra-6.3-v7')
      assert.deepEqual({ ...manifest, analysisVersion: native.analysisVersion, objectVersion: 'spots-edited', digest: digest(stored),
        recordingId: 'sha256-' + digest(stored), size: stored.length }, native)
      for (const samples of [pcm(output), pcm(fixture)]) {
        assert.equal(samples.length, 9 * second)
        for (const [section, start] of [2, 8, 15].entries()) {
          let signal = 0
          let error = 0
          for (let i = 0; i < 3 * second; i += 2) {
            const expected = full.readInt16LE(start * second + i)
            signal += expected ** 2
            error += (expected - samples.readInt16LE(section * 3 * second + i)) ** 2
          }
          // Each three-second sentence starts on its expected frame with
          // less than 1% residual energy, including silence at the joins.
          assert(error < signal * 0.01, 'Missing, shifted or distorted editorial audio')
        }
      }
    }
    return { ...manifest, objectVersion }
  }

  const spots = await delivered('spots')
  const alternate = await delivered('review')
  assert.deepEqual(spots.timeline.removed, [{ start: 0, end: 2 }, { start: 5, end: 8 }, { start: 11, end: 15 }])
  assert.equal(spots.durationSeconds, 9)
  assert.equal(alternate.durationSeconds, 18)
  assert.equal(first.bytes, spots.size)
  assert.equal(second.bytes, alternate.size)
  assert.notEqual(alternate.digest, spots.digest)
  const pin = { recordingId: spots.recordingId, digest: spots.digest, objectVersion: spots.objectVersion }
  const { url: renewedURL, expiresAt: renewedExpiry, ...renewed } = JSON.parse(await lookup(owner, 'spots', pin))
  assert(renewedURL && renewedExpiry)
  assert.deepEqual(renewed, spots)
  assert.equal(await lookup(other, 'spots', pin), null)
  assert.equal(await lookup(owner, 'review', pin), null)
  await gate(false)
  try {
    await release('after-stop', 'pilot', { publishedAt: new Date(now).toISOString() })
    assert.equal((await poll('pilot')).published, 0)
    assert.deepEqual(downloads, ['/spots', '/review'])
    assert.equal(await lookup(owner, 'spots'), null)
    assert.equal(await lookup(owner, 'spots', pin), null)
  } finally {
    await gate(true)
  }
  assert(await lookup(owner, 'spots', pin))
  t.diagnostic(JSON.stringify({ elapsedMs: first.elapsedMs + second.elapsedMs,
    turns: second.turnsToday, audioMinutes: first.audioMinutes + second.audioMinutes,
    bytes: first.bytes + second.bytes, modelTokens: second.modelTokens }))
})

void test('an unsupported but decodable recording spends no model turns and never grants playback', async () => {
  formats.set('/flac', execFileSync('ffmpeg', ['-v', 'error', '-i', wav, '-f', 'flac', '-']))
  await release('flac', 'unsupported')
  turns.push([])
  const result = await poll('unsupported')
  assert.partialDeepStrictEqual(result, { failed: 1, published: 0, audioMinutes: 0 })
  assert.equal(await grant('flac'), null)
  assert.equal(turns.length, 1)
  turns.length = 0
})

void test('MP3s with multiple ID3 tags, padding or a v2.4 footer keep their format and exact bytes', async () => {
  const mp3 = execFileSync('ffmpeg', ['-v', 'error', '-i', wav, '-id3v2_version', '0', '-f', 'mp3', '-'])
  const tag = Buffer.from([73, 68, 51, 4, 0, 0, 0, 0, 0, 0])
  const withFooter = Buffer.from([73, 68, 51, 4, 0, 16, 0, 0, 0, 0])
  const footer = Buffer.concat([Buffer.from('3DI'), withFooter.subarray(3)])
  const prefixes = {
    'double-tag': Buffer.concat([tag, tag]),
    padded: Buffer.concat([tag, Buffer.alloc(1)]),
    footer: Buffer.concat([withFooter, footer]),
  }
  for (const [id, prefix] of Object.entries(prefixes)) {
    formats.set('/' + id, Buffer.concat([prefix, mp3]))
    await release(id, 'tagged')
    turns.push([])
  }
  assert.partialDeepStrictEqual(await poll('tagged'), { published: 3, failed: 0 })
  for (const id of Object.keys(prefixes)) {
    const result = await grant(id)
    assert(result)
    assert.equal(result.format, 'MP3')
    assert.deepEqual(Buffer.from(await (await fetch(result.url)).arrayBuffer()), formats.get('/' + id))
  }
})

void test('persistent publisher limits exhaust only that episode while another show recovers', async () => {
  now += day
  await release('recovers', 'other-show')
  offline.add('/recovers')
  const options = { maxAttempts: 2, approvedShows: { 'other-show': 'ordinary', limited: 'curl' } }
  assert.equal((await poll('other-show', options)).failed, 1)
  offline.delete('/recovers')
  await release('always-limited', 'limited', { publishedAt: new Date(now).toISOString() })
  downloads.length = 0
  now += 15 * 60_000
  turns.push([])
  const result = await poll('other-show', options)
  assert.partialDeepStrictEqual(result, { failed: 1, published: 1, throttled: false, retryable: 1 })
  assert(await grant('recovers'))
  await poll('other-show', options)
  assert.deepEqual(downloads, ['/always-limited', '/recovers'])
  now += 15 * 60_000
  assert.equal((await poll('other-show', options)).exhausted, 1)
  now += day
  assert.equal((await poll('other-show', options)).exhausted, 1)
  assert.deepEqual(downloads, ['/always-limited', '/recovers', '/always-limited'])
  assert.equal(await grant('always-limited'), null)
})

void test('edited stereo MP3 ranges are pinned to rendered bytes without stale packet offsets', async () => {
  now += day
  const body = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=145:sample_rate=44100',
    '-ac', '2', '-b:a', '160k', '-f', 'mp3', '-'], { maxBuffer: 4_000_000 })
  formats.set('/indexed', body)
  await release('indexed', 'deep', { publishedAt: new Date(now).toISOString() })
  turns.push([{ start: 132, end: 140, category: 'paid-spot', confidence: 0.95,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }])
  assert.equal((await poll('deep')).published, 1)
  const result = await grant('indexed')
  assert(result?.timeline)
  assert(result.mp3Index?.tagged)
  assert.deepEqual(result.timeline.removed, [{ start: 132, end: 140 }])
  assert(Math.abs(result.durationSeconds - (result.timeline.sourceDurationSeconds - 8)) < 0.001)
  const audioBytes = Buffer.from(await (await fetch(result.url)).arrayBuffer())
  assert.equal(digest(audioBytes), result.digest)
  assert.notEqual(result.digest, digest(body))
  const edited = process.env.TMPDIR + '/indexed.mp3'
  writeFileSync(edited, audioBytes)
  const format = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries',
    'stream=sample_rate,channels,bit_rate', '-of', 'json', edited], { encoding: 'utf8' })
  assert.deepEqual(JSON.parse(format).streams[0], { sample_rate: '44100', channels: 2, bit_rate: '160000' })
  const rendered = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'packet=pos', '-of', 'json', edited], { encoding: 'utf8' })) as { packets: { pos: string }[] }
  assert.equal(result.mp3Index.packets, rendered.packets.length)
  assert.deepEqual(result.mp3Index.offsets, rendered.packets.filter((_, i) => i % 64 === 0).map(p => Number(p.pos)))
  assert.deepEqual((await audio.grant(caller, 'indexed', result))?.mp3Index, result.mp3Index)
  const middle = Math.floor(audioBytes.length / 2)
  const range = await fetch(result.url, { headers: { Range: 'bytes=' + middle + '-' + (middle + 8191) } })
  assert.equal(range.status, 206)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), audioBytes.subarray(middle, middle + 8192))

  // A legacy pin to the unedited stereo file must still authorize exactly its
  // original packet index, independent of the new grant for edited playback.
  const recording = { recordingId: 'sha256-' + digest(body), digest: digest(body),
    durationSeconds: result.timeline.sourceDurationSeconds }
  await audio.publish(owner, 'legacy', body, { ...recording, format: 'MP3' },
    { ...recording, version: 1, analysisVersion: 'astra-6.3-v7', intervals: result.timeline.removed })
  const legacy = await grant('legacy')
  assert(legacy?.mp3Index)
  const packets = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries',
    'packet=pos', '-of', 'csv=p=0', 'pipe:0'], { input: body }).toString().trim().split('\n').map(Number)
  assert.equal(legacy.mp3Index.packets, packets.length)
  assert.deepEqual(legacy.mp3Index.offsets, packets.filter((_, i) => i % 64 === 0))
  const start = legacy.mp3Index.offsets[78]
  const response = await fetch(legacy.url, { headers: { Range: 'bytes=' + start + '-' + (start + 8191) } })
  assert.equal(response.status, 206)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), body.subarray(start, start + 8192))
})

void test('hourly favorites skip history, recheck membership and prepare each new release once', async () => {
  now += day
  const show = 'favorite'
  const feedUrl = origin + '/feed/' + show
  const options = { favoriteFeedHash: digest(Buffer.from(feedUrl)), activatedAt: new Date(now).toISOString() }
  await release('archive', show)
  await release('new-release', show, { publishedAt: options.activatedAt })
  downloads.length = 0
  // The owner's snapshot is stale. The Podcast no longer has a favorite order.
  assert.partialDeepStrictEqual(await poll(show, options), { published: 0, failed: 0, retryable: 1, turnsToday: 0 })
  assert.deepEqual(downloads, [])
  // Even a queued job cannot download audio if the address has since changed.
  await put(podcasts, { id: show, listenerId: owner, favoriteOrder: 0, feedUrl: feedUrl + '/private' })
  now += 60 * 60_000
  assert.partialDeepStrictEqual(await poll(show, options), { published: 0, retryable: 1, turnsToday: 0 })
  assert.deepEqual(downloads, [])
  await put(podcasts, { id: show, listenerId: owner, favoriteOrder: 0, feedUrl })
  now += 60 * 60_000
  turns.push([{ start: 0, end: 2, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }])
  assert.equal((await poll(show, options)).published, 1)
  assert.deepEqual((await grant('new-release'))?.timeline?.removed, [{ start: 0, end: 2 }])
  assert.equal((await poll(show, options)).published, 0)
  assert.deepEqual(downloads, ['/new-release'])
})
