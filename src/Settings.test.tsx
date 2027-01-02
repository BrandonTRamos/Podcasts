import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

/** Opens TinCan on `device`, over `native`, with the owner signed in. */
async function launch(device = new FakeDevice(), native = new FakeNativeBridge()) {
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const services = fakeIphoneServices({ auth, data: fakeDataApi(), native, device })
  const view = render(<App services={services} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { user: userEvent.setup(), device, native, log: services.device.playbackLog, unmount: view.unmount }
}

type User = ReturnType<typeof userEvent.setup>

async function openSettings(user: User) {
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  await screen.findByRole('heading', { name: 'Settings' })
}

/** The theme the page has: what the stylesheet reads. */
const pageTheme = () => document.documentElement.dataset.theme ?? 'system'

afterEach(() => {
  delete document.documentElement.dataset.theme
})

describe('settings', () => {
  it('opens from the gear at the top, and the tab it was opened from stays current', async () => {
    const { user } = await launch()

    await openSettings(user)

    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
    expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { current: 'page' })).toHaveAccessibleName('Latest')
  })

  it('is a gear, named but not spelled out, on every tab', async () => {
    const { user } = await launch()

    for (const tab of ['Library', 'Latest', 'Queue', 'Downloads', 'Search']) {
      await user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: tab }))
      expect(screen.getByRole('button', { name: 'Settings' })).toBeVisible()
      expect(screen.queryByText('Settings')).toBeNull()
    }
  })

  it('is left by choosing a tab', async () => {
    const { user } = await launch()
    await openSettings(user)

    await user.click(screen.getByRole('button', { name: 'Queue' }))

    expect(await screen.findByRole('heading', { name: 'Queue' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Settings' })).not.toHaveAttribute('aria-current')
  })
})

describe('the theme', () => {
  it('follows the device until another is chosen', async () => {
    const { user } = await launch()
    await openSettings(user)

    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
    expect(pageTheme()).toBe('system')
  })

  it('takes light or dark at once, and back to the device with system', async () => {
    const { user } = await launch()
    await openSettings(user)

    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    expect(pageTheme()).toBe('dark')
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()

    await user.click(screen.getByRole('radio', { name: 'Light' }))
    expect(pageTheme()).toBe('light')

    await user.click(screen.getByRole('radio', { name: 'System' }))
    expect(pageTheme()).toBe('system')
  })

  it('is kept by the device for the next launch', async () => {
    const first = await launch()
    await openSettings(first.user)
    await first.user.click(screen.getByRole('radio', { name: 'Dark' }))
    first.unmount()
    delete document.documentElement.dataset.theme

    const relaunched = await launch(first.device, first.native.endApp())

    expect(pageTheme()).toBe('dark')
    await openSettings(relaunched.user)
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
  })

  it('returns to the system default at sign-out', async () => {
    const { user } = await launch()
    await openSettings(user)
    await user.click(screen.getByRole('radio', { name: 'Light' }))

    await user.click(within(screen.getByRole('region', { name: 'TinCan account' })).getByRole('button', { name: 'Sign out' }))

    expect(await screen.findByRole('heading', { name: 'Sign in to TinCan' })).toBeInTheDocument()
    expect(pageTheme()).toBe('system')
  })
})

describe('the playback log', () => {
  it('is copied from settings', async () => {
    const { user, log } = await launch()
    log.record('control play')
    log.record('audio play t=600.0 unpaused')
    await openSettings(user)

    await user.click(screen.getByRole('button', { name: 'Copy playback log' }))

    // The launch's own line, on the screens, and these two.
    expect(await screen.findByText('Copied 3 lines.')).toBeInTheDocument()
    expect((await navigator.clipboard.readText()).split('\n')).toEqual(log.lines())
  })

  it('is shown to copy by hand where the browser won’t copy it', async () => {
    const { user, log } = await launch()
    log.record('control play')
    await openSettings(user)
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Not allowed', 'NotAllowedError'))

    await user.click(screen.getByRole('button', { name: 'Copy playback log' }))

    expect(await screen.findByRole('textbox', { name: 'Playback log' })).toHaveValue(log.lines().join('\n'))
  })
})
