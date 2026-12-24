import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { App } from './App'
import type { Shelf } from './books'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { owner } from './test/shows'
import { disconnectBooks, openLibrary, pull, refreshBooks, signOutFromSettings } from './test/ui'

const windward = {
  id: 'one',
  title: 'Windward',
  author: 'Alex Lake',
  duration: 3660,
  format: 'M4B',
  supported: true,
  edition: 'Read by Robin Green · 2025',
}
const leeward = { ...windward, id: 'two', title: 'Leeward' }

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const card = () => screen.queryByRole('region', { name: 'Audiobookshelf' })
const moreActions = () => screen.queryByRole('button', { name: 'More actions' })
const question = () => screen.queryByRole('alertdialog', { name: 'Disconnect Audiobookshelf?' })

/** Opens Audiobooks, not connected yet, with `books` in the library to connect to. */
async function openAudiobooks(books = [windward, leeward]) {
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  native.books.pages = [books]
  render(<App services={fakeIphoneServices({ auth, device, data: fakeDataApi(), native })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'Audiobooks' }))
  await button('Connect Audiobookshelf')
  return { user, native, device }
}

async function connect(books?: (typeof windward)[]) {
  const app = await openAudiobooks(books)
  await app.user.click(await button('Connect Audiobookshelf'))
  await waitFor(() => expect(moreActions()).toBeInTheDocument())
  await waitFor(() => expect(screen.queryByText('Refreshing…')).toBeNull())
  return app
}

/** Holds the next refreshes until it is called. */
function holdRefresh(native: FakeNativeBridge) {
  let release!: () => void
  native.books.delay = new Promise<void>((resolve) => { release = resolve })
  return () => act(async () => release())
}

it('offers only Connect until there is a connection, then starts with the books', async () => {
  const { user } = await openAudiobooks()
  expect(within(card()!).getAllByRole('button').map((each) => each.textContent)).toEqual(['Connect Audiobookshelf'])
  expect(moreActions()).toBeNull()
  expect(screen.queryByText(/\d audiobook/)).toBeNull()

  await user.click(await button('Connect Audiobookshelf'))

  expect(await button(/Windward/)).toBeVisible()
  expect(screen.getByText('2 audiobooks')).toBeVisible()
  expect(card()).toBeNull()
  expect(moreActions()).toBeVisible()
})

