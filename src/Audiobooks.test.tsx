import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { owner } from './test/shows'
import { chooseLibraryAction, openLibrary, setIphoneVisibility } from './test/ui'

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

async function launch() {
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const data = fakeDataApi()
  const native = new FakeNativeBridge()
  const open = (bridge: FakeNativeBridge) => render(<App services={fakeIphoneServices({ auth, device, data, native: bridge })} />)
  const app = open(native)
  const user = userEvent.setup()
  return {
    user,
    native,
    device,
    async relaunch() {
      await setIphoneVisibility({ native }, 'hidden')
      const next = native.endApp()
      app.unmount()
      await setIphoneVisibility({ native: next }, 'visible')
      open(next)
    },
  }
}

const booksTab = () => screen.getByRole('tab', { name: 'Audiobooks' })

it('opens on Latest and restores the separate audiobook shelf without podcast controls', async () => {
  const { user, relaunch } = await launch()
  await screen.findByRole('heading', { name: 'Latest episodes' })
  expect(within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('button')).toHaveLength(5)
  await openLibrary(user)
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Podcasts', 'Audiobooks', 'In Progress'])
  await user.click(booksTab())
  expect(screen.queryByRole('button', { name: 'Add podcast' })).toBeNull()
  await relaunch()
  expect(await screen.findByRole('tab', { name: 'Audiobooks', selected: true })).toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  expect(screen.getByRole('button', { name: 'Add podcast' })).toBeInTheDocument()
})

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const book = {
  id: 'one',
  title: 'Windward',
  author: 'Alex Lake',
  duration: 3660,
  format: 'M4B',
  supported: true,
  edition: 'Read by Robin Green · 2025',
  cover: 'data:image/jpeg;base64,AA==',
}

it('connects in Settings, shows every page on the shelf and reopens the selected library', async () => {
  const { user, native, relaunch } = await launch()
  native.books.pages = [[book], [{ ...book, id: 'two', title: 'Leeward', cover: undefined }]]
  await user.click(await button('Settings'))
  await user.click(await button('Connect Audiobookshelf'))
  await screen.findByText('Fiction')
  await openLibrary(user)
  await user.click(booksTab())
  expect(await button(/Windward/)).toHaveTextContent('Alex Lake')
  expect(await button(/Windward/)).toHaveTextContent('1 hr 1 min')
  expect(await screen.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  expect(await button(/Leeward/)).toHaveTextContent('Leeward')
  await relaunch()
  expect(await button(/Windward/)).toBeInTheDocument()
  expect(await button(/Leeward/)).toBeInTheDocument()
})

it('opens recording details from a readable placeholder and flags unsupported editions', async () => {
  const { user, native } = await launch()
  native.books.pages = [[{ ...book, cover: undefined, supported: false, format: '2 files' }]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  const card = await button(/Windward/)
  expect(within(card).queryByRole('img')).toBeNull()
  await user.click(card)
  const details = within(await screen.findByRole('dialog', { name: 'Windward' }))
  expect(details.getByText(book.edition)).toBeInTheDocument()
  expect(details.getByText('Recording one')).toBeInTheDocument()
  expect(details.getByText(/Unsupported recording/)).toHaveTextContent('2 files')
  await user.click(details.getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('distinguishes empty, unreachable and expired while keeping a complete cached shelf during outages', async () => {
  const { user, native, relaunch } = await launch()
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await screen.findByText(/No audiobooks/)
  native.books.pages = [[book], [{ ...book, id: 'two', title: 'Current' }]]
  await user.click(await button('Refresh books'))
  await button(/Current/)
  native.books.problem = 'unreachable'
  await user.click(await button('Refresh books'))
  await screen.findByText(/unreachable/)
  await relaunch()
  await screen.findByText(/unreachable/)
  expect(await screen.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  await button(/Current/)
  native.books.problem = 'expired'
  await user.click(await button('Retry'))
  await screen.findByText(/expired/)
  native.books.problem = undefined
  native.books.pages = [[book]]
  await user.click(await button('Reconnect Audiobookshelf'))
  await button('Refresh books')
  expect(screen.queryByText('Current')).toBeNull()
})

it('disconnect wins over a late refresh and leaves TinCan signed in after restart', async () => {
  const { user, native, relaunch } = await launch()
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  let release!: () => void
  native.books.delay = new Promise<void>((resolve) => {
    release = resolve
  })
  await user.click(await button('Refresh books'))
  await user.click(await button('Settings'))
  await user.click(await button('Disconnect Audiobookshelf'))
  await act(async () => release())
  await openLibrary(user)
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
  await relaunch()
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
})

it('TinCan sign-out removes book access before the next sign-in', async () => {
  const { user, native } = await launch()
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await button(/Windward/)
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  await chooseLibraryAction(user, 'Sign out')
  await user.type(await screen.findByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(await button('Sign in'))
  await openLibrary(user)
  await user.click(booksTab())
  await button('Connect Audiobookshelf')
  expect(screen.queryByText(book.title)).toBeNull()
})

it('keeps cached books visibly unavailable when the phone goes offline', async () => {
  const { user, native, device } = await launch()
  native.books.pages = [[book]]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await act(async () => device.goOffline())
  expect(await button(/Windward/)).toBeInTheDocument()
  expect(await screen.findByText(/Cached books can’t play offline/)).toBeInTheDocument()
  await button('Retry')
  await act(async () => device.goOnline())
  await button('Refresh books')
})
