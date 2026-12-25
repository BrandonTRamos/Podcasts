import type { KeyValueStorageInterface } from 'aws-amplify/utils'
import type { NativeTokens } from './native/tokens'
import type { AuthService, Device, SignedIn, SignInResult, SignOutResult } from './services'

/** By Amplify's own keys, whichever they are. */
type Tokens = Record<string, string>

/**
 * What the keychain item holds, as JSON. Only what is here counts, even if it
 * is no tokens at all. Build 8.1 may have marked it `copied` from web storage,
 * which is read like anything else it doesn't know.
 */
interface Item {
  version: 1
  tokens: Tokens
  /** Cognito subject, available for offline listening even while token renewal has to wait. */
  owner?: string
  /** Committed in the same write as removal or replacement of the credentials. */
  clearing?: string
}

/** All that this says in the playback log. Each is written out, so that none can ever hold a token or a key. */
type Line =
  | 'sign-in not read from the keychain'
  | 'sign-in item not understood'
  | 'sign-in read from the keychain after all'
  | 'sign-in not saved to the keychain'
  | 'sign-in not removed'

/** The item can be read, but this version of the app doesn't know what it says. */
class NotUnderstood extends Error {}

/** How long native code has to answer. The app opens without the session if it takes longer. */
const ANSWER_MS = 3_000

/** How long after the keychain couldn't be read it is tried again: each time twice as long, up to the last. */
const FIRST_RETRY_MS = 1_000
const LAST_RETRY_MS = 60_000

/**
 * The iPhone app's sign-in: Amplify's, with the tokens kept in the keychain
 * and not in web storage, which iOS may clear.
 *
 * The keychain is read once for each page. From then on, Amplify is given the
 * tokens from memory. **Until it has been read, there is no telling whether
 * the listener is signed in**: Amplify takes any error in reading a token for
 * there being none, so it isn't asked.
 */