it('counts one book as one audiobook, in Audiobooks alone', async () => {
  const { user } = await connect([windward])
  expect(screen.getByText('1 audiobook')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
  expect(screen.queryByText('1 audiobook')).toBeNull()
  expect(moreActions()).toBeNull()
})

it('says how to fill an empty library, with no button in the card and no count', async () => {
  const { user, native } = await connect([])
  expect(card()).toHaveTextContent('No audiobooks yet. Add a book in Audiobookshelf, then refresh.')
  expect(within(card()!).queryByRole('button')).toBeNull()
  expect(screen.queryByText(/\d audiobook/)).toBeNull()

  native.books.pages = [[windward]]
  await refreshBooks(user)
  expect(await screen.findByText('1 audiobook')).toBeVisible()
  expect(card()).toBeNull()
})

it.each<[NonNullable<Shelf['problem']>, RegExp, string]>([
  ['unreachable', /Audiobookshelf is unreachable/, 'Retry'],
  ['storage', /Couldn’t access this device’s book library/, 'Retry'],
  ['expired', /Your Audiobookshelf session expired/, 'Reconnect Audiobookshelf'],
  ['denied', /Sign-in failed/, 'Reconnect Audiobookshelf'],
  ['noLibraries', /no accessible book libraries/, 'Reconnect Audiobookshelf'],
  ['invalid', /Enter an HTTPS server address/, 'Reconnect Audiobookshelf'],
])('explains the problem "%s" above the cached books, with the one button that helps', async (problem, message, action) => {
  const { user, native } = await connect()
  native.books.problem = problem
  await refreshBooks(user)

  expect(await screen.findByRole('alert')).toHaveTextContent(message)
  expect(within(card()!).getAllByRole('button').map((each) => each.textContent)).toEqual([action])
  expect(await button(/Windward/)).toBeVisible()
  expect(screen.getByText('2 audiobooks')).toBeVisible()

  await user.click(moreActions()!)
  const refresh = await button('Refresh books')
  if (action === 'Retry') expect(refresh).toBeEnabled()
  else expect(refresh).toBeDisabled()
  expect(await button('Disconnect Audiobookshelf')).toBeEnabled()

  native.books.problem = undefined
  await user.click(await button(action))
  await waitFor(() => expect(card()).toBeNull())
  expect(await button(/Windward/)).toBeVisible()
})

it('shows the card with Retry only while the phone is offline', async () => {
  const { device } = await connect()
  act(() => device.goOffline())
  expect(within(card()!).getByRole('alert')).toHaveTextContent('Audiobookshelf is unreachable')
  expect(within(card()!).getAllByRole('button').map((each) => each.textContent)).toEqual(['Retry'])
  expect(await button(/Windward/)).toBeVisible()
  act(() => device.goOnline())
  expect(card()).toBeNull()
})

it('says a download couldn’t be stored without bringing the card back', async () => {
  const { user, native } = await connect([windward])
  // The book is gone from the phone's library by the time of the tap, so native code refuses it.
  native.books.pages = [[]]
  holdRefresh(native)
  await refreshBooks(user)
  await user.click(await button('Download'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t start the audiobook download. Try again.')
  expect(card()).toBeNull()
})

it('reads Refreshing… as a status, with Refresh books disabled, until the refresh is done', async () => {
  const { user, native } = await connect([windward])
  const release = holdRefresh(native)
  native.books.pages = [[windward, leeward]]
  await refreshBooks(user)

  expect(screen.getByRole('status')).toHaveTextContent('Refreshing…')
  expect(screen.queryByText('1 audiobook')).toBeNull()
  expect(card()).toBeNull()
  await user.click(moreActions()!)
  expect(await button('Refresh books')).toBeDisabled()

  await release()
  expect(await screen.findByText('2 audiobooks')).toBeVisible()
  expect(screen.queryByText('Refreshing…')).toBeNull()
  expect(await button(/Leeward/)).toBeVisible()
})

it('still refreshes the shelf when pulled down', async () => {
  const { native } = await connect([windward])
  native.books.pages = [[windward, leeward]]
  await pull(300)
  expect(await screen.findByText('2 audiobooks')).toBeVisible()
  expect(await button(/Leeward/)).toBeVisible()
})

it.each(['More actions', 'Settings'])('asks before disconnecting from %s', async (place) => {
  const { user } = await connect()
  if (place === 'Settings') {
    await user.click(await button('Settings'))
    expect(card()).toHaveTextContent('Fiction')
    expect(within(card()!).getAllByRole('button').map((each) => each.textContent)).toEqual(['Refresh books', 'Disconnect Audiobookshelf'])
  } else await user.click(moreActions()!)
  await user.click(await button('Disconnect Audiobookshelf'))
  expect(question()).toHaveTextContent('Downloaded audiobooks will be removed from this iPhone. Your saved places are kept.')

  await user.click(within(question()!).getByRole('button', { name: 'Cancel' }))
  expect(question()).toBeNull()
  if (place === 'More actions') expect(moreActions()).toHaveFocus()
  expect(screen.queryByRole('button', { name: 'Connect Audiobookshelf' })).toBeNull()
  await openLibrary(user)
  expect(await button(/Windward/)).toBeVisible()
  expect(screen.getByText('2 audiobooks')).toBeVisible()

  if (place === 'Settings') await user.click(await button('Settings'))
  await disconnectBooks(user)
  expect(question()).toBeNull()
  expect(await button('Connect Audiobookshelf')).toBeVisible()
  await openLibrary(user)
  expect(card()).toBeInTheDocument()
  expect(moreActions()).toBeNull()
  expect(screen.queryByText('Windward')).toBeNull()
})

it('disconnects without asking when signing out of TinCan', async () => {
  const { user } = await connect()
  await signOutFromSettings(user)
  expect(question()).toBeNull()
  await user.type(await screen.findByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(await button('Sign in'))
  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'Audiobooks' }))
  expect(await button('Connect Audiobookshelf')).toBeVisible()
})
