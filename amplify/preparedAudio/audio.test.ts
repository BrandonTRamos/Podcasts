import { createHash } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { createPreparedAudio, type AudioStorage, type StoredRecording } from './audio'

const owner = '11111111-1111-1111-1111-111111111111'
const episode = 'episode'
const caller = (sub: string) => ({ identity: { sub, claims: { sub } } })
const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])
const recording = { recordingId: 'take-1', digest: createHash('sha256').update(bytes).digest('hex'), durationSeconds: 4 }
const manifest = { ...recording, version: 1, analysisVersion: 'test-1', intervals: [{ start: 0, end: 1 }] }

function fixture() {
  const objects = new Map<string, { bytes: Uint8Array, version: string, created: number, durationSeconds: number, recordingId: string }>()
  const rows = new Map<string, StoredRecording>()
  function download(url: string) {
    const { pathname, searchParams } = new URL(url)
    const object = objects.get(pathname.slice(1))
    if (Number(searchParams.get('expires')) <= Date.now() / 1000) throw new Error('Expired grant')
    if (!object || object.version !== searchParams.get('version')) throw new Error('Missing recording')
    return object.bytes
  }
  const storage: AudioStorage = {
    async upload(key, body, { durationSeconds, recordingId }) {
      objects.set(key, { bytes: body, durationSeconds, recordingId, version: 'v1', created: Date.now() })
    },
    async inspect(key) {
      const object = objects.get(key)
      return object && { ...object, size: object.bytes.length,
        digest: createHash('sha256').update(object.bytes).digest('hex') }
    },
    async save(row) { rows.set(row.episodeId, row) },
    async read(_listenerId, episodeId) { return rows.get(episodeId) },
    async sign(key, version, seconds, signingDate) {
      const expires = Math.floor(signingDate.getTime() / 1000) + seconds
      return 'https://fixture.invalid/' + key + '?version=' + version + '&expires=' + expires
    },
  }
  const audio = createPreparedAudio(storage, async () => ({ listenerId: owner }), async () => true)
  return { audio, objects, storage, rows, download }
}

test('a Listener can retrieve the unedited recording and its manifest together', async () => {
  const { audio, download } = fixture()
  await audio.publish(owner, episode, bytes, recording, manifest)
  const grant = await audio.grant(caller(owner), episode)
  expect(grant).toMatchObject(manifest)
  expect(download(grant!.url)).toEqual(bytes)
})

