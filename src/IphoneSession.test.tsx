import { Amplify } from 'aws-amplify'
import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { cognitoUserPoolsTokenProvider } from 'aws-amplify/auth/cognito'
import { amplifyServices } from './amplifyServices'
import { assembleIphoneServices } from './iphoneAssembly'
import { browserDevice } from './device'
import { localStorageText } from './playbackLog'
import { FakeCognito, fakeOutputs } from './test/fakeCognito'
import { type FakeDataApi, fakeDataApi, FakeNativeBridge } from './test/fakes'
import { chooseLibraryAction, openLibrary } from './test/ui'

// Staying signed in on the iPhone. The services are the iPhone app's own, with
// Amplify's own sign-in, as it is Amplify that reads, renews and clears the
// tokens. Native code, Cognito and the data API are fakes.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

type User = ReturnType<typeof userEvent.setup>

let cognito: FakeCognito
let data: FakeDataApi
/** Every line of the playback log, as each launch had it. */
let logs: (() => string[])[]

beforeEach(() => {
  cognito = new FakeCognito()
  data = fakeDataApi()
  logs = []
  data.seedPodcast('https://feeds.example.com/show.xml', { title: 'The Example Show' })
})

afterEach(() => {
  // Whatever happened, no token, or who it is for, is in the log.
  expect(logs.flatMap((lines) => lines()).join('\n')).not.toMatch(/fake-|other-|not-signed|Cognito|example.user|example.com/)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

/** The data API as it is: it answers only a call that has a token. */
function needingTokens(api: FakeDataApi): FakeDataApi {
  return {
    ...api,
    observePodcasts(observer) {
      let stop = () => {}
      getCurrentUser().then(
        () => (stop = api.observePodcasts(observer)),
        () => observer.error(),
      )
      return () => stop()
    },
  }
}

// A failed write can leave no bearer or an expired bearer in storage. Model native admission,
// not a successful entitlement independent of the session that actually arrived.
function requireCurrentBearer(native: FakeNativeBridge) {
  const page = native.openPage()
  page.verify = async (owner, _generation, unsaved?: string) => {
    const text = unsaved ?? native.tokens.item
    if (!text) throw new Error('Missing credential')
    const { tokens } = JSON.parse(text) as { tokens: Record<string, string> }
    const bearer = Object.entries(tokens).find(([key]) => key.endsWith('.accessToken'))?.[1]
    if (!bearer) throw new Error('Missing bearer')
    const payload = JSON.parse(atob(bearer.split('.')[1]))
    if (payload.sub !== owner || payload.exp <= Date.now() / 1000) throw new Error('Invalid bearer')
    return true
  }
  vi.spyOn(native, 'openPage').mockReturnValueOnce(page)
}

function launch(native: FakeNativeBridge) {
  const bridge = native.openPage()
  Amplify.configure(fakeOutputs)
  const services = assembleIphoneServices({
    bridge, device: browserDevice(), logText: localStorageText('tincan.playbackLog'),
    legacyOwner: async () => true,
    backend(session) {
      cognitoUserPoolsTokenProvider.setKeyValueStorage(session.storage)
      return { auth: amplifyServices().auth, data: () => needingTokens(data) }
    },
  })
  logs.push(() => services.device.playbackLog.lines())
  const { unmount } = render(<App services={services} />)
  return { services, unmount, user: userEvent.setup() }
}

async function signIn(user: User) {
  await user.type(await screen.findByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

/** The app's own screens, which show only to a listener who hasn't signed out. */
const appOpen = () => screen.findByRole('navigation', { name: 'Sections' })

const signInScreen = () => screen.queryByLabelText('Password')

/** Signs in, then ends the app. Returns native code as the next launch finds it. */
async function signedIn(native = new FakeNativeBridge()) {
  const app = launch(native)
  await signIn(app.user)
  await appOpen()
  app.unmount()
  return native.endApp()
}

function goOffline() {
  cognito.offline = true
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
}

/** Lets everything that can happen by itself at once happen. */
async function settle() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)))
}

/** The listener leaves the app and comes back to it. */
async function comeBack() {
  for (const state of ['hidden', 'visible']) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
  }
  await settle()
}

/** How many lines of the log say this. */
const logged = ({ services }: ReturnType<typeof launch>, what: string) =>
  services.device.playbackLog.lines().filter((line) => line.includes(what)).length

/** Every token that Amplify has in web storage, by its own keys. */
const inWebStorage = () =>
  Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('CognitoIdentityServiceProvider')))

