import { Amplify } from 'aws-amplify'
import { fetchAuthSession, getCurrentUser } from 'aws-amplify/auth'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { iphoneServices } from './iphoneServices'
import { FakeCognito, fakeOutputs } from './test/fakeCognito'
import { type FakeDataApi, fakeDataApi, FakeNativeBridge } from './test/fakes'
import { download, playback, playTo } from './test/nativePlayback'
import { first, second } from './test/shows'
import { chooseAction, episodeRow, openExampleShow, openLibrary, plays, setIphoneVisibility, signOutFromSettings } from './test/ui'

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
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

function expectSecretsAbsent(...secrets: string[]) {
  const saved = JSON.stringify([localStorage, sessionStorage, logs.flatMap((lines) => lines())])
  for (const secret of secrets) expect(saved).not.toContain(secret)
}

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

/** Launches the app as `main.tsx` does, or loads its page again. */
function launch(native: FakeNativeBridge) {
  const bridge = native.openPage()
  Amplify.configure(fakeOutputs)
  const services = { ...iphoneServices(bridge), data: needingTokens(data) }
  logs.push(() => services.device.playbackLog.lines())
  const { unmount } = render(<App services={services} />)
  return { services, unmount, user: userEvent.setup() }
}

async function signIn(user: User, email = owner.email) {
  await user.type(await screen.findByLabelText('Email'), email)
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
  await signOutFromSettings(user)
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
    it(`opens the app and changes nothing, ${online ? 'online' : 'offline'}`, async () => {
      const native = await signedIn()
      const { item, writes } = native.tokens
      native.tokens.unreadable = true
      if (!online) goOffline()

      const app = launch(native)
      await appOpen()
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
      await appOpen()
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

  it('opens the app even if there is never an answer', async () => {
    const native = await signedIn()
    native.tokens.insteadOfRead = () => new Promise(() => {})

    launch(native)

    await screen.findByRole('navigation', { name: 'Sections' }, { timeout: 10_000 })
    expect(signInScreen()).not.toBeInTheDocument()
  }, 15_000)

  it('is signed in, and loads the library, as soon as it can be read, with nothing else having happened', async () => {
    const native = await signedIn()
    localStorage.clear()
    native.tokens.unreadable = true
    const app = launch(native)
    await appOpen()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Library' }))
    expect(await screen.findByText('Couldn’t load your library.')).toBeInTheDocument()

    native.tokens.unreadable = false

    expect(await screen.findByRole('button', { name: /The Example Show/ }, { timeout: 10_000 })).toBeInTheDocument()
    expect(signInScreen()).not.toBeInTheDocument()
    await waitFor(async () => expect((await app.services.auth.storedSession()).status).toBe('signedIn'))
  }, 20_000)
})

describe('renewing the session', () => {
  /** Signed in, with tokens that have since expired. */
  async function expired() {
    // Already-expired tokens trigger renewals during sign-in. A queued save
    // can then time out on the closed page and warn in the shared playback log.
    const native = await signedIn()
    // Freeze Date after expiry, leaving timers real until afterEach restores the clock.
    vi.setSystemTime(Date.now() + (cognito.tokenSeconds + 1) * 1000)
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
    expect(cognito.renewals).toBe(0)
    const { item, writes } = native.tokens
    native.tokens.unwritable = true
    const app = launch(native)
    await expectSignedIn(app)
    await waitFor(() => expect(logged(app, 'sign-in not saved')).toBe(1))
    expect(native.tokens.writes).toBe(writes + 1)
    expect(native.tokens.item).toBe(item)

    // Returning while the keychain is still unavailable retries the save without another warning.
    await setIphoneVisibility({ native }, 'hidden')
    await setIphoneVisibility({ native }, 'visible')
    expect(native.tokens.writes).toBe(writes + 2)
    expect(native.tokens.item).toBe(item)
    expect(logged(app, 'sign-in not saved')).toBe(1)
    await expectSignedIn(app)

    native.tokens.unwritable = false
    await setIphoneVisibility({ native }, 'hidden')
    await setIphoneVisibility({ native }, 'visible')

    expect(native.tokens.writes).toBe(writes + 3)
    expect(native.tokens.item).not.toBe(item)
    expect(logged(app, 'sign-in not saved')).toBe(1)
    app.unmount()
    goOffline()
    await expectSignedIn(launch(native.endApp()))
    expect(cognito.renewals).toBe(1)
  })

  it('removes the tokens, and asks to sign in, only once Cognito says that the session is over', async () => {
    const native = await expired()
    cognito.sessionOver = true

    const { user } = launch(native)
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    await signIn(user)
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
    expect(screen.queryByRole('navigation')).toBeNull()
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
      await signOutFromSettings(app.user)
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

  it('isn’t undone by reading the keychain having been slow', async () => {
    const native = await signedIn()
    const item = native.tokens.item!
    native.tokens.unreadable = true
    const app = launch(native)
    await app.user.click(await screen.findByRole('button', { name: 'Settings' }))
    native.tokens.unreadable = false
    let answer!: () => void
    // Signing out reads it first, and can't. Coming back meanwhile reads it again, and the answer is slow.
    native.tokens.insteadOfRead = async () => {
      native.tokens.insteadOfRead = async () => {
        await new Promise<void>((resolve) => (answer = resolve))
        return { found: true, item }
      }
      throw new Error('Not read')
    }
    native.tokens.beforeWrite = () => void getCurrentUser().catch(() => {})

    await app.user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    answer()
    await settle()

    expect(await app.services.auth.storedSession()).toEqual({ status: 'signedOut' })
    await expectSignedOutForGood(native, app)
  })

  it('works if the keychain can’t be written to, when it has nothing', async () => {
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    const app = launch(native)
    await signIn(app.user)
    await expectSignedIn(app)

    await signOut(app.user)

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    await expectSignedOutForGood(native, app)
  })

  it('works when the keychain holds something that can’t be understood, and signing in then works', async () => {
    const native = await signedIn()
    native.tokens.item = 'not JSON'
    const app = launch(native)
    await appOpen()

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

describe('first sign-in', () => {
  const temporary = 'Temp!Access1'
  const replacement = 'New!Personal2'
  const email = 'invited@example.com'
  const otherPassword = 'Different@Pass3'

  afterEach(() => expectSecretsAbsent(temporary, replacement, otherPassword, 'fake-setup', 'fake-mfa'))

  async function start(user: User, login = email) {
    cognito.temporary = cognito.subject
    await user.type(await screen.findByLabelText('Email'), login)
    await user.type(screen.getByLabelText('Password'), temporary)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await screen.findByLabelText('New password')
  }

  async function fill(user: User, confirmation = replacement) {
    for (const [label, value] of [['New password', replacement], ['Confirm new password', confirmation]]) {
      await user.click(screen.getByLabelText(label))
      await user.paste(value)
    }
  }

  const save = () => screen.getByRole('button', { name: 'Set password' })

  it('opens the invited listener’s empty library only after setup and keeps that session on relaunch', async () => {
    data = fakeDataApi()
    const native = new FakeNativeBridge()
    const { user, unmount } = launch(native)
    await start(user)
    expect(screen.queryByDisplayValue(temporary)).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(inKeychain(native) ?? {}).toEqual({})
    expect(screen.getByDisplayValue(email)).toHaveAttribute('autocomplete', 'username')
    expect(screen.getByText(/8 characters.*uppercase.*lowercase.*number.*symbol/i)).toBeVisible()
    await fill(user)
    await user.click(save())
    await appOpen()
    await openLibrary(user)
    expect(await screen.findByText('No podcasts yet.')).toBeVisible()
    expect(cognito.setups).toEqual([replacement])
    for (const secret of [temporary, replacement]) expect(native.tokens.written.join('')).not.toContain(secret)
    unmount()
    localStorage.clear()
    sessionStorage.clear()
    const next = launch(native.endApp())
    await appOpen()
    expect(await next.services.auth.storedSession()).toEqual({ status: 'signedIn', user: { id: 'example-user', email } })
  })

  it.each(['ordinary', 'first'])('keeps the account handover intact on %s sign-in with blocked session storage', async (kind) => {
    const native = await signedIn()
    vi.setSystemTime(Date.now() + 3_601_000)
    cognito.sessionOver = true
    const { user, unmount } = launch(native)
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    cognito.sessionOver = false
    cognito.subject = 'invited-user'
    native.downloads.refuseClear = true
    sessionStorage.setItem('unrelated', 'keep')
    const blocked = () => { throw new DOMException('Blocked', 'SecurityError') }
    // Amplify has its own storage reference. The page may no longer be
    // allowed to enumerate or remove the mirrored challenge.
    const storage = sessionStorage
    vi.stubGlobal('sessionStorage', new Proxy(storage, kind === 'ordinary'
      ? { ownKeys: blocked }
      : { get: (target, key) => key === 'removeItem' ? blocked : Reflect.get(target, key) }))
    try {
      if (kind === 'first') {
        await start(user)
        await fill(user)
        await user.click(save())
      } else await signIn(user, email)
      expect(await screen.findByRole('alert')).toHaveTextContent(/prepare this device/i)
      expect(screen.queryByRole('navigation')).toBeNull()
      expect(JSON.parse(native.tokens.item!)).toMatchObject({ owner: 'invited-user', clearing: 'example-user' })
    } finally {
      vi.stubGlobal('sessionStorage', storage)
    }
    expect(sessionStorage.getItem('unrelated')).toBe('keep')
    sessionStorage.removeItem('unrelated')
    unmount()
    native.downloads.refuseClear = false
    const next = launch(native.endApp())
    await appOpen()
    expect(await next.services.auth.storedSession()).toMatchObject({ user: { id: 'invited-user', email } })
  })

  it('checks confirmation, allows correction after rejection and submits only once while waiting', async () => {
    const { user } = launch(new FakeNativeBridge())
    await start(user)
    await fill(user, 'mismatch')
    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent(/don’t match/)
    expect(cognito.setups).toEqual([])
    await user.clear(screen.getByLabelText('Confirm new password'))
    await user.type(screen.getByLabelText('Confirm new password'), replacement)
    cognito.setupError = 'InvalidPasswordException'
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(/different password/)
    expect(screen.queryByRole('navigation')).toBeNull()
    cognito.setupError = undefined
    for (const label of ['New password', 'Confirm new password']) await user.type(screen.getByLabelText(label), 'Fixed')
    const pending = cognito.hold('RespondToAuthChallenge')
    await user.dblClick(save())
    expect(screen.getByRole('status')).toHaveTextContent(/Setting password/)
    expect(save()).toBeDisabled()
    expect(pending.waiting()).toBe(1)
    pending.release()
    await appOpen()
  })

  it.each(['success', 'NotAuthorizedException'])('drops a cancelled invitation on late %s and lets a different listener sign in', async (outcome) => {
    const native = new FakeNativeBridge()
    const { user, unmount } = launch(native)
    await start(user)
    await fill(user)
    const pending = cognito.hold('RespondToAuthChallenge')
    await user.click(save())
    await waitFor(() => expect(pending.waiting()).toBe(1))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.queryByDisplayValue(replacement)).toBeNull()
    expect(JSON.stringify(sessionStorage)).not.toContain('fake-setup')
    await user.clear(screen.getByLabelText('Email'))
    cognito.subject = 'other-user'
    await signIn(user)
    expect(await screen.findByRole('alert')).toHaveTextContent(/wait.*try again/i)
    expect(screen.getByLabelText('Password')).toHaveValue('')
    if (outcome !== 'success') cognito.setupError = outcome
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await act(async () => pending.release())
    await settle()
    online.mockReturnValue(true)
    await comeBack()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(inKeychain(native) ?? {}).toEqual({})
    expect(inWebStorage()).toEqual({})
    expect(screen.getByRole('alert')).toHaveTextContent(/wait.*try again/i)
    await user.type(screen.getByLabelText('Password'), owner.password)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await appOpen()
    expect((await getCurrentUser()).userId).toBe('other-user')
    unmount()
    const relaunched = launch(native.endApp())
    await appOpen()
    expect(await relaunched.services.auth.storedSession()).toMatchObject({ user: { id: 'other-user', email: owner.email } })
  })

  it('restarts expired setup without the passwords and explains expired temporary access', async () => {
    const native = new FakeNativeBridge()
    const { user } = launch(native)
    await start(user)
    await fill(user)
    cognito.setupError = 'NotAuthorizedException'
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(/sign in again/i)
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.queryByLabelText('New password')).toBeNull()
    cognito.temporaryExpired = true
    await user.type(screen.getByLabelText('Password'), temporary)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/administrator.*new temporary password/i)
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(inKeychain(native) ?? {}).toEqual({})
  })

  it('never queues offline setup and explains how to check a lost reply', async () => {
    const native = new FakeNativeBridge()
    const { user } = launch(native)
    await start(user)
    await fill(user)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(/internet/i)
    online.mockReturnValue(true)
    await comeBack()
    expect(cognito.setups).toEqual([])
    cognito.loseSetupResponse = true
    await user.click(save())
    expect(await screen.findByRole('alert', {}, { timeout: 6000 })).toHaveTextContent(/sign in with.*new password/i)
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(cognito.setups.length).toBeGreaterThan(0)
    expect(inKeychain(native) ?? {}).toEqual({})
  }, 10000)

  it('keeps a second password out of an abandoned challenge even while its unexpected setup step is pending', async () => {
    const native = new FakeNativeBridge()
    const { user } = launch(native)
    await start(user)
    await fill(user)
    cognito.extraStep = 'MFA_SETUP'
    const pending = cognito.hold('RespondToAuthChallenge')
    const association = cognito.hold('AssociateSoftwareToken')
    await user.click(save())
    await waitFor(() => expect(pending.waiting()).toBe(1))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.clear(screen.getByLabelText('Email'))
    cognito.subject = 'other-user'
    cognito.temporary = cognito.subject
    cognito.extraStep = undefined
    await signIn(user)
    pending.release()
    await waitFor(() => expect(association.waiting()).toBe(1))
    try {
      expect(await screen.findByRole('alert')).toHaveTextContent(/wait.*try again/i)
      await user.type(screen.getByLabelText('Password'), temporary)
      await user.click(screen.getByRole('button', { name: 'Sign in' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(/wait.*try again/i)
      expect(screen.getByLabelText('Password')).toHaveValue('')
      expect(screen.queryByLabelText('New password')).toBeNull()
      expect(inKeychain(native) ?? {}).toEqual({})
    } finally {
      association.release()
      await settle()
    }
    expect(screen.getByLabelText('Email')).toHaveValue(owner.email)
    await user.type(screen.getByLabelText('Password'), temporary)
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    for (const label of ['New password', 'Confirm new password']) await user.type(await screen.findByLabelText(label), otherPassword)
    await user.click(save())
    await appOpen()
    expect(cognito.mfaResponses).toEqual([])
    expect(cognito.setups).toEqual([replacement, otherPassword])
    expect((await getCurrentUser()).userId).toBe('other-user')
    expect(native.tokens.written.join('')).not.toContain(otherPassword)
  })

  it('retains the outgoing listener’s data until setup succeeds and waits for cleanup before opening the new library', async () => {
    const id = data.podcastIdFor('https://feeds.example.com/show.xml')!
    data.ingest(id, [first])
    const native = await signedIn()
    const original = launch(native)
    await original.user.click(await screen.findByRole('button', { name: 'Settings' }))
    await original.user.click(await screen.findByRole('button', { name: 'Connect Audiobookshelf' }))
    await screen.findByText('Fiction')
    await openExampleShow(original.user)
    await download({ user: original.user, native }, first.title, episodeRow(first.title))
    await within(episodeRow(first.title)).findByText('Downloaded')
    await original.user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
    data.holdSaves()
    await playTo(native, 137, first.durationSeconds)
    expect(native.changes.stored.length).toBeGreaterThan(0)
    original.unmount()

    vi.setSystemTime(Date.now() + 3_601_000)
    cognito.sessionOver = true
    data = fakeDataApi()
    const next = native.endApp()
    const { user } = launch(next)
    await user.click(await screen.findByRole('button', { name: 'Sign in' }))
    cognito.subject = 'invited-user'
    cognito.sessionOver = false
    await start(user)
    expect(next.downloads.of(first.title)).toBeDefined()
    expect(next.changes.stored.length).toBeGreaterThan(0)
    expect(screen.queryByRole('navigation')).toBeNull()
    next.downloads.refuseClear = true
    await fill(user)
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(/prepare this device/i)
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(JSON.parse(next.tokens.item!)).toMatchObject({ owner: 'invited-user', clearing: 'example-user' })
    next.downloads.refuseClear = false
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await appOpen()
    await openLibrary(user)
    expect(await screen.findByText('No podcasts yet.')).toBeVisible()
    expect(next.downloads.of(first.title)).toBeUndefined()
    expect(next.changes.stored).toEqual([])
    expect(data.stateWrites()).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('button', { name: 'Connect Audiobookshelf' })).toBeVisible()
    expect(screen.queryByText('Fiction')).toBeNull()
  }, 15000)

  it('restarts an interrupted form at sign-in and leaves no reusable challenge or secrets after cancellation', async () => {
    const native = new FakeNativeBridge()
    const app = launch(native)
    await start(app.user)
    await fill(app.user)
    expect(JSON.stringify([localStorage, sessionStorage, native.tokens.written])).not.toMatch(/Temp!Access1|New!Personal2|fake-setup/)
    app.unmount()
    const { user } = launch(native.endApp())
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(screen.queryByLabelText('New password')).toBeNull()
    await start(user)
    for (const label of ['New password', 'Confirm new password']) {
      expect(screen.getByLabelText(label)).toHaveValue('')
      expect(screen.getByLabelText(label)).toHaveAttribute('autocomplete', 'new-password')
      expect(screen.getByLabelText(label)).toHaveAttribute('type', 'password')
    }
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.queryByDisplayValue(replacement)).toBeNull()
    expect(cognito.setups).toEqual([])
    expect(inKeychain(native) ?? {}).toEqual({})
  })

  it('announces confirmed setup and closes cancellation while the keychain write finishes', async () => {
    const native = new FakeNativeBridge()
    const { user } = launch(native)
    await start(user)
    await fill(user)
    let release!: () => void
    native.tokens.beforeWrite = () => new Promise<void>((resolve) => { release = resolve })
    await user.click(save())
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/password set/i))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.queryByDisplayValue(replacement)).toBeNull()
    expect(screen.queryByRole('navigation')).toBeNull()
    release()
    await appOpen()
  })

  it('exits an unsupported next step without saving credentials or exposing the provider response', async () => {
    const native = new FakeNativeBridge()
    const { user } = launch(native)
    await start(user)
    await fill(user)
    cognito.extraStep = 'SOFTWARE_TOKEN_MFA'
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(/contact your administrator/i)
    expect(screen.getByLabelText('Password')).toHaveValue('')
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(inKeychain(native) ?? {}).toEqual({})
  })
})

describe('recovering a password', () => {
  const button = (name: string) => screen.getByRole('button', { name })
  const other = 'second@example.com'

  const code = '001794'
  const replacement = 'A!newPassword3'

  afterEach(() => expectSecretsAbsent(owner.password, replacement, code, '000821', '098765'))

  async function forgot(user: User, email = owner.email) {
    await user.type(await screen.findByLabelText('Email'), email)
    await user.type(screen.getByLabelText('Password'), owner.password)
    await user.click(button('Forgot password?'))
  }

  it('reuses the email, allows correction and gives unknown and eligible addresses the same prompt', async () => {
    const native = new FakeNativeBridge()
    const { user } = launch(native)
    await forgot(user, other)
    const email = screen.getByLabelText('Email')
    expect(email).toHaveValue(other)
    await user.clear(email)
    await user.type(email, owner.email)
    await user.click(button('Send code'))
    await screen.findByLabelText('Email code')
    const prompt = screen.getByRole('main').textContent
    expect(prompt).toMatch(/if this email can receive a code, check your inbox/i)
    expect(prompt).not.toContain('o***')
    expect(prompt).toMatch(/inbox.*invitation.*administrator/i)
    await user.click(button('Cancel'))
    expect(signInScreen()).toHaveValue('')

    cognito.requestError = 'UserNotFoundException'
    await user.clear(screen.getByLabelText('Email'))
    await forgot(user, other)
    await user.click(button('Send code'))
    await screen.findByLabelText('Email code')
    expect(screen.getByRole('main').textContent).toBe(prompt)
    expect(cognito.resetRequests).toEqual([owner.email, other])
    expect(inKeychain(native) ?? {}).toEqual({})
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
  })

  async function fillReset(user: User, confirmation = replacement) {
    for (const [label, value] of [
      ['Email code', code],
      ['New password', replacement],
      ['Confirm new password', confirmation],
    ]) {
      await user.click(screen.getByLabelText(label))
      await user.paste(value)
    }
  }

  it('handles required recovery across a trip to Mail and returns to sign-in without opening the library', async () => {
    const native = new FakeNativeBridge()
    const app = launch(native)
    const { user } = app
    cognito.resetRequired = true
    await signIn(user)
    expect(await screen.findByRole('status')).toHaveTextContent(/reset.*before signing in/i)
    expect(screen.getByLabelText('Email')).toHaveValue(owner.email)
    await user.click(button('Send code'))
    expect(await screen.findByLabelText('Email code')).toHaveAttribute('autocomplete', 'one-time-code')
    expect(screen.getByText(/8 characters.*uppercase.*lowercase.*number.*symbol/i)).toBeVisible()
    await comeBack()
    await fillReset(user)
    await comeBack()
    await user.click(button('Reset password'))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(screen.getByLabelText('Email')).toHaveValue(owner.email)
    expect(screen.getByRole('status')).toHaveTextContent(/password reset.*sign in/i)
    expect(cognito.resets).toEqual([{ Username: owner.email, ConfirmationCode: code, Password: replacement }])
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    await expectSignedOutForGood(native, app)
  })

  async function requestCode(user: User) {
    await forgot(user)
    await user.click(button('Send code'))
    await screen.findByLabelText('Email code')
  }

  it('lets the listener fix mismatched or rejected passwords and correct a mistyped code', async () => {
    const { user } = launch(new FakeNativeBridge())
    await requestCode(user)
    await fillReset(user, replacement + ' ')
    await user.click(button('Reset password'))
    expect(screen.getByRole('alert')).toHaveTextContent(/passwords don’t match/i)
    expect(cognito.resets).toEqual([])
    await user.type(screen.getByLabelText('New password'), ' ')
    cognito.resetError = 'InvalidPasswordException'
    await user.click(button('Reset password'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/different new password/i)
    expect(cognito.resets[0].Password).toBe(replacement + ' ')
    for (const field of ['New password', 'Confirm new password']) {
      await user.type(screen.getByLabelText(field), '{Backspace}')
    }
    cognito.resetError = 'CodeMismatchException'
    await user.click(button('Reset password'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/check.*code/i)
    expect(screen.getByRole('main')).not.toHaveTextContent(replacement)
    cognito.resetError = undefined
    await user.clear(screen.getByLabelText('Email code'))
    await user.type(screen.getByLabelText('Email code'), '098765')
    await user.click(button('Reset password'))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(cognito.resets.at(-1)).toMatchObject({ Username: owner.email, ConfirmationCode: '098765', Password: replacement })
  })

  it('clears an expired code on resend and explains when to wait before retrying', async () => {
    const { user } = launch(new FakeNativeBridge())
    await requestCode(user)
    await fillReset(user)
    cognito.resetError = 'ExpiredCodeException'
    await user.click(button('Reset password'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/expired.*new code/i)
    cognito.requestError = 'LimitExceededException'
    await user.click(button('Resend code'))
    expect(screen.getByLabelText('Email code')).toHaveValue('')
    expect(await screen.findByRole('alert', {}, { timeout: 6000 })).toHaveTextContent(/wait/i)
    cognito.requestError = undefined
    await user.click(button('Resend code'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/if this email can receive a code/i)
    // Amplify can retry a throttled network request.
    expect(cognito.resetRequests.length).toBeGreaterThanOrEqual(3)
    expect(new Set(cognito.resetRequests)).toEqual(new Set([owner.email]))
    await user.type(screen.getByLabelText('Email code'), '000821')
    cognito.resetError = 'TooManyRequestsException'
    await user.click(button('Reset password'))
    expect(await screen.findByRole('alert', {}, { timeout: 6000 })).toHaveTextContent(/wait/i)
    cognito.resetError = undefined
    await user.click(button('Reset password'))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(cognito.resets.at(-1)?.ConfirmationCode).toBe('000821')
  }, 15_000)

  it.each([
    ['ExpiredCodeException', /expired.*new code/i],
    ['CodeMismatchException', /check the code/i],
  ] as const)('explains how to check a reset when the first reply is lost and the retry returns %s', async (reason, correction) => {
    const { user } = launch(new FakeNativeBridge())
    await requestCode(user)
    await fillReset(user)
    cognito.dropNextReply = 'ConfirmForgotPassword'
    cognito.resetError = reason
    await user.click(button('Reset password'))
    const alert = await screen.findByRole('alert', {}, { timeout: 6000 })
    expect(cognito.resets).toHaveLength(2)
    expect(alert).toHaveTextContent(correction)
    expect(alert).toHaveTextContent(/sign.*in with.*new password/i)
    expect(screen.getByRole('status')).not.toHaveTextContent(/password reset/i)
    expect(screen.queryByRole('navigation')).toBeNull()
  }, 10_000)

  it('never queues a request or confirmation offline and explains a lost confirmation', async () => {
    const { user } = launch(new FakeNativeBridge())
    await forgot(user)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await user.click(button('Send code'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/connect to the internet/i)
    online.mockReturnValue(true)
    await comeBack()
    expect(cognito.resetRequests).toEqual([])
    await user.click(button('Send code'))
    await screen.findByLabelText('Email code')
    await fillReset(user)
    online.mockReturnValue(false)
    await user.click(button('Reset password'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/connect to the internet/i)
    online.mockReturnValue(true)
    await comeBack()
    expect(cognito.resets).toEqual([])
    cognito.loseResetResponse = true
    await user.click(button('Reset password'))
    const alert = await screen.findByRole('alert', {}, { timeout: 6000 })
    expect(alert).toHaveTextContent(/couldn’t confirm.*signing in with your new password/i)
    expect(cognito.resets.length).toBeGreaterThan(0)
    expect(signInScreen()).not.toBeInTheDocument()
  }, 10_000)

  it('announces progress and blocks duplicate requests and confirmations', async () => {
    const { user } = launch(new FakeNativeBridge())
    await forgot(user)
    const request = cognito.hold('ForgotPassword')
    await user.dblClick(button('Send code'))
    expect(screen.getByRole('status')).toHaveTextContent(/requesting/i)
    expect(screen.getByLabelText('Email')).toBeDisabled()
    expect(request.waiting()).toBe(1)
    await act(async () => request.release())
    await screen.findByLabelText('Email code')
    await fillReset(user)
    const confirmation = cognito.hold('ConfirmForgotPassword')
    await user.dblClick(button('Reset password'))
    expect(screen.getByRole('status')).toHaveTextContent(/resetting/i)
    expect(button('Resend code')).toBeDisabled()
    expect(screen.getByLabelText('New password')).toBeDisabled()
    expect(confirmation.waiting()).toBe(1)
    await act(async () => confirmation.release())
    expect(await screen.findByLabelText('Password')).toHaveValue('')
  })

  it('discards the old code, passwords and delayed confirmation when changing email', async () => {
    const { user } = launch(new FakeNativeBridge())
    await requestCode(user)
    await fillReset(user)
    const reply = cognito.hold('ConfirmForgotPassword')
    await user.click(button('Reset password'))
    await waitFor(() => expect(reply.waiting()).toBe(1))
    await user.click(button('Change email'))
    await user.clear(screen.getByLabelText('Email'))
    await user.type(screen.getByLabelText('Email'), other)
    await user.click(button('Send code'))
    for (const field of ['Email code', 'New password', 'Confirm new password']) {
      expect(screen.getByLabelText(field)).toHaveValue('')
    }
    await fillReset(user)
    await act(async () => reply.release())
    await settle()
    expect(screen.getByLabelText('Email code')).toHaveValue(code)
    await user.click(button('Reset password'))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(screen.getByLabelText('Email')).toHaveValue(other)
    expect(cognito.resetRequests).toEqual([owner.email, other])
    expect(cognito.resets.map((reset) => reset.Username)).toEqual([owner.email, other])
  })

  it('ignores a resend that finishes after the listener starts another attempt', async () => {
    const { user } = launch(new FakeNativeBridge())
    await requestCode(user)
    const reply = cognito.hold('ForgotPassword')
    await user.click(button('Resend code'))
    await waitFor(() => expect(reply.waiting()).toBe(1))
    await user.click(button('Change email'))
    await user.clear(screen.getByLabelText('Email'))
    await user.type(screen.getByLabelText('Email'), other)
    await act(async () => reply.release())
    await settle()
    expect(screen.getByLabelText('Email')).toHaveValue(other)
    expect(screen.queryByLabelText('Email code')).not.toBeInTheDocument()
  })

  it.each(['InvalidParameterException', 'NotAuthorizedException', 'CodeDeliveryFailureException'])(
    'keeps delivery and invitation problems private on %s',
    async (reason) => {
      const { user } = launch(new FakeNativeBridge())
      cognito.requestError = reason
      await requestCode(user)
      expect(screen.getByRole('status')).toHaveTextContent(/if this email can receive a code/i)
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.getByRole('main')).not.toHaveTextContent('Private delivery details')
    },
  )

  async function afterExpiry() {
    const podcast = data.podcastIdFor('https://feeds.example.com/show.xml')!
    const [, queued] = data.ingest(podcast, [first, second])
    const native = await signedIn()
    const { user, unmount } = launch(native)
    await openExampleShow(user)
    await download({ user, native }, first.title, episodeRow(first.title))
    await within(episodeRow(first.title)).findByText('Downloaded')
    await user.click(button('Settings'))
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    await user.click(await screen.findByRole('button', { name: 'Connect Audiobookshelf' }))
    await screen.findByText('Fiction')
    await openExampleShow(user)
    vi.setSystemTime(Date.now() + 3_601_000)
    cognito.sessionOver = true
    await comeBack()
    const notice = await screen.findByRole('status', { name: 'Session expired' })
    await chooseAction(user, episodeRow(second.title), 'Add to queue')
    expect(within(episodeRow(second.title)).getByText('Queued')).toBeVisible()
    await user.click(within(notice).getByRole('button', { name: 'Sign in' }))
    cognito.sessionOver = false
    await requestCode(user)
    await fillReset(user)
    return { user, native, unmount, queued }
  }

  it('keeps downloads and edits through recovery and resumes sync only after the listener signs back in', async () => {
    const { user, native, unmount, queued } = await afterExpiry()
    await user.click(button('Reset password'))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    expect(cognito.ended).toEqual([])
    expect(data.savedState(queued)).toBeUndefined()
    await user.type(screen.getByLabelText('Password'), replacement)
    await user.click(button('Sign in'))
    await appOpen()
    await waitFor(() => expect(data.savedState(queued)?.queueOrder).toEqual(expect.any(Number)))
    unmount()
    const next = launch(native.endApp())
    await appOpen()
    await openExampleShow(next.user)
    expect(await within(episodeRow(first.title)).findByText('Downloaded')).toBeVisible()
    expect(await within(episodeRow(second.title)).findByText('Queued')).toBeVisible()
    await next.user.click(button('Settings'))
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
  }, 15_000)

  it('ignores cancelled recovery after another listener signs in and keeps the first listener’s data private', async () => {
    const { user, native, unmount } = await afterExpiry()
    const reply = cognito.hold('ConfirmForgotPassword')
    await user.click(button('Reset password'))
    await waitFor(() => expect(reply.waiting()).toBe(1))
    await user.click(button('Cancel'))
    expect(signInScreen()).toHaveValue('')
    await user.click(button('Forgot password?'))
    await user.click(button('Send code'))
    for (const field of ['Email code', 'New password', 'Confirm new password']) {
      expect(screen.getByLabelText(field)).toHaveValue('')
    }
    await user.click(button('Cancel'))
    cognito.subject = 'other-listener'
    await user.clear(screen.getByLabelText('Email'))
    await signIn(user, other)
    await appOpen()
    await act(async () => reply.release())
    await settle()
    await openExampleShow(user)
    expect(screen.queryByText('Downloaded')).not.toBeInTheDocument()
    expect(screen.queryByText('Queued')).not.toBeInTheDocument()
    expect(data.stateWrites()).toEqual([])
    await user.click(button('Settings'))
    expect(screen.getByRole('radio', { name: 'Dark' })).not.toBeChecked()
    expect(await screen.findByRole('button', { name: 'Connect Audiobookshelf' })).toBeVisible()
    expect(screen.queryByText(/password reset/i)).not.toBeInTheDocument()
    unmount()
    launch(native.endApp())
    await appOpen()
    expect(JSON.parse(native.tokens.item!)).toMatchObject({ owner: 'other-listener' })
    const stored = JSON.stringify([native.tokens.written, native.changes.stored, native.log.kept])
    for (const secret of [owner.password, code, replacement]) expect(stored).not.toContain(secret)
  }, 15_000)

  it('can use an emailed code even when the request reply is lost', async () => {
    const { user } = launch(new FakeNativeBridge())
    await forgot(user)
    cognito.offline = true
    await user.click(button('Send code'))
    expect(await screen.findByRole('alert', {}, { timeout: 6000 })).toHaveTextContent(/couldn’t confirm.*inbox/i)
    cognito.offline = false
    await fillReset(user)
    await user.click(button('Reset password'))
    expect(await screen.findByLabelText('Password')).toHaveValue('')
  }, 10_000)
})

describe('changing a password', () => {
  const current = 'Old!Password1'
  const replacement = 'New!Password2'

  afterEach(() => expectSecretsAbsent(current, replacement))

  async function openChange(user: User) {
    await user.click(await screen.findByRole('button', { name: 'Settings' }))
    const account = screen.getByRole('region', { name: 'TinCan account' })
    await user.click(within(account).getByRole('button', { name: 'Change password' }))
    return within(account)
  }

  async function fill(user: User, confirmation = replacement) {
    for (const [name, value] of [
      ['Current password', current],
      ['New password', replacement],
      ['Confirm new password', confirmation],
    ]) {
      await user.click(screen.getByLabelText(name))
      await user.paste(value)
    }
  }

  it('shows masked AutoFill fields and the rules up front, then forgets cancelled entries', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    expect(account.getByDisplayValue(owner.email)).toHaveAttribute('autocomplete', 'username')
    expect(account.getByText(/8 characters.*uppercase.*lowercase.*number.*symbol/i)).toBeVisible()
    await fill(user)
    for (const field of account.getAllByLabelText(/password/i)) {
      expect(field).toHaveAttribute('type', 'password')
      const isCurrent = field === account.getByLabelText('Current password')
      expect(field).toHaveAttribute('autocomplete', isCurrent ? 'current-password' : 'new-password')
    }

    await user.click(account.getByRole('button', { name: 'Cancel' }))
    expect(cognito.changes).toEqual([])
    await user.click(account.getByRole('button', { name: 'Change password' }))
    for (const field of account.getAllByLabelText(/password/i)) expect(field).toHaveValue('')
  })

  const save = () => screen.getByRole('button', { name: 'Save password' })

  it('requires all three entries and rejects mismatches before sending', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    await user.click(save())
    expect(account.getByLabelText('Current password')).toBeInvalid()
    await fill(user, replacement + ' ')
    await user.click(save())
    expect(account.getByRole('alert')).toHaveTextContent(/passwords don’t match/i)
    expect(cognito.changes).toEqual([])
  })

  it('submits once for this account, confirms only on acceptance and keeps the session without saving secrets', async () => {
    const native = await signedIn()
    const { user, unmount } = launch(native)
    const account = await openChange(user)
    const response = cognito.hold('ChangePassword')
    await fill(user)
    await user.dblClick(save())
    expect(account.getByRole('status')).toHaveTextContent('Changing password')
    expect(save()).toBeDisabled()
    expect(account.getByLabelText('New password')).toBeDisabled()
    await waitFor(() => expect(response.waiting()).toBe(1))
    expect(cognito.changes).toEqual([{
      PreviousPassword: current, ProposedPassword: replacement, AccessToken: expect.stringMatching(/^fake-access\./),
    }])
    await act(async () => response.release())
    await waitFor(() => expect(account.getByRole('status')).toHaveTextContent('Password changed'))
    expect(account.queryByLabelText('Current password')).not.toBeInTheDocument()
    await user.click(account.getByRole('button', { name: 'Change password' }))
    for (const field of account.getAllByLabelText(/password/i)) expect(field).toHaveValue('')
    unmount()
    launch(native.endApp())
    await appOpen()
    for (const secret of [current, replacement]) expect(native.tokens.written.join('')).not.toContain(secret)
  })

  it('lets the listener correct either rejection without exposing provider details or ending the session', async () => {
    const native = await signedIn()
    const { user } = launch(native)
    const account = await openChange(user)
    await fill(user)
    cognito.changeError = 'NotAuthorizedException'
    await user.click(save())
    expect(await account.findByRole('alert')).toHaveTextContent(/current password/i)
    expect(account.getByRole('alert')).not.toHaveTextContent(replacement)
    await user.type(account.getByLabelText('Current password'), 'corrected')

    cognito.changeError = 'InvalidPasswordException'
    await user.click(save())
    expect(await account.findByRole('alert')).toHaveTextContent(/different new password/i)
    expect(account.getByRole('alert')).not.toHaveTextContent(replacement)
    for (const name of ['New password', 'Confirm new password']) await user.type(account.getByLabelText(name), 'changed')

    cognito.changeError = undefined
    await user.click(save())
    expect(await account.findByText(/Password changed/)).toBeVisible()
    expect(cognito.changes.at(-1)).toMatchObject({ PreviousPassword: current + 'corrected', ProposedPassword: replacement + 'changed' })
    expect(cognito.ended).toEqual([])
  })

  it('does not send or queue an offline change, even when connectivity returns', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    await fill(user)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await user.click(save())
    expect(await account.findByRole('alert')).toHaveTextContent(/connect to the internet/i)
    online.mockReturnValue(true)
    await comeBack()
    expect(cognito.changes).toEqual([])
    await user.click(save())
    expect(await account.findByText(/Password changed/)).toBeVisible()
  })

  it('waits for a confirmed listener even if the phone reports being online', async () => {
    const native = await signedIn()
    native.tokens.unreadable = true
    const { user } = launch(native)
    const account = await openChange(user)
    await fill(user)
    await user.click(save())
    expect(await account.findByRole('alert')).toHaveTextContent(/confirm your session/i)
    expect(cognito.changes).toEqual([])
  })

  it('explains how to check a change when the first reply is lost and a retry rejects the old password', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    await fill(user)
    cognito.dropNextReply = 'ChangePassword'
    cognito.changeError = 'NotAuthorizedException'
    cognito.changeMessage = 'Incorrect username or password.'
    await user.click(save())
    const alert = await account.findByRole('alert', {}, { timeout: 6000 })
    expect(cognito.changes).toHaveLength(2)
    expect(alert).toHaveTextContent(/check your current password/i)
    expect(alert).toHaveTextContent(/sign.*in with.*new password.*recovery/i)
    expect(account.getByRole('status')).not.toHaveTextContent('Password changed')
  }, 10_000)

  it('explains how to check a change if the reply never arrives', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    await fill(user)
    cognito.loseChangeResponse = true
    await user.click(save())
    const alert = await account.findByRole('alert', {}, { timeout: 6000 })
    expect(alert).toHaveTextContent(/sign.*in with.*new password/i)
    expect(account.getByRole('status')).not.toHaveTextContent('Password changed')
    expect(cognito.changes.length).toBeGreaterThan(0)
  }, 10_000)

  it('offers sign-in without sign-out cleanup when renewal fails during a change', async () => {
    const native = await signedIn()
    const { user } = launch(native)
    await openChange(user)
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    await fill(user)
    cognito.sessionOver = true
    vi.setSystemTime(Date.now() + 3_601_000)
    await user.click(save())
    const expired = await screen.findByRole('status', { name: 'Session expired' })
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument()
    expect(cognito.changes).toEqual([])
    expect(cognito.ended).toEqual([])
    await user.click(within(expired).getByRole('button', { name: 'Sign in' }))
    cognito.sessionOver = false
    await signIn(user)
    await openChange(user)
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
    expect(screen.getByLabelText('Current password')).toHaveValue('')
  })

  it('distinguishes a connection lost before password submission while renewing the session', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    await fill(user)
    vi.setSystemTime(Date.now() + 3_601_000)
    cognito.offline = true
    await user.click(save())
    expect(await account.findByRole('alert', {}, { timeout: 6000 })).toHaveTextContent(/connect to the internet/i)
    expect(cognito.changes).toEqual([])
  }, 10_000)

  it('discards an attempt if the listener leaves Settings before renewal completes', async () => {
    const { user } = launch(await signedIn())
    await openChange(user)
    await fill(user)
    vi.setSystemTime(Date.now() + 3_601_000)
    const renewal = cognito.hold('GetTokensFromRefreshToken')
    await user.click(save())
    await waitFor(() => expect(renewal.waiting()).toBe(1))
    await openLibrary(user)
    await act(async () => renewal.release())
    await settle()
    await openChange(user)
    expect(screen.getByLabelText('Current password')).toHaveValue('')
    expect(cognito.changes).toEqual([])
  })

  it('ignores a delayed response after sign-out and a switch to another listener', async () => {
    const native = await signedIn()
    const { user, unmount } = launch(native)
    const reply = cognito.hold('ChangePassword')
    await openChange(user)
    await fill(user)
    await user.click(save())
    await waitFor(() => expect(reply.waiting()).toBe(1))
    await signOut(user)
    cognito.subject = 'other-user'
    await signIn(user, 'second@example.com')
    const account = await openChange(user)
    await user.type(account.getByLabelText('Current password'), 'Still editing')
    await act(async () => reply.release())
    await settle()
    expect(account.getByLabelText('Current password')).toHaveValue('Still editing')
    expect(account.getByRole('status')).toBeEmptyDOMElement()
    expect(account.queryByRole('alert')).not.toBeInTheDocument()
    unmount()
    const next = native.endApp()
    launch(next)
    await appOpen()
    expect(JSON.parse(next.tokens.item!)).toMatchObject({ owner: 'other-user' })
  })

  it('keeps playback uninterrupted and retains the download, queue, preference and pending changes across relaunch', async () => {
    const podcast = data.podcastIdFor('https://feeds.example.com/show.xml')!
    const [, queued] = data.ingest(podcast, [first, second])
    const native = await signedIn()
    const { user, unmount } = launch(native)
    await openExampleShow(user)
    await download({ user, native }, first.title, episodeRow(first.title))
    await within(episodeRow(first.title)).findByText('Downloaded')
    await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
    await playTo(native, 137, first.durationSeconds)
    data.holdSaves()
    await chooseAction(user, episodeRow(second.title), 'Add to queue')
    const playing = playback(native)
    expect(playing).toMatchObject({ playing: true, position: 137 })
    await openChange(user)
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    await fill(user)
    await user.click(save())
    await screen.findByText(/Password changed/)
    expect(playback(native)).toEqual(playing)
    expect(data.savedState(queued)).toBeUndefined()
    unmount()

    const next = launch(native.endApp())
    await appOpen()
    await next.user.click(screen.getByRole('button', { name: 'Queue' }))
    expect(await screen.findByRole('heading', { name: second.title })).toBeVisible()
    await openExampleShow(next.user)
    expect(await within(episodeRow(first.title)).findByText('Downloaded')).toBeVisible()
    await openChange(next.user)
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
    await act(async () => data.releaseSaves())
    await waitFor(() => expect(data.savedState(queued)?.queueOrder).toEqual(expect.any(Number)))
  }, 15_000)

  it('keeps sync paused across relaunch after a revoked access token until the listener signs in again', async () => {
    const podcast = data.podcastIdFor('https://feeds.example.com/show.xml')!
    const [, queued] = data.ingest(podcast, [first, second])
    const native = await signedIn()
    const { user, unmount } = launch(native)
    await openExampleShow(user)
    await download({ user, native }, first.title, episodeRow(first.title))
    await within(episodeRow(first.title)).findByText('Downloaded')
    await openChange(user)
    await fill(user)
    cognito.changeError = 'NotAuthorizedException'
    cognito.changeMessage = 'Access Token has been revoked'
    await user.click(save())
    expect(await screen.findByRole('status', { name: 'Session expired' })).toBeVisible()
    await openExampleShow(user)
    await chooseAction(user, episodeRow(second.title), 'Add to queue')
    expect(within(episodeRow(second.title)).getByText('Queued')).toBeVisible()
    unmount()

    const next = launch(native.endApp())
    await appOpen()
    await comeBack()
    expect(data.savedState(queued)).toBeUndefined()
    const expired = await screen.findByRole('status', { name: 'Session expired' })
    await openExampleShow(next.user)
    expect(within(episodeRow(first.title)).getByText('Downloaded')).toBeVisible()
    expect(within(episodeRow(second.title)).getByText('Queued')).toBeVisible()
    await next.user.click(within(expired).getByRole('button', { name: 'Sign in' }))
    cognito.refuseSignIn = true
    await signIn(next.user)
    expect(await screen.findByRole('alert')).toHaveTextContent(/incorrect/i)
    expect(data.savedState(queued)).toBeUndefined()
    cognito.refuseSignIn = false
    await next.user.type(screen.getByLabelText('Password'), owner.password)
    await next.user.click(screen.getByRole('button', { name: 'Sign in' }))
    await appOpen()
    await waitFor(() => expect(data.savedState(queued)?.queueOrder).toEqual(expect.any(Number)))
    expect(cognito.ended).toEqual([])
  }, 15_000)

  it('remembers a token refusal even when the phone goes offline before the reply', async () => {
    const native = await signedIn()
    const { user, unmount } = launch(native)
    await openChange(user)
    await fill(user)
    const reply = cognito.hold('ChangePassword')
    await user.click(save())
    await waitFor(() => expect(reply.waiting()).toBe(1))
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    cognito.changeError = 'TokenRevokedException'
    await act(async () => reply.release())
    await waitFor(() => expect(screen.queryByLabelText('Current password')).toBeNull())
    unmount()
    online.mockReturnValue(true)
    launch(native.endApp())
    expect(await screen.findByRole('status', { name: 'Session expired' })).toBeVisible()
  })

  it('distinguishes rejected fields and a rate limit from a lost response', async () => {
    const { user } = launch(await signedIn())
    const account = await openChange(user)
    await fill(user)
    for (const name of ['New password', 'Confirm new password']) await user.type(account.getByLabelText(name), ' ')
    cognito.changeError = 'InvalidParameterException'
    await user.click(save())
    expect(await account.findByRole('alert')).toHaveTextContent(/check both passwords/i)
    expect(cognito.changes[0].ProposedPassword).toBe(replacement + ' ')
    cognito.changeError = 'LimitExceededException'
    await user.click(save())
    expect(await account.findByRole('alert')).toHaveTextContent(/wait/i)
  })

  it('keeps a late token refusal from an abandoned form out of the reopened Settings screen', async () => {
    const { user } = launch(await signedIn())
    const reply = cognito.hold('ChangePassword')
    await openChange(user)
    await fill(user)
    await user.click(save())
    await waitFor(() => expect(reply.waiting()).toBe(1))
    await openLibrary(user)
    const account = await openChange(user)
    cognito.changeError = 'TokenRevokedException'
    await act(async () => reply.release())
    await settle()
    expect(account.queryByRole('alert')).not.toBeInTheDocument()
    cognito.changeError = undefined
    await fill(user)
    await user.click(save())
    expect(await account.findByText(/Password changed/)).toBeVisible()
  })
})
