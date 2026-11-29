import type { KeyValueStorageInterface } from 'aws-amplify/utils'
import type { NativeTokens } from './native/tokens'
import type { AuthService, Device, SignInResult, SignOutResult } from './services'

/** By Amplify's own keys, whichever they are. */
type Tokens = Record<string, string>

/** What the keychain item holds, as JSON. */
interface Item {
  version: 1
  tokens: Tokens
  /**
   * These are a copy of web storage's, and nothing has been stored since. So
   * while web storage has any of its own, those are never older. Without
   * this, only what is here counts, even if it is no tokens at all.
   */
  copied?: true
}

/** What the keys of all of Amplify's tokens start with. */
const TOKEN_KEY = 'CognitoIdentityServiceProvider.'

/** All that this says in the playback log. Each is written out, so that none can ever hold a token or a key. */
type Line =
  | 'sign-in not read from the keychain'
  | 'sign-in item not understood'
  | 'sign-in read from the keychain after all'
  | 'sign-in moved to the keychain'
  | 'sign-in not moved to the keychain'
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
  /** They are web storage's, and it keeps them until a copy is in the keychain. Later changes wait for that. */
  let toCopy = false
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
      if (item && (!item.copied || holds(item.tokens, webTokens()))) {
        tokens = item.tokens
        forgetWebTokens()
      } else {
        tokens = webTokens()
        toCopy = Object.keys(tokens).length > 0
      }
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
    if (toCopy) void save()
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
        if (signedOut !== 'no') return
        if (toCopy) await copy()
        if (!unsaved || !tokens) return
        unsaved = false
        await inTime(native.write({ item: toItem({ tokens }) }))
        // Any there are from before, and no longer count.
        forgetWebTokens()
      } catch {
        say(toCopy ? 'sign-in not moved to the keychain' : 'sign-in not saved to the keychain')
        if (!toCopy) unsaved = true
      }
    })

  /** Copies web storage's tokens to the keychain. Only once the copy has been read back, and is the same, do they go. */
  async function copy() {
    const item = toItem({ tokens: webTokens(), copied: true })
    await inTime(native.write({ item }))
    const answer = await inTime(native.read())
    if (answer.found !== true || answer.item !== item) throw new Error('Not the same')
    toCopy = false
    say('sign-in moved to the keychain')
    forgetWebTokens()
  }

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
   * Removes every token from the keychain, then from web storage. Whether none
   * is left in either, as far as reading them shows.
   *
   * An item with no tokens is left in the keychain, in one write. From then
   * on, however soon the app ends, no launch takes up any of web storage's.
   */
  async function empty(): Promise<boolean> {
    const item = toItem({ tokens: {} })
    try {
      // Whether this worked is for the keychain to say. It could be that nothing can be written, and nothing is there.
      await inTime(native.write({ item })).catch(() => {})
      const left = await inTime(native.read())
      if (left.found !== false && left.item !== item) return false
      forgetWebTokens()
      return Object.keys(webTokens()).length === 0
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
    toCopy = false
    unsaved = false
    try {
      return await auth.signOut()
    } finally {
      signedOut = 'done'
      refreshTokens(tokens).forEach((token) => ended.add(token))
      tokens = {}
      accepted = {}
    }
  }

  async function signIn(auth: AuthService, email: string, password: string): Promise<SignInResult> {
    if (!(await open())) return { ok: false, message: 'Sign-in failed. TinCan can’t use this phone’s keychain. Try again.' }
    const before = signedOut
    signedOut = 'no'
    const result = await auth.signIn(email, password)
    if (result.ok) {
      // Web storage's are from a session that is over.
      toCopy = false
      await accept()
    } else {
      signedOut = before
    }
    return result
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    if (!tokens) void open()
    else if (toCopy || unsaved) void save()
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

    /** Amplify's sign-in, which is asked nothing until the keychain has been read. */
    withTokens: (auth: AuthService): AuthService => ({
      signIn: (email, password) => signIn(auth, email, password),
      // One at a time, as asking twice has nothing more to do.
      signOut: () => (signingOut ??= signOut(auth).finally(() => (signingOut = null))),
      storedSession: async () => ((await open()) ? auth.storedSession() : { status: 'unconfirmed' }),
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

const toItem = (item: Omit<Item, 'version'>) => JSON.stringify({ version: 1, ...item } satisfies Item)

const refreshTokens = (tokens: Tokens) =>
  Object.entries(tokens).flatMap(([key, token]) => (key.endsWith('.refreshToken') ? [token] : []))

/** Whether each of `some` is among `all`, and the same. */
const holds = (all: Tokens, some: Tokens) => Object.entries(some).every(([key, token]) => all[key] === token)

/** Those that Amplify has in web storage, where earlier builds kept them. Throws if it can't be read. */
function webTokens(): Tokens {
  const tokens: Tokens = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    const token = key?.startsWith(TOKEN_KEY) ? localStorage.getItem(key) : null
    if (key !== null && token !== null) tokens[key] = token
  }
  return tokens
}

/** If it can't now, that is tried again at the next launch. */
function forgetWebTokens() {
  try {
    for (const key of Object.keys(webTokens())) localStorage.removeItem(key)
  } catch {
    // Storage is unavailable.
  }
}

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
  const { version, tokens } = (item ?? {}) as Partial<Item>
  return (
    version === 1 &&
    typeof tokens === 'object' &&
    tokens !== null &&
    !Array.isArray(tokens) &&
    Object.values(tokens).every((token) => typeof token === 'string')
  )
}