const inKeychain = (native: FakeNativeBridge) =>
  native.tokens.item === null ? null : (JSON.parse(native.tokens.item) as { tokens: object }).tokens

async function signOut(user: User) {
  await openLibrary(user)
  await chooseLibraryAction(user, 'Sign out')
}

/** There is no token in the keychain or in web storage, and the next launch asks to sign in. */
async function expectSignedOutForGood(native: FakeNativeBridge, app: ReturnType<typeof launch>) {
  expect(inKeychain(native) ?? {}).toEqual({})
  expect(inWebStorage()).toEqual({})
  app.unmount()
  const next = native.endApp()
  launch(next)
  expect(await screen.findByLabelText('Password')).toBeInTheDocument()
  expect(inKeychain(next) ?? {}).toEqual({})
}

/** The app is open, and signed in. */
async function expectSignedIn(app: ReturnType<typeof launch>) {
  await appOpen()
  expect(await app.services.auth.storedSession()).toMatchObject({ status: 'signedIn' })
  expect(signInScreen()).not.toBeInTheDocument()
}

describe('once signed in', () => {
  it('is still signed in after a relaunch with web storage emptied', async () => {
    const native = new FakeNativeBridge()
    const app = launch(native)
    await signIn(app.user)
    await appOpen()
    app.unmount()
    const next = native.endApp()
    localStorage.clear()
    sessionStorage.clear()

    const relaunched = launch(next)

    await appOpen()
    expect(await relaunched.services.auth.storedSession()).toEqual({
      status: 'signedIn',
      user: { id: 'example-user', email: owner.email },
    })
  })

  it('reads an item still marked as a copy from web storage like any other, whatever web storage holds', async () => {
    const native = await signedIn()
    const tokens = inKeychain(native)!
    native.tokens.item = JSON.stringify({ version: 1, tokens, copied: true })
    // As an earlier build could have left it.
    for (const key of Object.keys(tokens)) if (key.endsWith('.refreshToken')) localStorage.setItem(key, 'other-refresh')

    const app = launch(native)

    await expectSignedIn(app)
    expect(inKeychain(native)).toEqual(tokens)
  })
})

describe('when the keychain can’t be read', () => {
  for (const online of [true, false]) {
    it(`blocks the library and changes nothing, ${online ? 'online' : 'offline'}`, async () => {
      const native = await signedIn()
      const { item, writes } = native.tokens
      native.tokens.unreadable = true
      if (!online) goOffline()

      const app = launch(native)
      await screen.findByRole('button', { name: 'Retry' })
      expect(screen.queryByRole('navigation')).toBeNull()
      await comeBack()

      expect(signInScreen()).not.toBeInTheDocument()
      expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument()
      expect(await app.services.auth.storedSession()).toEqual({ status: 'unconfirmed' })
      expect(native.tokens).toMatchObject({ item, writes })
      expect(logged(app, 'sign-in not read from the keychain')).toBe(1)
    })
  }

  for (const [what, item] of [
    ['isn’t JSON', 'not JSON'],
    ['is from a later version of the app', JSON.stringify({ version: 2, sealed: 'example' })],
    ['has lost its tokens', JSON.stringify({ version: 1 })],
  ]) {
    it(`does the same with an item that ${what}`, async () => {
      const native = await signedIn()
      native.tokens.item = item
      const { writes } = native.tokens

      const app = launch(native)
      await screen.findByRole('button', { name: 'Retry' })
      expect(screen.queryByRole('navigation')).toBeNull()
      await comeBack()

      expect(await app.services.auth.storedSession()).toEqual({ status: 'unconfirmed' })
      expect(signInScreen()).not.toBeInTheDocument()
      expect(native.tokens).toMatchObject({ item, writes })
      expect(logged(app, 'sign-in item not understood')).toBe(1)
    })
  }

  // Amplify reads several times, and takes a first that fails for there being no session.
  for (const [what, first] of [
    ['fails', () => Promise.reject(new Error('Not read'))],
    ['says neither that there is an item nor that there is none', async () => ({}) as never],
  ] as const) {
    it(`never shows the sign-in screen if only the first answer ${what}`, async () => {
      const native = await signedIn()
      native.tokens.insteadOfRead = first

      launch(native)

      await waitFor(() => expect(document.querySelector('nav, main')).toBeInTheDocument())
      expect(signInScreen()).not.toBeInTheDocument()
    })
  }

  it('offers retry rather than opening the library if there is never an answer', async () => {
    const native = await signedIn()
    native.tokens.unreadable = true
    native.tokens.insteadOfRead = () => new Promise(() => {})

    launch(native)

    await screen.findByRole('button', { name: 'Retry' }, { timeout: 10_000 })
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(signInScreen()).not.toBeInTheDocument()
  }, 15_000)

  it('is signed in, and loads the library, as soon as it can be read, with nothing else having happened', async () => {
    const native = await signedIn()
    localStorage.clear()
    native.tokens.unreadable = true
    const app = launch(native)
    await screen.findByRole('button', { name: 'Retry' })
    expect(screen.queryByRole('navigation')).toBeNull()

    native.tokens.unreadable = false
    await screen.findByRole('navigation', {}, { timeout: 10_000 })
    await openLibrary(app.user)

    expect(await screen.findByRole('button', { name: /The Example Show/ }, { timeout: 10_000 })).toBeInTheDocument()
    expect(signInScreen()).not.toBeInTheDocument()
    await waitFor(async () => expect((await app.services.auth.storedSession()).status).toBe('signedIn'))
  }, 20_000)
})

