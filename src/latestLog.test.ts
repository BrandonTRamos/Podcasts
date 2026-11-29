import { describe, expect, it } from 'vitest'
import { recordLatestFailures, recordLatestLoads } from './latestLog'
import { createPlaybackLog, memoryText } from './playbackLog'
import type { DataApi, Episode, Observer } from './services'

// What the iPhone app's playback log says of the Latest list, whose failures
// there can be looked into only through it.

/** A log, and what its lines say without when, the episode or the audio session. */
function newLog() {
  const log = createPlaybackLog(memoryText())
  return { log, said: () => log.lines().map((line) => line.slice(line.indexOf(' ') + 1, line.lastIndexOf(' ep='))) }
}

describe('why the latest episodes failed', () => {
  it('names the call and every error behind it, as Amplify nests them', () => {
    const { log, said } = newLog()
    const network = Object.assign(new Error('A network error has occurred.'), {
      name: 'NetworkError',
      underlyingError: new TypeError('Load failed'),
    })

    recordLatestFailures(log)('query', Object.assign(new Error('No current user'), { name: 'NoSignedUser', underlyingError: network }))

    expect(said()).toEqual([
      'latest query failed, online: NoSignedUser: No current user < NetworkError: A network error has occurred. < TypeError: Load failed',
    ])
  })

  it('names the errors of a subscription, which come in a list with no name of their own', () => {
    const { log, said } = newLog()

    recordLatestFailures(log)('changed', { errors: [{ message: 'Connection failed: {"errorType":"UnauthorizedException"}' }] })

    expect(said()).toEqual(['latest changed failed, online: Connection failed: {"errorType":"UnauthorizedException"}'])
  })

  it('leaves out addresses, email addresses and tokens, and does not run on', () => {
    const { log, said } = newLog()
    const secret = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.c2lnbmF0dXJlLW9mLXRoZS10b2tlbg'

    recordLatestFailures(log)('new', new Error(`to https://media.example.com/a?key=1, wss://x.example/y for owner@example.com with ${secret} ${'and on '.repeat(200)}`))

    const [line] = said()
    expect(line).toContain('to [address] [address] for [email] with [token]')
    expect(line).not.toMatch(/example|key=1|eyJ/)
    expect(line.length).toBeLessThan(600)
  })

  it('copes with whatever it is given', () => {
    const { log, said } = newLog()
    const loop: { message: string; cause?: unknown } = { message: 'again' }
    loop.cause = loop

    for (const reason of [undefined, 'just text', {}, loop]) recordLatestFailures(log)('query', reason)

    expect(said()).toEqual([
      'latest query failed, online: no reason given',
      'latest query failed, online: just text',
      'latest query failed, online: no reason given',
      'latest query failed, online: again',
    ])
  })
})

describe('the latest episodes arriving', () => {
  it('is recorded once each time they are asked for, as the backend and not the saved copy sent them', () => {
    const { log, said } = newLog()
    const observers: Observer<Episode[]>[] = []
    const data = { observeLatestEpisodes: (observer) => (observers.push(observer), () => {}) } as Partial<DataApi> as DataApi
    const seen: number[] = []
    const observer = { next: (episodes: Episode[]) => void seen.push(episodes.length), error: () => void seen.push(-1) }
    const recorded = recordLatestLoads(data, log)

    recorded.observeLatestEpisodes(observer)
    observers[0].next([{} as Episode, {} as Episode])
    observers[0].next([{} as Episode])
    recorded.observeLatestEpisodes(observer)
    observers[1].next([])
    observers[1].error()

    expect(seen).toEqual([2, 1, 0, -1])
    expect(said()).toEqual(['latest loaded from the backend: 2 episodes', 'latest loaded from the backend: 0 episodes'])
  })
})