export function createIphoneSession(native: NativeTokens, log: { record(line: Line): void }) {
  /** What Amplify has stored. Null until the keychain has been read. */
  let tokens: Tokens | null = null
  let owner: string | undefined
  let confirmed = false
  let signingIn = false
  let generation = 0
  let clearing: string | undefined
  /** The keychain doesn't have the latest of them. */
  let unsaved = false
  let saving: ReturnType<typeof setTimeout> | undefined
  let opening: Promise<boolean> | null = null
  /** It couldn't be read at first. */
  let failed = false
  let retryMs = FIRST_RETRY_MS
  let retry: ReturnType<typeof setTimeout> | undefined
  const said = new Set<Line>()
  /** Each once for each page, as some are tried again and again. Native code says why it couldn't. */
  function say(line: Line) {
    if (!said.has(line)) log.record(line)
    said.add(line)
  }

  const inTurn = queueOfActs()
  /**
   * From when the listener asks to sign out until they next sign in, nothing
   * is saved, even if it fails: that could put back what it did remove. Once
   * it is done, Amplify can't store anything either.
   */
  let signedOut: 'no' | 'asked' | 'done' = 'no'
  let signingOut: Promise<SignOutResult> | null = null
  /** The refresh tokens that this page has signed out of. */
  const ended = new Set<string>()
  /** The tokens before the changes not yet looked at by `accept`. */
  let accepted: Tokens = {}
  /** Told once the keychain can be read, after it couldn't be. */
  const waiting = new Set<() => void>()

  /** Reads the keychain, if it hasn't been. Whether it now has been. */
  function open(): Promise<boolean> {
    if (tokens) return Promise.resolve(true)
    opening ??= read().finally(() => (opening = null))
    return opening
  }

  async function read(): Promise<boolean> {
    clearTimeout(retry)
    try {
      const item = await stored()
      // Signing out doesn't wait for a read, and this one could be from before it.
      if (tokens) return true
      tokens = item?.tokens ?? {}
      owner = item?.owner
      clearing = item?.clearing
      accepted = { ...tokens }
    } catch (error) {
      say(error instanceof NotUnderstood ? 'sign-in item not understood' : 'sign-in not read from the keychain')
      retry = setTimeout(() => void open(), retryMs)
      retryMs = Math.min(retryMs * 2, LAST_RETRY_MS)
      failed = true
      return false
    }
    if (failed) {
      say('sign-in read from the keychain after all')
      waiting.forEach((tell) => queueMicrotask(tell))
    }
    return true
  }

  /** What the keychain holds: null for nothing. Throws if that can't be told. */
  async function stored(): Promise<Item | null> {
    const answer = await inTime(native.read())
    if (answer.found === false) return null
    if (answer.found !== true) throw new Error('No answer')
    return fromItem(answer.item)
  }

  /** Brings the keychain up to date. If it can't be now, that is tried again at the next change or return to the app. */
  const save = () =>
    inTurn(async () => {
      try {
        if (signingIn || signedOut !== 'no' || !unsaved || !tokens) return
        unsaved = false
        await inTime(native.write({ item: toItem(tokens, owner, clearing) }))
      } catch {
        say('sign-in not saved to the keychain')
        unsaved = true
      }
    })

  /**
   * Amplify stores one token after another, with no wait between them. They
   * are saved together once it is done, so that the keychain never has some of
   * one set and some of another.
   */
  function changed() {
    saving ??= setTimeout(() => void accept())
  }

  /** Saves what has changed. A renewal that began before signing out can end after signing in again: that is undone. */
  function accept(): Promise<void> {
    clearTimeout(saving)
    saving = undefined
    if (!tokens) return Promise.resolve()
    if (refreshTokens(tokens).some((token) => ended.has(token))) tokens = { ...accepted }
    accepted = { ...tokens }
    unsaved = true
    return save()
  }

  /**
   * Removes every token from the keychain, in one write that leaves an item
   * with no tokens. Whether none is left, as far as reading it shows.
   */
  async function empty(): Promise<boolean> {
    const item = toItem({}, undefined, owner)
    try {
      // Whether this worked is for the keychain to say. It could be that nothing can be written, and nothing is there.
      await inTime(native.write({ item })).catch(() => {})
      const left = await inTime(native.read())
      return left.found === false || left.item === item
    } catch {
      return false
    }
  }

  async function signOut(auth: AuthService, stop: () => Promise<void>, removed?: () => void): Promise<SignOutResult> {
    // Amplify needs them to end the session at Cognito. If they can't be read, they are only removed.
    await open()
    generation++
    confirmed = false
    signedOut = 'asked'
    if (!(await inTurn(empty))) {
      say('sign-in not removed')
      return { ok: false }
    }
    // From here on, the phone no longer has them, whatever happens.
    tokens ??= {}
    unsaved = false
    refreshTokens(tokens).forEach((token) => ended.add(token))
    clearing = owner
    owner = undefined
    removed?.()
    try {
      // Do not leave the lock screen playing while Cognito is unreachable.
      await stop().catch(() => {}) // The cleanup gate retries before another login.
      await auth.signOut().catch(() => {})
      return { ok: true }
    } finally {
      signedOut = 'done'
      refreshTokens(tokens).forEach((token) => ended.add(token))
      tokens = {}
      accepted = {}
    }
  }

  async function signIn(auth: AuthService, email: string, password: string): Promise<SignInResult> {
    if (!(await open())) return { ok: false, message: 'Sign-in failed. TinCan can’t use this phone’s keychain. Try again.' }
    const started = ++generation
    const before = signedOut
    signedOut = 'no'
    // Amplify writes individual keys before it returns the authenticated
    // subject. Never persist a replacement token set with the old subject.
    signingIn = true
    const staged: Tokens = {}
    const result = await auth.signIn(email, password, staged).finally(() => { signingIn = false })
    if (result.ok) return complete(result)
    signedOut = before
    if (result.step !== 'newPassword') return result
    return {
      ...result,
      async confirm(password, claim) {
        const interrupted = { ok: false, message: 'Password setup interrupted. Sign in again.' } as const
        if (started !== generation) return interrupted
        const answer = await result.confirm(password, claim)
        if (!answer.ok) return answer
        if (started !== generation || !claim()) return interrupted
        tokens = staged
        return complete(answer)
      },
    }
  }

  async function complete(result: SignedIn) {
    signedOut = 'no'
    confirmed = true
    if (owner && owner !== result.user.id) clearing = owner
    owner = result.user.id
    await accept()
    return result
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (!tokens) void open()
    else if (unsaved) void save()
  })

  async function opened(): Promise<Tokens> {
    if (!(await open()) || !tokens) throw new Error('The keychain can’t be read')
    return tokens
  }

  /** For Amplify to keep its tokens in. */
  const storage: KeyValueStorageInterface = {
    getItem: async (key) => (await opened())[key] ?? null,
    async setItem(key, value) {
      const all = await opened()
      if (signedOut === 'done') return
      all[key] = value
      changed()
    },
    async removeItem(key) {
      const all = await opened()
      if (signedOut === 'done') return
      delete all[key]
      changed()
    },
    async clear() {
      const all = await opened()
      if (signedOut === 'done') return
      for (const key of Object.keys(all)) delete all[key]
      changed()
    },
  }

  return {
    storage,
    owner: () => owner,
    confirmed: () => confirmed && !clearing,
    async pendingCleanup() {
      // With a replacement login, a restart must resume the handover rather
      // than reopen the outgoing account. Retry a failed keychain write first.
      if (clearing && owner && unsaved) {
        await save()
        if (unsaved) throw new Error('Account switch not saved')
      }
      return clearing
    },
    async cleaned() {
      clearing = undefined
      if (signedOut === 'done') {
        // A failed write here simply repeats the idempotent cleanup on the next launch.
        await inTurn(() => inTime(native.write({ item: toItem({}) }))).catch(() => {})
      } else {
        unsaved = true
        await save()
      }
    },

    /** Amplify's sign-in, which is asked nothing until the keychain has been read. */
    withTokens: (auth: AuthService, stop: () => Promise<void>, isOnline: () => boolean): AuthService => ({
      refreshPreparedAccess: auth.refreshPreparedAccess,
      // Neither step needs a session or changes the owner of this phone's library.
      confirmReset: auth.confirmReset,
      requestResetCode: auth.requestResetCode,
      async changePassword(current, next, stillOpen) {
        const canSubmit = () => stillOpen() && isOnline()
        if (!confirmed || !owner || clearing || !canSubmit()) return 'unavailable'
        const started = generation
        // Renew before handing over either password. A failed renewal means
        // nothing was submitted, unlike losing the reply to a password change.
        const session = await auth.storedSession()
        if (started !== generation || !canSubmit()) return 'unavailable'
        if (session.status === 'signedOut') {
          confirmed = false
          return 'expired'
        }
        if (session.status !== 'signedIn' || session.user.id !== owner) return 'unavailable'
        const result = await auth.changePassword(current, next, canSubmit)
        if (started !== generation) return 'unavailable'
        if (result === 'expired' && stillOpen()) {
          // Cognito can refuse an otherwise unexpired access token. Amplify
          // would trust it again on launch. Retire only the credentials,
          // keeping the owner and pending changes for the next sign-in.
          generation++
          confirmed = false
          if (tokens) refreshTokens(tokens).forEach((token) => ended.add(token))
          tokens = {}
          await accept()
        }
        return result
      },
      signIn: (email, password) => signIn(auth, email, password),
      // One at a time, as asking twice has nothing more to do.
      signOut: (removed) => (signingOut ??= signOut(auth, stop, removed).finally(() => (signingOut = null))),
      async storedSession() {
        const checking = generation
        confirmed = false
        if (!(await open()) || checking !== generation) return { status: 'unconfirmed' }
        const session = await auth.storedSession()
        if (checking !== generation) return { status: 'unconfirmed' }
        const renewed = owner && session.status === 'signedIn' && session.user.id === owner
        confirmed = session.status === 'signedIn' && signedOut === 'no'
        if (renewed && confirmed) waiting.forEach((tell) => queueMicrotask(tell))
        if (session.status === 'signedIn' && owner !== session.user.id && signedOut === 'no') {
          if (owner) clearing = owner
          owner = session.user.id
          unsaved = true
          await save()
        }
        return session
      },
    }),

    /**
     * The device, whose watchers are also told when the keychain can be read
     * after all. Whatever waits for the network to try again needs the tokens
     * as much, and would otherwise not be told of them.
     */
    withWaiting: <D extends Pick<Device, 'watchConnectivity'>>(device: D): D => ({
      ...device,
      watchConnectivity(listener) {
        const stop = device.watchConnectivity(listener)
        waiting.add(listener)
        return () => {
          stop()
          waiting.delete(listener)
        }
      },
    }),
  }
}