describe('renewing the session', () => {
  /** Signed in, with tokens that have since expired. */
  async function expired() {
    cognito.tokenSeconds = -60
    const native = await signedIn()
    await settle()
    cognito.tokenSeconds = 3600
    return native
  }

  it('needs the network, so with none the app opens on what it has, and the session stays', async () => {
    const native = await expired()
    const { item } = native.tokens
    goOffline()

    const app = launch(native)
    await appOpen()
    await comeBack()

    expect(await app.services.auth.storedSession()).toEqual({ status: 'unconfirmed' })
    expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument()
    expect(native.tokens.item).toBe(item)
  })

  // Native admission must see the new bearer, not the expired one that started renewal.
  it('commits a renewal before opening the native library for the same listener', async () => {
    const native = await expired()
    const old = native.tokens.item
    const page = native.openPage()
    let seen: string | null = null
    page.verify = async () => { seen = native.tokens.item; return true }
    vi.spyOn(native, 'openPage').mockReturnValueOnce(page)
    const app = launch(native)
    await expectSignedIn(app)
    expect(seen !== null && seen !== old && seen === native.tokens.item).toBe(true)
  })

  it('saves the new tokens, always with a whole set in the keychain', async () => {
    const native = await expired()
    const { item } = native.tokens

    const app = launch(native)

    await expectSignedIn(app)
    await waitFor(() => expect(native.tokens.item).not.toBe(item))
    for (const written of native.tokens.written) {
      const kinds = Object.keys((JSON.parse(written) as { tokens: object }).tokens).map((key) => key.split('.').at(-1))
      expect(kinds).toEqual(expect.arrayContaining(['LastAuthUser', 'accessToken', 'idToken', 'refreshToken', 'signInDetails']))
    }
    const renewed = /"renewal":(\d+)/
    const times = Object.entries(inKeychain(native)!).flatMap(([key, token]: [string, string]) =>
      /(access|id)Token$/.test(key) ? [renewed.exec(atob(token.split('.')[1]))![1]] : [],
    )
    expect(new Set(times).size).toBe(1)
  })

  it('keeps the listener signed in if the new tokens can’t be saved, and saves them once it can', async () => {
    const native = await expired()
    const { item } = native.tokens
    native.tokens.unwritable = true
    requireCurrentBearer(native)
    const app = launch(native)
    await expectSignedIn(app)
    await settle()
    expect(native.tokens.item).toBe(item)
    expect(logged(app, 'sign-in not saved')).toBe(1)

    native.tokens.unwritable = false
    await comeBack()

    expect(native.tokens.item).not.toBe(item)
    app.unmount()
    goOffline()
    await expectSignedIn(launch(native.endApp()))
  })

  it('removes the tokens, and asks to sign in, only once Cognito says that the session is over', async () => {
    const native = await expired()
    cognito.sessionOver = true

    launch(native)

    await signIn(userEvent.setup())
    cognito.sessionOver = false
    await appOpen()
    expect(JSON.stringify(inKeychain(native))).toContain('fake-refresh-2')
    expect(JSON.stringify(inKeychain(native))).not.toContain('fake-refresh-1')
  })
})

