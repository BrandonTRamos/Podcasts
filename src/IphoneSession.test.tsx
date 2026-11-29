import { Amplify } from 'aws-amplify'
import { fetchAuthSession, getCurrentUser, signIn as amplifySignIn } from 'aws-amplify/auth'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { iphoneServices } from './iphoneServices'
import type { NativeBridge } from './native/bridge'
import { FakeCognito, fakeOutputs } from './test/fakeCognito'
import { type FakeDataApi, fakeDataApi, FakeNativeBridge } from './test/fakes'
import { chooseLibraryAction, openLibrary } from './test/ui'

// Staying signed in on the iPhone. The services are the iPhone app's own, with
// Amplify's own sign-in, as it is Amplify that reads, renews and clears the
// tokens. Native code, Cognito and the data API are fakes.

const bridge = vi.hoisted(() => ({ current: null as unknown as NativeBridge }))
vi.mock('./native/capacitorBridge', () => ({ capacitorBridge: () => bridge.current }))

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

/** Launches the app as `main.tsx` does, or loads its page again. */
function launch(native: FakeNativeBridge) {
  bridge.current = native.openPage()
  Amplify.configure(fakeOutputs)
  const services = { ...iphoneServices(), data: needingTokens(data) }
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

/** Signs in as the builds before this one did, with the tokens in web storage. Returns them. */
async function signedInBefore() {
  Amplify.configure(fakeOutputs)
  await amplifySignIn({ username: owner.email, password: owner.password })
  localStorage.setItem('tincan.example', 'kept')
  const tokens = inWebStorage()
  expect(Object.keys(tokens).length).toBeGreaterThanOrEqual(5)
  return tokens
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
      user: { email: owner.email },
    })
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

