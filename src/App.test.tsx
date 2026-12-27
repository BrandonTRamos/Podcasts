import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { openLibrary, signOutFromSettings } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

function renderApp(auth = fakeAuth(owner), device = new FakeDevice(), native = new FakeNativeBridge()) {
  const { unmount } = render(
    <App services={fakeIphoneServices({ auth, data: fakeDataApi(), native, device })} />,
  )
  return { unmount, user: userEvent.setup() }
}

async function signIn(user: ReturnType<typeof userEvent.setup>, email: string, password: string) {
  await user.type(await screen.findByLabelText('Email'), email)
  await user.type(screen.getByLabelText('Password'), password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
}

describe('getting around', () => {
  it('reaches every section from the tabs at the foot of the screen, and marks the one it is on', async () => {
    const { user } = renderApp()
    await signIn(user, owner.email, owner.password)
    await screen.findByRole('navigation', { name: 'Sections' })

    for (const [tab, heading] of [
      ['Library', 'Library'],
      ['Latest', 'Latest'],
      ['Queue', 'Queue'],
      ['Downloads', 'Downloads'],
      ['Search', 'Search'],
    ]) {
      const tabs = screen.getByRole('navigation', { name: 'Sections' })
      await user.click(within(tabs).getByRole('button', { name: tab }))

      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
      expect(within(tabs).getByRole('button', { name: tab })).toHaveAttribute('aria-current', 'page')
    }
  })
})

describe('access', () => {
  it('shows a signed-out visitor the sign-in screen, with no way to sign up', async () => {
    renderApp()

    expect(await screen.findByRole('heading', { name: 'Sign in to TinCan' })).toBeInTheDocument()
    expect(screen.queryByText(/sign up|create account|register/i)).not.toBeInTheDocument()
  })

  it('takes the owner from sign-in to Latest by default', async () => {
    const { user } = renderApp()

    await signIn(user, owner.email, owner.password)

    expect(await screen.findByRole('heading', { level: 1, name: 'Latest' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Latest' })).toHaveAttribute('aria-current', 'page')
  })

  it('rejects wrong credentials and stays on the sign-in screen', async () => {
    const { user } = renderApp()

    await signIn(user, owner.email, 'wrong password')

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect email or password.')
    expect(screen.getByRole('heading', { name: 'Sign in to TinCan' })).toBeInTheDocument()
  })

  it('opens on Latest after reloading with the owner still signed in', async () => {
    const device = new FakeDevice()
    const native = new FakeNativeBridge()
    const { unmount, user } = renderApp(fakeAuth(owner), device, native)
    await signIn(user, owner.email, owner.password)
    await openLibrary(user)

    unmount()
    renderApp(fakeAuth(owner), device, native)

    expect(await screen.findByRole('heading', { level: 1, name: 'Latest' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
  })

  it('returns to the sign-in screen after signing out', async () => {
    const { user } = renderApp()
    await signIn(user, owner.email, owner.password)

    await signOutFromSettings(user)

    expect(await screen.findByRole('heading', { name: 'Sign in to TinCan' })).toBeInTheDocument()
  })
})

it('keeps the previous unassigned screen, theme and pending changes private for a verified upgrade', async () => {
  const device = new FakeDevice()
  const data = fakeDataApi()
  const auth = fakeAuth(owner)
  device.storage.set('theme', 'dark')
  device.storage.set('view', JSON.stringify({ screen: { name: 'search' }, nowPlayingOpen: false }))
  device.storage.set('unsynced', JSON.stringify({
    episodes: [],
    changes: [{ podcastId: 'show', episodeId: 'one', changedAt: new Date().toISOString(), change: { played: true } }],
  }))
  await auth.signIn(owner.email, owner.password)
  render(<App services={fakeIphoneServices({ auth, data, device })} />)

  await screen.findByRole('navigation')
  expect(screen.getByRole('button', { name: 'Latest' })).toHaveAttribute('aria-current', 'page')
  expect(document.documentElement.dataset.theme).toBeUndefined()
  expect(data.stateWrites()).toEqual([])
  await openLibrary(userEvent.setup())
  await signOutFromSettings(userEvent.setup())
  await screen.findByLabelText('Password')
  expect(device.storage.get('theme')).toBe('dark')
  expect(device.storage.get('unsynced')).toContain('one')
  expect(device.storage.get('view')).toContain('search')
})

it('restores legacy playback, screen, preferences and pending edits only for the verified original listener', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const data = fakeDataApi()
  const second = { ...owner, email: 'second@example.com' }
  const original = 'fake-' + owner.email
  const episode = { id: 'one', podcastId: 'show', title: 'Old favorite', enclosureUrl: 'https://example.com/one.mp3' }
  device.storage.set('lastEpisode', JSON.stringify(episode))
  device.storage.set('view', JSON.stringify({ screen: { name: 'search' }, nowPlayingOpen: false }))
  device.storage.set('theme', 'dark')
  device.storage.set('unsynced', JSON.stringify({
    episodes: [],
    changes: [{ podcastId: 'show', episodeId: 'one', changedAt: new Date().toISOString(), change: { played: true } }],
  }))
  device.legacySettings.set('tincan.playbackSpeed', '1.5')
  localStorage.setItem('tincan.playbackSpeed', '2')
  const user = userEvent.setup()
  async function launch(account: typeof owner) {
    const auth = { ...fakeAuth(account), originalListener: async () => original }
    await auth.signIn(account.email, account.password)
    const app = render(<App services={fakeIphoneServices({ auth, data, device, native })} />)
    await screen.findByRole('navigation')
    return app
  }
  const other = await launch(second)
  expect(screen.queryByText('Old favorite')).toBeNull()
  expect(data.stateWrites()).toEqual([])
  await signOutFromSettings(user)
  await screen.findByLabelText('Password')
  other.unmount()
  await launch(owner)
  expect(within(screen.getByRole('navigation')).getByRole('button', { name: 'Search' })).toHaveAttribute('aria-current', 'page')
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(await screen.findByText('Old favorite')).toBeInTheDocument()
  expect(data.stateWrites()).toHaveLength(1)
  expect(native.audio.speed).toBe(1.5)
  expect(device.legacySettings.get('tincan.playbackSpeed')).toBeNull()
  expect(localStorage.getItem('tincan.playbackSpeed')).toBe('2')
})

it('keeps unassigned transfers and native saves through another login, then adopts once before playback', async () => {
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  const data = fakeDataApi()
  const episode = { id: 'one', podcastId: 'show', title: 'Saved copy', enclosureUrl: 'https://example.com/one.mp3',
    publishedAt: null, durationSeconds: 200 }
  native.downloads.legacy = [{ episode, bytes: 100, url: 'file:///one.mp3', status: 'downloaded' }]
  native.changes.store({ kind: 'position', episodeId: 'one', podcastId: 'show', position: 71, at: Date.now() })
  const user = userEvent.setup()
  const auth = { ...fakeAuth(owner), originalListener: async () => 'fake-' + owner.email }
  const launch = () => render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  await fakeAuth({ ...owner, email: 'other@example.com' }).signIn('other@example.com', owner.password)
  const other = launch()
  await user.click(await screen.findByRole('button', { name: 'Downloads' }))
  expect(screen.queryByText('Saved copy')).toBeNull()
  expect(data.stateWrites()).toEqual([])
  await signOutFromSettings(user)
  await screen.findByLabelText('Password')
  other.unmount()
  await auth.signIn(owner.email, owner.password)
  const first = launch()
  await user.click(await screen.findByRole('button', { name: 'Downloads' }))
  await screen.findByText('Saved copy')
  expect(data.stateWrites()).toHaveLength(1)
  await signOutFromSettings(user)
  await screen.findByLabelText('Password')
  first.unmount()
  await auth.signIn(owner.email, owner.password)
  launch()
  await user.click(await screen.findByRole('button', { name: 'Downloads' }))
  expect(screen.queryByText('Saved copy')).toBeNull()
  expect(data.stateWrites()).toHaveLength(1)
})

it('keeps both offline edits and newer preferences when verification succeeds on a later launch', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const data = fakeDataApi()
  const auth = { ...fakeAuth(owner), originalListener: async () => 'fake-' + owner.email }
  await auth.signIn(owner.email, owner.password)
  const pending = (episodeId: string, played: boolean) => JSON.stringify({ episodes: [],
    changes: [{ podcastId: 'show', episodeId, changedAt: new Date().toISOString(), change: { played } }] })
  device.library(owner).set('theme', 'light')
  device.storage.set('theme', 'dark')
  device.library(owner).set('unsynced', pending('two', false))
  device.storage.set('unsynced', pending('one', true))
  data.holdSaves()
  const save = vi.spyOn(data, 'saveEpisodeState')
  render(<App services={fakeIphoneServices({ auth, data, device, native })} />)
  await screen.findByRole('navigation')
  expect(document.documentElement.dataset.theme).toBe('light')
  // Navigation can be ready while both background saves are still pending.
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
  expect(data.stateWrites()).toEqual([])
  await act(async () => data.releaseSaves({ newestFirst: true }))
  expect(data.stateWrites()).toEqual(expect.arrayContaining([{ played: true }, { played: false }]))
  expect(data.savedState('one')?.played).toBe(true)
  expect(data.savedState('two')?.played).toBe(false)
})

it.each(['valid', 'expired'])('adopts on reconnect after an offline upgrade with %s tokens', async (tokens) => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const data = fakeDataApi()
  const auth = { ...fakeAuth(owner, { device }), originalListener: async () => 'fake-' + owner.email }
  await auth.signIn(owner.email, owner.password)
  device.storage.set('theme', 'dark')
  device.storage.set('lastEpisode', JSON.stringify({ id: 'one', podcastId: 'show', title: 'Waiting for renewal',
    enclosureUrl: 'https://example.com/one.mp3' }))
  if (tokens === 'expired') auth.expireSession()
  device.goOffline()
  render(<App services={fakeIphoneServices({ auth, data, device, native })} />)
  await screen.findByRole('navigation')
  expect(screen.queryByText('Waiting for renewal')).toBeNull()
  device.goOnline()
  await screen.findByText('Waiting for renewal')
  expect(document.documentElement.dataset.theme).toBe('dark')
})

it('ignores an upgrade receipt if the next reconnect finds a replacement login', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  let finish!: (listener: string) => void
  const receipt = new Promise<string>((resolve) => { finish = resolve })
  const original = 'fake-' + owner.email
  const second = { ...owner, email: 'second@example.com' }
  const login = fakeAuth(owner, { device })
  const auth = {
    ...login,
    async originalListener() {
      const session = await login.storedSession()
      if (session.status === 'signedIn' && session.user.id === original) return receipt
    },
  }
  await auth.signIn(owner.email, owner.password)
  device.storage.set('theme', 'dark')
  device.library(owner).set('theme', 'light')
  device.goOffline()
  render(<App services={fakeIphoneServices({ auth, device, native, data: fakeDataApi() })} />)
  await screen.findByRole('navigation')
  expect(document.documentElement.dataset.theme).toBe('light')
  await act(async () => device.goOnline())
  act(() => device.goOffline())
  await fakeAuth(second).signIn(second.email, second.password)
  await act(async () => device.goOnline())
  await screen.findByRole('navigation')
  expect(document.documentElement.dataset.theme).toBeUndefined()
  await act(async () => finish(original))
  expect(document.documentElement.dataset.theme).toBeUndefined()
  expect(device.storage.get('theme')).toBe('dark')
})

it('finishes handover when a late keychain read reveals the outgoing listener', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  device.library(owner).set('theme', 'light')
  const first = renderApp(auth, device, native)
  await screen.findByRole('navigation')
  first.unmount()
  const second = { ...owner, email: 'second@example.com' }
  await fakeAuth(second).signIn(second.email, second.password)
  device.library(second).set('theme', 'dark')
  native.tokens.unreadable = true
  renderApp(auth, device, native)
  await screen.findByRole('navigation')
  native.tokens.unreadable = false
  await act(async () => device.goOnline())
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(device.library(owner).get('theme')).toBeNull()
})

it('does not disclose the old playback log to a different first login', async () => {
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  native.log.write('playing', '2026-11-29T08:00:05.250Z', 'legacy-episode')
  device.logText.write(JSON.stringify({ lines: [{ at: 10, text: 'legacy-episode' }] }))
  const auth = { ...fakeAuth(owner), originalListener: async () => undefined }
  await auth.signIn(owner.email, owner.password)
  const services = fakeIphoneServices({ auth, device, native, data: fakeDataApi() })
  render(<App services={services} />)
  await screen.findByRole('navigation')
  expect(services.device.playbackLog.lines().join(' ')).not.toContain('legacy-episode')
})
