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

const named = (name: string, more: object = {}, message = '') => Object.assign(new Error(message), { name, ...more })

/** As Amplify gives them, over a faked network (`docs/iphone/native-audio.md`, the Latest section). */
const noNetwork = () => named('NetworkError', { underlyingError: new TypeError('Load failed') }, 'A network error has occurred.')
const noUser = (underlyingError: Error) => named('NoSignedUser', { underlyingError }, 'No current user')
/** One that the data API, or Amplify in its place, answers the query with: `throwIfErrors` has them as its cause. */
const answered = (...errors: object[]) => new Error('Their messages', { cause: errors })

describe('why the latest episodes failed', () => {
  it.each([
    [
      'the identity pool refuses its credentials',
      noUser(named('NotAuthorizedException', {}, 'Logins don’t match. us-east-1:0f8fad5b')),
      'NoSignedUser no-current-user < NotAuthorizedException',
    ],
    [
      'the identity pool says that the token has expired',
      noUser(named('NotAuthorizedException', {}, 'Invalid login token. Token expired: 1795939205 >= 1795935605')),
      'NoSignedUser no-current-user < NotAuthorizedException invalid-login-token token-expired',
    ],
    [
      'nothing can be reached for the credentials, or to renew the session',
      noUser(noNetwork()),
      'NoSignedUser no-current-user < NetworkError network-error < TypeError load-failed',
    ],
    ['the session is over', named('NoValidAuthTokens', {}, 'No federated jwt'), 'NoValidAuthTokens no-federated-jwt'],
    [
      'the query can’t reach the data API',
      answered(named('GraphQLError', { originalError: noNetwork() }, 'A network error has occurred.')),
      'GraphQLError network-error < NetworkError network-error < TypeError load-failed',
    ],
    [
      'the data API refuses the token',
      answered(
        named('GraphQLError', { originalError: named('UnauthorizedException', { response: { statusCode: 401 } }) }, 'Unauthorized'),
      ),
      'GraphQLError Unauthorized < UnauthorizedException status=401',
    ],
    [
      'the data API refuses the query',
      answered({ errorType: 'Unauthorized', message: 'Not Authorized to access listEpisodesByDate on type Query' }),
      'Unauthorized not-authorized',
    ],
  ])('says so if %s', (_, reason, why) => {
    const { log, said } = newLog()

    recordLatestFailures(log)('query', reason)

    expect(said()).toEqual([`latest query failed, online: ${why}`])
  })

  it('names the errors of a subscription, which come in a list with no name of their own', () => {
    const { log, said } = newLog()

    recordLatestFailures(log)('changed', { errors: [{ message: 'Connection failed: UnauthorizedException' }] })
    recordLatestFailures(log)('new', {
      errors: [{ message: 'Connection failed: {"errors":[{"errorType":"MaxSubscriptionsReachedError"}]}' }],
    })

    expect(said()).toEqual([
      'latest changed failed, online: UnauthorizedException connection-failed',
      'latest new failed, online: MaxSubscriptionsReachedError connection-failed',
    ])
  })

  it('has nothing of an error’s own text, whatever field it is in', () => {
    const { log, said } = newLog()
    // Made here, so that nothing like a token is written down.
    const token = ['header', 'payload', 'not-signed-token'].map((part) => btoa(`an example ${part}`).replaceAll('=', '')).join('.')
    const secrets = [
      'media.example.com/private-key-123/feed',
      'https://media.example.com/a?key=1',
      'us-east-1:0f8fad5b-d9cb-469f-a165-70867728950e',
      'owner@example.com',
      token,
    ]

    for (const secret of secrets) {
      const text = `Load failed: ${secret}`
      recordLatestFailures(log)('new', {
        name: secret,
        errorType: secret,
        message: text,
        response: { statusCode: secret },
        errors: [text, named(secret, { errorType: text, cause: text }, secret)],
      })
      recordLatestFailures(log)('query', text)
      recordLatestFailures(log)('query', named(`TypeError ${secret}`))
    }

    const why = 'latest new failed, online: other load-failed < load-failed < other < load-failed'
    expect(said().slice(0, 3)).toEqual([why, 'latest query failed, online: load-failed', 'latest query failed, online: other'])
    expect(new Set(said()).size).toBe(3)
  })

  it('copes with whatever it is given, and does not run on', () => {
    const { log, said } = newLog()
    const loop: { message: string; cause?: unknown } = { message: 'Load failed' }
    loop.cause = loop
    const many = { errors: Array.from({ length: 200 }, () => new TypeError('Load failed')) }

    for (const reason of [undefined, null, 'just text', {}, new Error('just text'), loop, many]) {
      recordLatestFailures(log)('query', reason)
    }

    expect(said().slice(0, 6)).toEqual([
      'latest query failed, online: no reason given',
      'latest query failed, online: no reason given',
      'latest query failed, online: unrecognised',
      'latest query failed, online: no reason given',
      'latest query failed, online: unrecognised',
      'latest query failed, online: load-failed',
    ])
    expect(said()[6].length).toBeLessThan(300)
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