describe('the tokens that earlier builds kept in web storage', () => {
  it('are moved to the keychain, and nothing else is', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()

    const app = launch(native)

    await expectSignedIn(app)
    await waitFor(() => expect(inWebStorage()).toEqual({}))
    expect(inKeychain(native)).toEqual(before)
    expect(logged(app, 'sign-in moved to the keychain')).toBe(1)
    expect(localStorage.getItem('tincan.example')).toBe('kept')
    app.unmount()
    await expectSignedIn(launch(native.endApp()))
  })

  it('are removed only once the copy has been read back and is the same', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()
    let answer!: () => void
    native.tokens.afterWrite = () => {
      native.tokens.insteadOfRead = async () => {
        await new Promise<void>((resolve) => (answer = resolve))
        return { found: true, item: native.tokens.item! }
      }
    }

    await expectSignedIn(launch(native))
    await settle()
    expect(inKeychain(native)).toEqual(before)
    expect(inWebStorage()).toEqual(before)

    answer()
    await waitFor(() => expect(inWebStorage()).toEqual({}))
  })

  const cutOffs: Record<string, (native: FakeNativeBridge) => void> = {
    'before the keychain is read': (native) => {
      native.tokens.insteadOfRead = () => new Promise(() => {})
    },
    'just after the copy is written': (native) => {
      native.tokens.afterWrite = () => native.endPage()
    },
    'as the copy is read back': (native) => {
      native.tokens.afterWrite = () => {
        native.tokens.insteadOfRead = () => new Promise(() => {})
      }
    },
    'with only some removed from web storage': () => {
      const remove = Storage.prototype.removeItem
      let removed = 0
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) {
        if (key.startsWith('Cognito') && ++removed > 2) throw new Error('The app has ended')
        remove.call(this, key)
      })
    },
  }
  for (const [when, cutOff] of Object.entries(cutOffs)) {
    it(`are all moved by the next launch if the app ends ${when}`, async () => {
      const before = await signedInBefore()
      const native = new FakeNativeBridge()
      cutOff(native)
      const { unmount } = launch(native)
      await settle()
      unmount()
      const next = native.endApp()
      vi.restoreAllMocks()
      expect({ ...inKeychain(next), ...inWebStorage() }).toEqual(before)

      const app = launch(next)

      await expectSignedIn(app)
      await waitFor(() => expect(inWebStorage()).toEqual({}))
      expect(inKeychain(next)).toEqual(before)
    })
  }

  const failures: Record<string, (native: FakeNativeBridge) => void> = {
    'can’t be written': (native) => {
      native.tokens.unwritable = true
    },
    'can’t be read back': (native) => {
      native.tokens.afterWrite = () => {
        native.tokens.unreadable = true
      }
    },
    'isn’t there when it is read back': (native) => {
      native.tokens.afterWrite = () => {
        native.tokens.item = null
      }
    },
    'is different when it is read back': (native) => {
      native.tokens.afterWrite = () => {
        native.tokens.item = native.tokens.item!.replaceAll('fake-', 'other-')
      }
    },
  }
  for (const [what, fail] of Object.entries(failures)) {
    it(`stay there, and are used, if the copy ${what}, and are moved by the next launch`, async () => {
      const before = await signedInBefore()
      const native = new FakeNativeBridge()
      fail(native)

      const app = launch(native)
      await expectSignedIn(app)
      await settle()
      expect(inWebStorage()).toEqual(before)
      expect(logged(app, 'sign-in not moved to the keychain')).toBe(1)
      app.unmount()

      const next = native.endApp()
      Object.assign(next.tokens, { unwritable: false, unreadable: false })
      await expectSignedIn(launch(next))
      await waitFor(() => expect(inWebStorage()).toEqual({}))
      expect(inKeychain(next)).toEqual(before)
    })
  }

  it('are moved once the listener comes back, if the keychain can then be written to', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    await expectSignedIn(launch(native))
    await settle()

    native.tokens.unwritable = false
    await comeBack()

    await waitFor(() => expect(inWebStorage()).toEqual({}))
    expect(inKeychain(native)).toEqual(before)
  })

  it('never replace those in the keychain, and are removed', async () => {
    await signedInBefore()
    const old = inWebStorage()
    localStorage.clear()
    const native = await signedIn()
    await settle()
    const newer = inKeychain(native)
    Object.entries(old).forEach(([key, token]) => localStorage.setItem(key, token))

    const app = launch(native)

    await expectSignedIn(app)
    await waitFor(() => expect(inWebStorage()).toEqual({}))
    expect(inKeychain(native)).toEqual(newer)
  })

  it('never replace those renewed since they were moved, if they couldn’t be removed', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()
    const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key) => {
      if (key.startsWith('Cognito')) throw new Error('Not removed')
    })
    const app = launch(native)
    await expectSignedIn(app)
    await settle()
    expect(inWebStorage()).toEqual(before)
    await act(() => fetchAuthSession({ forceRefresh: true }))
    await settle()
    const renewed = inKeychain(native)
    expect(renewed).not.toEqual(before)
    app.unmount()
    remove.mockRestore()

    const next = native.endApp()
    await expectSignedIn(launch(next))
    await waitFor(() => expect(inWebStorage()).toEqual({}))
    expect(inKeychain(next)).toEqual(renewed)
  })

  it('are copied again if a build from before the keychain has changed them since, with the copy never used', async () => {
    await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.afterWrite = () => native.endPage()
    launch(native).unmount()
    await settle()
    expect(inKeychain(native)).not.toBeNull()
    localStorage.clear()
    const newer = await signedInBefore()

    const next = native.endApp()
    await expectSignedIn(launch(next))

    await waitFor(() => expect(inWebStorage()).toEqual({}))
    expect(inKeychain(next)).toEqual(newer)
  })

  it('make way for a new sign-in, if they couldn’t be moved and their session is over', async () => {
    cognito.tokenSeconds = -60
    await signedInBefore()
    cognito.tokenSeconds = 3600
    cognito.sessionOver = true
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    const app = launch(native)
    await screen.findByLabelText('Password')
    await settle()
    native.tokens.unwritable = false
    cognito.sessionOver = false

    await signIn(app.user)
    await appOpen()

    expect(native.tokens.written.join()).not.toContain('fake-refresh-1')
    expect(JSON.stringify(inKeychain(native))).toContain('fake-refresh-2')
    expect(inWebStorage()).toEqual({})
  })

  it('are left alone while the keychain can’t be read', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.unreadable = true

    launch(native)
    await appOpen()
    await comeBack()

    expect(inWebStorage()).toEqual(before)
    expect(native.tokens.writes).toBe(0)
  })

  it('are used as they are if web storage can be read only later', async () => {
    await signedInBefore()
    const native = new FakeNativeBridge()
    const get = vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
      throw new Error('Not read')
    })
    const app = launch(native)
    await appOpen()
    expect(await app.services.auth.storedSession()).toEqual({ status: 'unconfirmed' })

    get.mockRestore()
    await comeBack()

    await expectSignedIn(app)
    expect(inKeychain(native)).not.toBeNull()
  })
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

  it('is never undone by tokens left in web storage', async () => {
    const left = await signedInBefore()
    localStorage.clear()
    const { native, app } = await running()
    await signOut(app.user)
    await screen.findByLabelText('Password')
    app.unmount()
    Object.entries(left).forEach(([key, token]) => localStorage.setItem(key, token))

    const relaunched = launch(native.endApp())

    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    await waitFor(() => expect(inWebStorage()).toEqual({}))
    await expectSignedOutForGood(native, relaunched)
  })

  it('is done on the phone even if the app ends while Cognito is being told', async () => {
    await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    const app = launch(native)
    await expectSignedIn(app)
    native.tokens.unwritable = false
    const revoking = cognito.hold('RevokeToken')

    await signOut(app.user)

    await waitFor(() => expect(revoking.waiting()).toBe(1))
    await expectSignedOutForGood(native, app)
  })

  it('is finished by the next launch if the app ends with the keychain emptied, and not web storage', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    const app = launch(native)
    await expectSignedIn(app)
    native.tokens.unwritable = false
    native.tokens.afterWrite = () => native.endPage()

    await signOut(app.user)
    await settle()
    expect(inKeychain(native)).toEqual({})
    expect(inWebStorage()).toEqual(before)
    app.unmount()

    const relaunched = launch(native.endApp())
    expect(await screen.findByLabelText('Password')).toBeInTheDocument()
    await expectSignedOutForGood(native, relaunched)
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
      await chooseLibraryAction(app.user, 'Sign out')
      expect(await screen.findByLabelText('Password')).toBeInTheDocument()
      await expectSignedOutForGood(native, app)
    })
  }

  it('says that it hasn’t been done if web storage still has them', async () => {
    const before = await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    const app = launch(native)
    await expectSignedIn(app)
    await settle()
    native.tokens.unwritable = false
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {})

    await signOut(app.user)

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t sign out')
    expect(inWebStorage()).toEqual(before)
    expect(inKeychain(native)).toEqual({})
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
    await openLibrary(app.user)
    await app.user.click(await screen.findByRole('button', { name: 'More actions' }))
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

  it('works if the keychain can’t be written to, when it has nothing and only web storage has them', async () => {
    await signedInBefore()
    const native = new FakeNativeBridge()
    native.tokens.unwritable = true
    const app = launch(native)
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
