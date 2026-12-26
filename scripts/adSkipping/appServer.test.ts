import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { analyzeEpisode } from './analysis.ts'
import { checkProvider, connectCodex, Throttled, Transient } from './appServer.ts'

test('provider errors distinguish quota, transient transport and permanent failures', () => {
  const http = (httpStatusCode: number) => ({ code: -32603, data: { httpConnectionFailed: { httpStatusCode } } })
  expect(() => checkProvider(http(401))).not.toThrow()
  expect(() => checkProvider({ message: 'max 500 items' })).not.toThrow()
  expect(() => checkProvider(http(503), true)).not.toThrow()
  for (const code of [408, 500, 502, 503, 504]) expect(() => checkProvider(http(code))).toThrow(Transient)
  expect(() => checkProvider({ message: 'unexpected status 503' })).toThrow(Transient)
  expect(() => checkProvider({ codexErrorInfo: 'responseStreamDisconnected' })).toThrow(Transient)
  expect(() => checkProvider(http(429), true)).toThrow(Throttled)
})

// A real stdio child, with no credentials or upstream provider. Keep both turns
// open until the caller aborts, including one that has already begun reading.
test.skipIf(spawnSync('ffmpeg', ['-version']).status !== 0)(
  'cancellation waits for both app-servers to exit before removing temporary audio',
  { timeout: 30_000 }, async ({ onTestFinished }) => {
    const home = mkdtempSync(join(tmpdir(), 'abort-worker-'))
    onTestFinished(() => {
      vi.unstubAllEnvs()
      rmSync(home, { recursive: true, force: true })
    })
    const source = join(home, 'source.wav')
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono:d=481', source])
    const replay = readFileSync(new URL('./test/replay.mjs', import.meta.url), 'utf8')
    writeFileSync(join(home, 'astra.ts'), readFileSync(new URL('./test/astra.ts', import.meta.url)))
    writeFileSync(join(home, 'codex'), replay, { mode: 0o700 })
    writeFileSync(join(home, 'hold'), '')
    vi.stubEnv('HOME', home)
    vi.stubEnv('PATH', home + ':' + process.env.PATH)
    const controller = new AbortController()
    let reading = 0
    const work = analyzeEpisode(source, async signal => {
      const server = await connectCodex(undefined, signal)
      return {
        ...server,
        readTurn(thread, turn) {
          const pending = server.readTurn(thread, turn)
          if (++reading === 2) controller.abort(new Error('Cancelled'))
          return pending
        },
      }
    }, undefined, home, { concurrency: 2, signal: controller.signal })
    await expect(work).rejects.toThrow('Cancelled')
    expect(readdirSync(home).filter(name => name.startsWith('tincan-analysis-'))).toEqual([])
    const pids = readFileSync(join(home, 'children'), 'utf8').trim().split('\n')
    expect(new Set(pids).size).toBe(2)
    for (const pid of pids) expect(() => process.kill(Number(pid), 0)).toThrow(/ESRCH/)
  },
)