describe('signing out', () => {
  async function running() {
    const native = await signedIn()
    const app = launch(native)
    await expectSignedIn(app)
    return { native, app }
  }

  it('removes every token from the phone, and ends the session at Cognito', async () => {
    const { native, app } = await running()

    await signOut(app.user)

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    expect(cognito.ended).toEqual(['fake-refresh-1'])
    await expectSignedOutForGood(native, app)
  })

  it('does so with no network too', async () => {
    const { native, app } = await running()
    goOffline()

    await signOut(app.user)

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    await expectSignedOutForGood(native, app)
  })

  it('is done on the phone even if the app ends while Cognito is being told', async () => {
    const { native, app } = await running()
    const revoking = cognito.hold('RevokeToken')

    await signOut(app.user)

    await waitFor(() => expect(revoking.waiting()).toBe(1))
    await expectSignedOutForGood(native, app)
  })

  const failures: Record<string, (native: FakeNativeBridge) => void> = {
    'can’t be written to': (native) => {
      native.tokens.unwritable = true
    },
    'can’t be checked afterwards': (native) => {
      native.tokens.unreadable = true
    },
    'still has them afterwards': (native) => {
      const { item } = native.tokens
      native.tokens.afterWrite = () => {
        native.tokens.item = item
      }
    },
  }
  for (const [what, fail] of Object.entries(failures)) {
    it(`says that it hasn’t been done if the keychain ${what}, and can be tried again`, async () => {
      const { native, app } = await running()
      localStorage.setItem('tincan.device.example', 'kept')
      fail(native)

      await signOut(app.user)

      expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t sign out')
      expect(signInScreen()).not.toBeInTheDocument()
      expect(cognito.ended).toEqual([])
      expect(await app.services.auth.storedSession()).toMatchObject({ status: 'signedIn' })
      expect(localStorage.getItem('tincan.device.example')).toBe('kept')
      expect(logged(app, 'sign-in not removed')).toBe(1)

      Object.assign(native.tokens, { unwritable: false, unreadable: false })
      await app.user.click(screen.getByRole('button', { name: 'Retry' }))
      expect(await screen.findByLabelText('Password')).toBeInTheDocument()
      await expectSignedOutForGood(native, app)
    })
  }

  it('never puts back what it did remove, though it says that it hasn’t been done', async () => {
    const { native, app } = await running()
    native.tokens.unreadable = true

    await signOut(app.user)

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t sign out')
    expect(inKeychain(native)).toEqual({})
    native.tokens.unreadable = false
    // What was removed is never put back, though the listener hasn't tried again.
    await comeBack()
    await act(() => fetchAuthSession({ forceRefresh: true }))
    await settle()
    expect(inKeychain(native)).toEqual({})
    expect(await app.services.auth.storedSession()).toMatchObject({ status: 'signedIn' })
  })

  it('cannot sign out an unknown listener while a slow keychain read is pending', async () => {
    const native = await signedIn()
    const item = native.tokens.item!
    native.tokens.unreadable = true
    const app = launch(native)
    const retry = await screen.findByRole('button', { name: 'Retry' })
    let answer!: () => void
    native.tokens.insteadOfRead = async () => {
      await new Promise<void>((resolve) => (answer = resolve))
      return { found: true, item }
    }
    await app.user.click(retry)
    expect(screen.queryByText('Sign out')).toBeNull()
    expect(native.tokens.item).toBe(item)
    native.tokens.unreadable = false
    await act(async () => answer())
    await signOut(app.user)
    await screen.findByLabelText('Password')
    await expectSignedOutForGood(native, app)
  })

  it('works if the keychain can’t be written to, when it has nothing', async () => {
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    requireCurrentBearer(native)
    const app = launch(native)
    await signIn(app.user)
    await expectSignedIn(app)

    await signOut(app.user)

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    await expectSignedOutForGood(native, app)
  })

  it('requires a readable item before signing out or changing accounts', async () => {
    const native = await signedIn()
    const saved = native.tokens.item
    native.tokens.item = 'not JSON'
    const app = launch(native)
    const retry = await screen.findByRole('button', { name: 'Retry' })
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(native.tokens.item).toBe('not JSON')
    native.tokens.item = saved
    await app.user.click(retry)
    await signOut(app.user)
    await signIn(app.user)
    await expectSignedIn(app)
    app.unmount()
    await expectSignedIn(launch(native.endApp()))
  })

  it('isn’t undone by a renewal that ends after it', async () => {
    const { native, app } = await running()
    const renewing = cognito.hold('GetTokensFromRefreshToken')
    const renewal = fetchAuthSession({ forceRefresh: true }).catch(() => {})
    await waitFor(() => expect(renewing.waiting()).toBe(1))
    await signOut(app.user)
    await screen.findByLabelText('Password')

    renewing.release()
    await act(() => renewal)
    await settle()

    await expectSignedOutForGood(native, app)
  })

  it('isn’t undone by a renewal that ends as it is being done', async () => {
    const { native, app } = await running()
    const renewing = cognito.hold('GetTokensFromRefreshToken')
    const revoking = cognito.hold('RevokeToken')
    const renewal = fetchAuthSession({ forceRefresh: true }).catch(() => {})
    await waitFor(() => expect(renewing.waiting()).toBe(1))
    await signOut(app.user)
    await waitFor(() => expect(revoking.waiting()).toBe(1))

    renewing.release()
    await act(() => renewal)
    await settle()

    expect(inKeychain(native)).toEqual({})
    await act(async () => revoking.release())
    await screen.findByLabelText('Password')
    await expectSignedOutForGood(native, app)
  })

  it('isn’t undone by a renewal that ends after signing in again', async () => {
    const { native, app } = await running()
    const renewing = cognito.hold('GetTokensFromRefreshToken')
    const renewal = fetchAuthSession({ forceRefresh: true }).catch(() => {})
    await waitFor(() => expect(renewing.waiting()).toBe(1))
    await signOut(app.user)
    await signIn(app.user)
    await expectSignedIn(app)
    const again = inKeychain(native)
    expect(JSON.stringify(again)).toContain('fake-refresh-2')

    renewing.release()
    await act(() => renewal)
    await settle()

    expect(inKeychain(native)).toEqual(again)
  })

  it('stays done after a sign-in that is refused', async () => {
    const { native, app } = await running()
    const renewing = cognito.hold('GetTokensFromRefreshToken')
    const renewal = fetchAuthSession({ forceRefresh: true }).catch(() => {})
    await waitFor(() => expect(renewing.waiting()).toBe(1))
    await signOut(app.user)
    cognito.refuseSignIn = true
    await signIn(app.user)
    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.')

    renewing.release()
    await act(() => renewal)
    await settle()

    await expectSignedOutForGood(native, app)
  })

  it('then allows signing in again, which lasts', async () => {
    const { native, app } = await running()
    await signOut(app.user)

    await signIn(app.user)

    await expectSignedIn(app)
    app.unmount()
    await expectSignedIn(launch(native.endApp()))
  })
})

