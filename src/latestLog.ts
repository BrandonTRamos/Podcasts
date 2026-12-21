import type { LatestFailed } from './amplifyServices'
import type { DataApi, PlaybackLog } from './services'

/** How many errors, each behind or beside another, a line names. */
const MOST_ERRORS = 6

/** The fields in which errors, Amplify's among them, keep the errors behind them. */
const BEHIND = ['errors', 'underlyingError', 'originalError', 'cause'] as const

/**
 * The names that errors can have in a line, and the types that AWS gives them.
 * Any other is `other`, as a name can be any text. These are Amplify's, the
 * browser's, then those of Cognito and the data API.
 */
const NAMES = [
  'NoSignedUser', 'NoValidAuthTokens', 'NoCredentials', 'NoEndpoint', 'NetworkError', 'Unknown', 'UnknownError',
  'GraphQLError', 'CanceledError', 'InvalidIdTokenException', 'InvalidTokens', 'NoSessionFoundException',
  'CredentialsException', 'CredentialsNotFoundException', 'GetIdResponseException', 'EmptyTokenStoreException',
  'EmptyTokenRefresherException', 'KeyValueStorageNotFoundException', 'iatNotFoundException',
  'UserUnAuthenticatedException', 'AuthTokenConfigException', 'AuthUserPoolException',
  'AuthUserPoolAndIdentityPoolException', 'InvalidIdentityPoolIdException',
  'TypeError', 'SyntaxError', 'RangeError', 'ReferenceError', 'AbortError', 'TimeoutError', 'SecurityError',
  'QuotaExceededError', 'InvalidStateError',
  'NotAuthorizedException', 'ResourceNotFoundException', 'ResourceConflictException', 'TooManyRequestsException',
  'LimitExceededException', 'InvalidParameterException', 'InvalidIdentityPoolConfigurationException',
  'ExternalServiceException', 'InternalErrorException', 'ForbiddenException', 'UserNotFoundException',
  'UserNotConfirmedException', 'PasswordResetRequiredException',
  'Unauthorized', 'UnauthorizedException', 'BadRequestException', 'ThrottlingException', 'InternalFailure',
  'ServiceUnavailableException', 'ExecutionTimeout', 'MaxSubscriptionsReachedError', 'LimitExceededError',
  'UnsupportedOperation',
] as const

/** What an error's message can say, and the code that a line has in its place: none of the text itself. */
const CODES: readonly [says: RegExp, code: string][] = [
  // Amplify's.
  [/^No current user/, 'no-current-user'],
  [/^No federated jwt/, 'no-federated-jwt'],
  [/^A network error has occurred/, 'network-error'],
  [/Connection failed/, 'connection-failed'],
  [/Connection handshake error/, 'handshake-error'],
  [/Connection timeout|ack timeout|Timeout disconnect/, 'socket-timeout'],
  [/Connection closed|WebSocket is closed/, 'socket-closed'],
  // The data API's.
  [/Not Authorized/, 'not-authorized'],
  [/Permission denied/, 'permission-denied'],
  // WebKit's, for a request.
  [/Load failed/, 'load-failed'],
  [/Failed to fetch/, 'failed-to-fetch'],
  [/appears to be offline/, 'offline'],
  [/network connection was lost/, 'connection-lost'],
  [/timed out/i, 'timed-out'],
  [/Could not connect to the server/, 'no-connection'],
  [/specified hostname could not be found/, 'host-not-found'],
  [/SSL error|secure connection/, 'no-secure-connection'],
  [/access control checks/, 'access-control'],
  // Cognito's, from memory. The identity pool gives most of its refusals the same name.
  [/Invalid login token/i, 'invalid-login-token'],
  [/Token (is |has )?expired/i, 'token-expired'],
  [/Unauthenticated access is not supported/, 'no-guest-access'],
  [/supported provider/, 'provider-not-supported'],
  [/is forbidden/, 'forbidden'],
]

/** An error's name or type, if it is one of `NAMES`. Amplify matches some by how they start. */
function named(text: unknown): string[] {
  if (typeof text !== 'string' || text === '' || text === 'Error') return []
  return [NAMES.find((name) => text === name || text.startsWith(`${name}:`)) ?? 'other']
}

const NAME_PATTERNS = NAMES.filter((name) => name !== 'Unknown').map(
  (name) => [name, new RegExp(`\\b${name}\\b`)] as const,
)

/** What is known of an error's message, which can hold the type of one that it was made from. */
function codesIn(message: unknown): string[] {
  if (typeof message !== 'string') return []
  return [
    ...NAME_PATTERNS.filter(([, pattern]) => pattern.test(message)).map(([name]) => name),
    ...CODES.filter(([says]) => says.test(message)).map(([, code]) => code),
  ]
}

/** The host's answer, if the error has it. */
function statusOf({ response }: Record<string, unknown>): string[] {
  const status = (response as { statusCode?: unknown } | null | undefined)?.statusCode
  return typeof status === 'number' && Number.isInteger(status) && status >= 100 && status < 600 ? [`status=${status}`] : []
}

/** What is known of each error, followed by those that it lists or comes from. Empty for one of which nothing is. */
function reasons(reason: unknown, seen = new Set<unknown>()): string[] {
  if (typeof reason === 'string') return [codesIn(reason).join(' ')]
  if (Array.isArray(reason)) return reason.flatMap((each) => reasons(each, seen))
  if (typeof reason !== 'object' || reason === null || seen.has(reason)) return []
  seen.add(reason)
  const error = reason as Record<string, unknown>
  const known = new Set([...named(error.name), ...named(error.errorType), ...codesIn(error.message), ...statusOf(error)])
  return [
    ...(known.size > 0 || typeof error.message === 'string' ? [[...known].join(' ')] : []),
    ...BEHIND.flatMap((field) => reasons(error[field], seen)),
  ]
}

/**
 * Records which call behind the latest episodes failed, and why, and whether
 * the device said that it was online. **None of it is an error's own text**,
 * which can hold an address or a token: only the names and codes above, and
 * the host's status. `docs/iphone/latest-and-refresh.md` says how to read them.
 */
export function recordLatestFailures(log: PlaybackLog): LatestFailed {
  return (call, reason) => {
    const all = reasons(reason)
    const why = all.filter((each) => each !== '').slice(0, MOST_ERRORS).join(' < ')
    const otherwise = all.length > 0 ? 'unrecognised' : 'no reason given'
    log.record(`latest ${call} failed, ${navigator.onLine ? 'online' : 'offline'}: ${why || otherwise}`)
  }
}

/**
 * The data API, recording each time that the backend first sends the latest
 * episodes. A list on screen doesn't show that it did: it may be the saved
 * copy (`localCopy.ts`), so this goes under that.
 */
export function recordLatestLoads(data: DataApi, log: PlaybackLog): DataApi {
  return {
    ...data,
    observeLatestEpisodes(observer) {
      let loaded = false
      return data.observeLatestEpisodes({
        next(episodes) {
          if (!loaded) log.record(`latest loaded from the backend: ${episodes.length} episodes`)
          loaded = true
          observer.next(episodes)
        },
        error: () => observer.error(),
      })
    },
  }
}
