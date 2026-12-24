import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { after, test } from 'node:test'
import { CreateTableCommand, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'
import { CreateBucketCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3'
import { adSkippingEligible } from '../../../amplify/data/adSkipping.ts'
import { createPreparedAudio } from '../../../amplify/preparedAudio/audio.ts'
import { awsAudioStorage } from '../../../amplify/preparedAudio/aws.ts'
import { runSchedule } from '../worker.ts'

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
const grant = (id: string) => audio.grant({ identity: { sub: owner, claims: { sub: owner } } }, id)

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
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=8',
  '-af', "volume=enable='between(t,1.75,2.25)':volume=0", wav])
const original = readFileSync(wav)
const downloads: string[] = []
const requests: string[] = []
const publisher = createServer((req, res) => {
  downloads.push(req.url!)
  const curl = req.headers['user-agent']?.startsWith('curl/')
  requests.push((curl ? 'curl' : 'ordinary') + req.url)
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
  await put(podcasts, { id: podcastId, listenerId: owner })
  await put(episodes, { id, listenerId: owner, listing: owner, podcastId, publishedAt: activatedAt,
    enclosureUrl: origin + '/' + id, ...changes })
}

const model = 'gpt-6.3-astra'
const turns: unknown[][] = []
let revoke = false
const connect = () => ({
  async request(method: string) {
    if (method === 'account/read') return { account: { type: 'chatgpt' } }
    if (method === 'model/list') return { data: [{ model, inputModalities: ['audio'] }] }
    if (method === 'thread/start') return { model, modelProvider: 'openai', isolatedDynamicTools: true, thread: { id: 't' } }
    assert.equal(method, 'turn/start')
    return { turn: { id: 'one' } }
  },
  async readTurn() {
    if (revoke) await gate(false)
    return JSON.stringify({ complete: true, candidates: turns.shift() })
  },
  close() {},
})
const run = (approvedShows: Record<string, 'ordinary' | 'curl'>) =>
  runSchedule({ ...config, approvedShows }, { db, s3, connect, resolve: async () => '127.0.0.1' })

void test('a scheduled run serves the exact approved recording with a rechecked opening break', async () => {
  await release('first', 'news')
  const ad = { start: 0, end: 2, category: 'paid-spot', confidence: 0.99,
    evidence: 'Purchase instructions', continuesBefore: false, continuesAfter: false }
  turns.push([ad], [ad])
  assert.deepEqual(await run({ news: 'ordinary' }), { published: 1, failed: 0 })
  const result = await grant('first')
  assert(result)
  assert.equal(result.durationSeconds, 8)
  assert.equal(result.digest, createHash('sha256').update(original).digest('hex'))
  assert.equal(result.intervals.length, 1)
  assert.equal(result.intervals[0].start, 0)
  assert(Math.abs(result.intervals[0].end - 2) < 0.1)
  assert.equal(new URL(result.url).origin, process.env.AWS_ENDPOINT_URL)
  assert.deepEqual(Buffer.from(await (await fetch(result.url)).arrayBuffer()), original)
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

void test('the timer command with no show list defaults to no work, even under an enabled gate', () => {
  const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/adSkipping/schedule.ts'], {
    encoding: 'utf8', env: {
      ...process.env, ACTIVATED_AT: activatedAt, PREPARED_AUDIO_LISTENER_ID: owner,
      PREPARED_AUDIO_BUCKET: Bucket, PREPARED_AUDIO_TABLE: TableName,
      PLAYBACK_EPISODES_TABLE: episodes, PODCASTS_TABLE: podcasts, EPISODES_DATE_INDEX: index,
    },
  })
  assert.deepEqual(JSON.parse(stdout), { published: 0, failed: 0 })
})