// An invited listener chooses a permanent password without creating a public sign-up route.
it('keeps invitations private and retries a rejected or expired new-password challenge', async () => {
  const native = new FakeNativeBridge()
  const app = launch(native)
  cognito.invitation = 'expired'
  await signIn(app.user)
  const choose = async (value: string) => {
    await app.user.type(await screen.findByLabelText('New password'), value)
    await app.user.click(screen.getByRole('button', { name: 'Set password and sign in' }))
  }
  await choose('temporary')
  expect(await screen.findByRole('alert')).toHaveTextContent('Start again')
  expect(screen.getByLabelText('Password')).toHaveValue('')
  cognito.invitation = 'new'
  await app.user.clear(screen.getByLabelText('Email'))
  await signIn(app.user)
  expect(await screen.findByLabelText('New password')).toHaveValue('')
  await choose('short')
  expect(await screen.findByRole('alert')).toHaveTextContent('stronger')
  expect(screen.queryByRole('navigation')).toBeNull()
  await choose('Orchard-Phase7')
  await expectSignedIn(app)
  expect(app.services.device.playbackLog.lines().join()).not.toMatch(/Orchard|temporary|horse battery/)
  app.unmount()
  await expectSignedIn(launch(native.endApp()))
})


it('refuses a mismatched offline subject even when the saved library is marked as the original', async () => {
  const native = await signedIn()
  const item = JSON.parse(native.tokens.item!)
  const key = Object.keys(item.tokens).find(name => name.endsWith('.accessToken'))!
  const parts = item.tokens[key].split('.')
  parts[1] = btoa(JSON.stringify({ ...JSON.parse(atob(parts[1])), sub: 'other-user' }))
  item.tokens[key] = parts.join('.')
  native.tokens.item = JSON.stringify(item)
  const writes = native.tokens.writes
  goOffline()
  launch(native)
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t verify')
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(native.tokens.writes).toBe(writes)
})
