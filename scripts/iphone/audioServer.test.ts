import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The audio server that stands in for the podcasts' audio files in a
// simulator run, run as the job runs it and asked over real HTTP.

const SCRIPT = 'scripts/iphone/audioServer.ts'
const TONE = Buffer.from('0123456789abcdefghij')
/** Too long to fit in what the machine buffers, so its answer is still going when the server stops. */
const LONG = 32 * 1024 * 1024

/** Starts the server as the job does, and gives back where it says it listens. */
async function run(folder: string, recordFile: string): Promise<{ server: ChildProcess; base: string }> {
  const server = spawn(process.execPath, [SCRIPT, folder, recordFile], { stdio: ['ignore', 'pipe', 'inherit'] })
  const base = await new Promise<string>((resolve, reject) => {
    server.once('exit', (code) => reject(new Error(`the server ended: ${code}`)))
    server.stdout!.setEncoding('utf8').on('data', (text: string) => {
      const said = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(text)
      if (said) resolve(said[1])
    })
  })
  return { server, base }
}

describe('the audio server', () => {
  let root: string
  let folder: string
  let server: ChildProcess
  let base: string

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'tincan-audio-'))
    folder = join(root, 'audio')
    mkdirSync(folder)
    for (const ending of ['m4a', 'mp3', 'wav', 'caf', 'aac']) writeFileSync(join(folder, `tone.${ending}`), TONE)
    mkdirSync(join(folder, 'inner'))
    writeFileSync(join(folder, 'inner', 'tone.m4a'), TONE)
    writeFileSync(join(root, 'secret.m4a'), TONE)
    for (const name of ['stop', 'start', 'record', '.audio-server']) writeFileSync(join(folder, name), TONE)
    writeFileSync(join(folder, 'long.m4a'), Buffer.alloc(LONG))
    ;({ server, base } = await run(folder, join(root, 'record.json')))
  })

  afterAll(async () => {
    const exit = new Promise((resolve) => server.once('exit', resolve))
    server.kill()
    await exit
    rmSync(root, { recursive: true, force: true })
  })

  it('serves a whole file, saying that ranges are taken, with a type Apple’s player accepts', async () => {
    const response = await fetch(`${base}/tone.m4a`)
    expect(response.status).toBe(200)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('content-type')).toBe('audio/mp4')
    expect(response.headers.get('content-length')).toBe('20')
    expect(Buffer.from(await response.arrayBuffer())).toEqual(TONE)
  })

  it.each([
    ['bytes=2-5', 'bytes 2-5/20', '2345'],
    ['bytes=16-', 'bytes 16-19/20', 'ghij'],
    ['bytes=-3', 'bytes 17-19/20', 'hij'],
    ['bytes=18-99', 'bytes 18-19/20', 'ij'],
  ])('serves part of a file for the range %s, saying which bytes were sent', async (range, sent, body) => {
    const response = await fetch(`${base}/tone.m4a`, { headers: { Range: range } })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe(sent)
    expect(response.headers.get('content-length')).toBe(String(body.length))
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(await response.text()).toBe(body)
  })

  it('names each file’s version, so that a download can go on from where it was cut off', async () => {
    const whole = await fetch(`${base}/tone.m4a`, { method: 'HEAD' })
    const etag = whole.headers.get('etag')
    const modified = whole.headers.get('last-modified')
    expect(etag).toMatch(/^"[^"]+"$/)
    expect(Date.parse(modified ?? '')).not.toBeNaN()
    for (const version of [etag!, modified!]) {
      const same = await fetch(`${base}/tone.m4a`, { headers: { Range: 'bytes=10-', 'If-Range': version } })
      expect(same.status).toBe(206)
      expect(await same.text()).toBe('abcdefghij')
    }
    const changed = await fetch(`${base}/tone.m4a`, { headers: { Range: 'bytes=10-', 'If-Range': '"another"' } })
    expect(changed.status).toBe(200)
    expect(await changed.text()).toBe(TONE.toString())
  })

  it('answers an ask for the headers alone', async () => {
    const response = await fetch(`${base}/tone.m4a`, { method: 'HEAD', headers: { Range: 'bytes=0-1' } })
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 0-1/20')
    expect(response.headers.get('content-length')).toBe('2')
    expect(await response.text()).toBe('')
  })

  it.each([
    ['tone.mp3', 'audio/mpeg'],
    ['tone.wav', 'audio/wav'],
    ['tone.caf', 'audio/x-caf'],
    ['tone.aac', 'audio/aac'],
  ])('gives %s the type %s', async (name, type) => {
    const response = await fetch(`${base}/${name}`, { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(type)
  })

  it.each(['bytes=20-', 'bytes=99-120', 'bytes=-0'])('refuses the range %s, which the file can’t satisfy, saying its size', async (range) => {
    const response = await fetch(`${base}/tone.m4a`, { headers: { Range: range } })
    expect(response.status).toBe(416)
    expect(response.headers.get('content-range')).toBe('bytes */20')
  })

  it.each(['/gone.m4a', '/', '/..%2Fsecret.m4a', '/inner/tone.m4a'])('says %s is not found', async (path) => {
    const response = await fetch(`${base}${path}`)
    expect(response.status).toBe(404)
    await response.arrayBuffer()
  })

  it('keeps its orders and record apart from the files: files named like them are served, and one named like their folder is not', async () => {
    for (const name of ['stop', 'start', 'record']) {
      const response = await fetch(`${base}/${name}`)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(TONE.toString())
    }
    const hidden = await fetch(`${base}/.audio-server`)
    expect(hidden.status).toBe(404)
    await hidden.arrayBuffer()
  })

  it('lists each ask in its record, which a flow reads and can empty', async () => {
    expect((await fetch(`${base}/.audio-server/record`, { method: 'DELETE' })).status).toBe(204)
    expect(await record()).toEqual([])
    const before = Date.now()
    await (await fetch(`${base}/tone.m4a`)).arrayBuffer()
    await (await fetch(`${base}/tone.m4a`, { headers: { Range: 'bytes=2-5' } })).arrayBuffer()
    await fetch(`${base}/tone.mp3`, { method: 'HEAD' })
    await (await fetch(`${base}/gone.m4a`)).arrayBuffer()
    const asks = await record()
    expect(asks).toEqual([
      { at: expect.any(String), method: 'GET', file: 'tone.m4a', range: null, outcome: 'answered', status: 200 },
      { at: expect.any(String), method: 'GET', file: 'tone.m4a', range: 'bytes=2-5', outcome: 'answered', status: 206 },
      { at: expect.any(String), method: 'HEAD', file: 'tone.mp3', range: null, outcome: 'answered', status: 200 },
      { at: expect.any(String), method: 'GET', file: 'gone.m4a', range: null, outcome: 'answered', status: 404 },
    ])
    for (const { at } of asks) expect(Date.parse(at)).toBeGreaterThanOrEqual(before - 1000)
    await fetch(`${base}/.audio-server/record`, { method: 'DELETE' })
    expect(await record()).toEqual([])
  })

  it('when ordered to stop, closes each ask without an answer, and answers again when ordered to', async () => {
    await fetch(`${base}/.audio-server/record`, { method: 'DELETE' })
    expect((await fetch(`${base}/.audio-server/stop`, { method: 'POST' })).status).toBe(204)
    await expect(fetch(`${base}/tone.m4a`)).rejects.toThrow()
    await expect(fetch(`${base}/tone.m4a`, { headers: { Range: 'bytes=0-1' } })).rejects.toThrow()
    expect((await fetch(`${base}/.audio-server/start`, { method: 'POST' })).status).toBe(204)
    expect(await (await fetch(`${base}/tone.m4a`)).text()).toBe(TONE.toString())
    expect(await record()).toEqual([
      { at: expect.any(String), method: 'GET', file: 'tone.m4a', range: null, outcome: 'stopped' },
      { at: expect.any(String), method: 'GET', file: 'tone.m4a', range: 'bytes=0-1', outcome: 'stopped' },
      { at: expect.any(String), method: 'GET', file: 'tone.m4a', range: null, outcome: 'answered', status: 200 },
    ])
  })

  it('when ordered to stop, cuts off an answer in progress', async () => {
    await fetch(`${base}/.audio-server/record`, { method: 'DELETE' })
    const received = await new Promise<{ bytes: number; complete: boolean }>((resolve, reject) => {
      get(`${base}/long.m4a`, (response) => {
        let bytes = 0
        response.once('data', (chunk: Buffer) => {
          bytes += chunk.length
          // Read no more, so the rest waits on the server, then stop it.
          response.pause()
          void fetch(`${base}/.audio-server/stop`, { method: 'POST' }).then(() => response.resume())
          response.on('data', (more: Buffer) => (bytes += more.length))
        })
        response.on('close', () => resolve({ bytes, complete: response.complete }))
        response.on('error', () => {})
      }).on('error', reject)
    })
    expect(received.complete).toBe(false)
    expect(received.bytes).toBeLessThan(LONG)
    await fetch(`${base}/.audio-server/start`, { method: 'POST' })
    expect(await record()).toEqual([{ at: expect.any(String), method: 'GET', file: 'long.m4a', range: null, outcome: 'cut off', status: 200 }])
  })

  it.each(['SIGTERM', 'SIGINT'] as const)('when ended by %s, writes its record to a file', async (signal) => {
    const kept = join(root, `${signal}.json`)
    const ended = await run(folder, kept)
    await (await fetch(`${ended.base}/tone.m4a`, { headers: { Range: 'bytes=0-1' } })).arrayBuffer()
    const exit = new Promise((resolve) => ended.server.once('exit', resolve))
    ended.server.kill(signal)
    expect(await exit).toBe(0)
    expect(JSON.parse(readFileSync(kept, 'utf8'))).toEqual([
      { at: expect.any(String), method: 'GET', file: 'tone.m4a', range: 'bytes=0-1', outcome: 'answered', status: 206 },
    ])
  })

  async function record(): Promise<{ at: string }[]> {
    const response = await fetch(`${base}/.audio-server/record`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    return (await response.json()) as { at: string }[]
  }
})
