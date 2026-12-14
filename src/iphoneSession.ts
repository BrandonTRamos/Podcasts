import type { KeyValueStorageInterface } from 'aws-amplify/utils'
import type { NativeTokens } from './native/tokens'
import type { AuthService, Device, SignInResult, SignOutResult } from './services'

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
  email?: string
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

/** How long native code has to answer. A longer wait shows Retry instead of content. */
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
  let login: string | undefined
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
      if (item?.owner && refreshTokens(item.tokens).length && !boundTo(item.tokens, item.owner)) throw new NotUnderstood()
      tokens = item?.tokens ?? {}
      owner = item?.owner
      login = item?.email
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
        if (signedOut !== 'no' || !unsaved || !tokens) return
        unsaved = false
        await inTime(native.write({ item: toItem(tokens, owner, login) }))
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
    const item = toItem({})
    try {
      // Whether this worked is for the keychain to say. It could be that nothing can be written, and nothing is there.
      await inTime(native.write({ item })).catch(() => {})
      const left = await inTime(native.read())
      return left.found === false || left.item === item
    } catch {
      return false
    }
  }

  async function signOut(auth: AuthService): Promise<SignOutResult> {
    // Amplify needs them to end the session at Cognito. If they can't be read, they are only removed.
    await open()
    signedOut = 'asked'
    if (!(await inTurn(empty))) {
      say('sign-in not removed')
      return { ok: false }
    }
    // From here on, the phone no longer has them, whatever happens.
    tokens ??= {}
    unsaved = false
    try {
      return await auth.signOut()
    } finally {
      signedOut = 'done'
      owner = undefined
      login = undefined
      refreshTokens(tokens).forEach((token) => ended.add(token))
      tokens = {}
      accepted = {}
    }
  }

  async function signIn(auth: AuthService, email: string, password: string, confirm = false): Promise<SignInResult> {
    if (!(await open())) return { ok: false, message: 'Sign-in failed. TinCan can’t use this phone’s keychain. Try again.' }
    const before = signedOut
    signedOut = 'no'
    const result = confirm && auth.confirmPassword ? await auth.confirmPassword(email, password) : await auth.signIn(email, password)
    if (result.ok) {
      owner = result.user.id
      login = result.user.email
      await accept()
    } else {
      signedOut = before
    }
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
    // Never replace a failed write with a read of an older sign-in during admission.
    unsavedItem: () => unsaved && tokens && signedOut === 'no' ? toItem(tokens, owner, login) : undefined,
    offlineUser: () => owner && login && tokens && boundTo(tokens, owner) ? { id: owner, email: login } : undefined,

    /** Amplify's sign-in, which is asked nothing until the keychain has been read. */
    withTokens: (auth: AuthService): AuthService => ({
      signIn: (email, password) => signIn(auth, email, password),
      confirmPassword: (email, password) => signIn(auth, email, password, true),
      // One at a time, as asking twice has nothing more to do.
      signOut: () => (signingOut ??= signOut(auth).finally(() => (signingOut = null))),
      async storedSession() {
        if (!(await open())) return { status: 'unconfirmed' }
        const session = await auth.storedSession()
        // An expired credential cannot authorize another offline launch.
        if (session.status === 'signedOut') owner = undefined
        if (session.status === 'signedIn' && signedOut === 'no') {
          if (owner !== session.user.id || login !== session.user.email) {
            owner = session.user.id
            login = session.user.email
            unsaved = true
          }
          // Native admission reads this item immediately, even when only the bearer changed.
          if (saving !== undefined) await accept()
          else await save()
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

const toItem = (tokens: Tokens, owner?: string, email?: string) => JSON.stringify({ version: 1, tokens, owner, email } satisfies Item)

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
  const { version, tokens, owner, email } = (item ?? {}) as Partial<Item>
  return (
    version === 1 &&
    (owner === undefined || typeof owner === 'string') &&
    (email === undefined || typeof email === 'string') &&
    typeof tokens === 'object' &&
    tokens !== null &&
    !Array.isArray(tokens) &&
    Object.values(tokens).every((token) => typeof token === 'string')
  )
}

/** Offline is not a new authentication. Require the whole token pair of the listener previously
 * written by this app. This consistency check alone never authorizes an upgrade or a server request. */
function boundTo(tokens: Tokens, owner: string) {
  const entries = Object.entries(tokens)
  const users = entries.filter(([key]) => key.endsWith('.LastAuthUser'))
  if (users.length !== 1) return false
  const [key, username] = users[0]
  const prefix = key.slice(0, -'LastAuthUser'.length) + username + '.'
  if (!tokens[prefix + 'refreshToken']) return false
  try {
    return ['accessToken', 'idToken'].every(name => {
      const body = tokens[prefix + name].split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
      return JSON.parse(atob(body)).sub === owner
    })
  } catch {
    return false
  }
}