const toItem = (tokens: Tokens, owner?: string, clearing?: string) =>
  JSON.stringify({ version: 1, tokens, owner, clearing } satisfies Item)

const refreshTokens = (tokens: Tokens) =>
  Object.entries(tokens).flatMap(([key, token]) => (key.endsWith('.refreshToken') ? [token] : []))

/** Returns what does one thing at a time, in the order given. */
function queueOfActs() {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(act: () => Promise<T>): Promise<T> => {
    const done = last.then(act)
    last = done.catch(() => {})
    return done
  }
}

/** Rejects if there is no answer in time. */
function inTime<T>(answer: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('No answer in time')), ANSWER_MS)
    answer.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

/** Never throws what parsing it did: that can quote what it was given. */
function fromItem(text: string): Item {
  try {
    const item: unknown = JSON.parse(text)
    if (isItem(item)) return item
  } catch {
    // Not JSON.
  }
  throw new NotUnderstood()
}

/** Whether this version of the app knows what it holds. A later one may have written it. */
function isItem(item: unknown): item is Item {
  const { version, tokens, owner, clearing } = (item ?? {}) as Partial<Item>
  return (
    version === 1 &&
    (owner === undefined || (typeof owner === 'string' && !!owner)) &&
    (clearing === undefined || (typeof clearing === 'string' && !!clearing)) &&
    typeof tokens === 'object' &&
    tokens !== null &&
    !Array.isArray(tokens) &&
    Object.values(tokens).every((token) => typeof token === 'string')
  )
}
