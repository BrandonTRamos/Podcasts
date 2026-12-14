import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { chooseLibraryAction, openLibrary } from './test/ui'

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
      ['Latest', 'Latest episodes'],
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

    expect(await screen.findByRole('heading', { level: 1, name: 'Latest episodes' })).toBeInTheDocument()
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

    expect(await screen.findByRole('heading', { level: 1, name: 'Latest episodes' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument()
  })

  it('returns to the sign-in screen after signing out', async () => {
    const { user } = renderApp()
    await signIn(user, owner.email, owner.password)

    await openLibrary(user)
    await chooseLibraryAction(user, 'Sign out')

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
  await chooseLibraryAction(userEvent.setup(), 'Sign out')
  await screen.findByLabelText('Password')
  expect(device.storage.get('theme')).toBe('dark')
  expect(device.storage.get('unsynced')).toContain('one')
  expect(device.storage.get('view')).toContain('search')
})