test.each([
  { recordingId: 'different' }, { digest: '0'.repeat(64) }, { durationSeconds: 3 },
  { version: 2 }, { analysisVersion: '' }, { intervals: undefined },
  { intervals: [{ start: -1, end: 1 }] }, { intervals: [{ start: 0, end: 5 }] },
  { intervals: [{ start: 1, end: 1 }] }, { intervals: [{ start: 1, end: NaN }] },
  { intervals: [{ start: 1, end: 3 }, { start: 2, end: 4 }] },
  { intervals: [{ start: 2, end: 3 }, { start: 0, end: 1 }] },
])('a mismatched or invalid manifest is never playable (%j)', async invalid => {
  const { audio } = fixture()
  await expect(audio.publish(owner, episode, bytes, recording, { ...manifest, ...invalid } as typeof manifest)).rejects.toThrow()
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

test('matching metadata cannot bless truncated bytes or an incorrect digest', async () => {
  const { audio } = fixture()
  await expect(audio.publish(owner, episode, bytes.subarray(1), recording, manifest)).rejects.toThrow()
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

test.each(['deleted', 'different version', 'different bytes', 'expired'])('no grant for a %s object', async failure => {
  const { audio, objects } = fixture()
  await audio.publish(owner, episode, bytes, recording, manifest)
  const grant = await audio.grant(caller(owner), episode)
  const key = new URL(grant!.url).pathname.slice(1)
  const object = objects.get(key)!
  if (failure === 'deleted') objects.delete(key)
  if (failure === 'different version') object.version = 'v2'
  if (failure === 'different bytes') object.bytes = bytes.subarray(1)
  if (failure === 'expired') object.created -= 30 * 86400_000
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

const other = '22222222-2222-2222-2222-222222222222'

test('a guessed episode, spoofed owner or changed Library never grants access, even with both accounts eligible', async () => {
  const { audio, storage } = fixture()
  await audio.publish(owner, episode, bytes, recording, manifest)
  const forged = { ...caller(other), arguments: { listenerId: owner } }
  expect(await audio.grant(forged, episode)).toBeNull()
  await expect(audio.grant({ identity: { sub: owner, claims: { sub: other } } }, episode)).rejects.toThrow()
  await expect(audio.publish(other, episode, bytes, recording, manifest)).rejects.toThrow()
  const changed = createPreparedAudio(storage, async () => ({ listenerId: other }), async () => true)
  expect(await changed.grant(caller(other), episode)).toBeNull()
  expect(await changed.grant(caller(owner), episode)).toBeNull()
})

test('the gate is off by default, and revocation after upload leaves no ready result', async () => {
  const { audio, storage, objects } = fixture()
  const getEpisode = async () => ({ listenerId: owner })
  const disabled = createPreparedAudio(storage, getEpisode)
  await expect(disabled.publish(owner, episode, bytes, recording, manifest)).rejects.toThrow()
  const interrupted = createPreparedAudio(storage, getEpisode, async () => !objects.size)
  await expect(interrupted.publish(owner, episode, bytes, recording, manifest)).rejects.toThrow()
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

test('a row under the wrong owner cannot be paired with a matching object from another Library', async () => {
  const { audio, rows } = fixture()
  await audio.publish(owner, episode, bytes, recording, manifest)
  rows.get(episode)!.listenerId = other
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

test('an expired link can only be renewed for the pinned recording, up to the object deadline', async () => {
  vi.useFakeTimers()
  try {
    const { audio, download } = fixture()
    await audio.publish(owner, episode, bytes, recording, { ...manifest, intervals: [] })
    const initial = (await audio.grant(caller(owner), episode))!
    expect(initial.intervals).toEqual([])
    expect(initial.expiresAt).toBe(Math.floor(Date.now() / 1000) + 300)
    vi.advanceTimersByTime(301_000)
    expect(() => download(initial.url)).toThrow('Expired grant')
    expect(initial.expiresAt).toBeLessThan(Date.now() / 1000)
    const renewal = (await audio.grant(caller(owner), episode, initial))!
    expect(renewal.expiresAt).toBeGreaterThan(initial.expiresAt)
    expect(download(renewal.url)).toEqual(bytes)
    expect(renewal.objectVersion).toBe(initial.objectVersion)
    for (const invalid of [{ recordingId: 'different' }, { digest: 'wrong' }, { objectVersion: 'v2' }]) {
      expect(await audio.grant(caller(owner), episode, { ...initial, ...invalid })).toBeNull()
    }
    vi.advanceTimersByTime(30 * 86400_000 - 311_000)
    const last = (await audio.grant(caller(owner), episode, initial))!
    expect(last.expiresAt - Math.floor(Date.now() / 1000)).toBe(10)
    vi.advanceTimersByTime(10_000)
    expect(await audio.grant(caller(owner), episode, initial)).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

test('a changed duration in storage cannot authorize a mismatched manifest', async () => {
  const { audio, rows } = fixture()
  await audio.publish(owner, episode, bytes, recording, manifest)
  rows.get(episode)!.manifest.durationSeconds = 10
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

test('grant metadata excludes source URLs and private analysis notes', async () => {
  const { audio } = fixture()
  const analysis = {
    ...manifest, enclosure: 'https://secret.invalid/episode',
    intervals: [{ start: 0, end: 1, notes: 'secret' }],
  }
  await audio.publish(owner, episode, bytes, recording, analysis)
  const grant = await audio.grant(caller(owner), episode)
  expect(grant).toMatchObject(manifest)
  expect(JSON.stringify(grant)).not.toContain('secret')
})

test('storage reporting a partial upload cannot publish a ready result', async () => {
  const { storage, audio } = fixture()
  const damaged = createPreparedAudio({
    ...storage,
    upload: (key, body, source) => storage.upload(key, body.subarray(0, 3), source),
  }, async () => ({ listenerId: owner }), async () => true)
  await expect(damaged.publish(owner, episode, bytes, recording, manifest)).rejects.toThrow('Incomplete recording')
  expect(await audio.grant(caller(owner), episode)).toBeNull()
})

test('a deep MP3 stream gets packet offsets for only the verified recording, independent of its pin', async () => {
  // MPEG-1 Layer III, 44.1 kHz. Alternate 128 and 160 kbps with different padding.
  const slow = Buffer.alloc(417)
  slow.set([0xff, 0xfb, 0x90, 0])
  const fast = Buffer.alloc(523)
  fast.set([0xff, 0xfb, 0xa2, 0])
  const body = Buffer.concat(Array.from({ length: 6000 }, (_, i) => i % 2 ? fast : slow))
  const source = { ...recording, durationSeconds: 6000 * 1152 / 44100,
    digest: createHash('sha256').update(body).digest('hex'), format: 'MP3' as const }
  const { storage, rows } = fixture()
  const audio = createPreparedAudio({ ...storage, async inspect(key) {
    const object = await storage.inspect(key)
    return object && { ...object, format: 'MP3' }
  } }, async () => ({ listenerId: owner }), async () => true)
  await audio.publish(owner, episode, body, source, { ...manifest, ...source, intervals: [{ start: 140, end: 148 }] })
  const initial = (await audio.grant(caller(owner), episode))!
  expect(initial.mp3Index?.offsets[80]).toBe(2_406_400)
  expect(initial.mp3Index?.rate).toBe(44100)
  expect(rows.get(episode)?.manifest).not.toHaveProperty('mp3Index')
  expect((await audio.grant(caller(owner), episode, initial))?.mp3Index).toEqual(initial.mp3Index)
  expect(await audio.grant(caller(owner), episode, { ...initial, digest: '0'.repeat(64) })).toBeNull()
  const index = rows.get(episode)!.mp3Index!
  index.offsets[80]++
  expect((await audio.grant(caller(owner), episode))?.mp3Index).toBeUndefined()
})
