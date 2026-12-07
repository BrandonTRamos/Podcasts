import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { chooseLibraryAction, openLibrary } from './test/ui'

// Signing out and back in, with the app open throughout: the downloads and the
// player start again from what this device keeps, as they do at launch.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 2700,
  enclosureUrl: 'https://media.example.com/show/ep1.mp3',
}
const second = {
  title: 'Episode 2: The Sequel',
  publishedAt: '2026-11-10T08:00:00.000Z',
  durationSeconds: 3723,
  enclosureUrl: 'https://media.example.com/show/ep2.mp3',
}
type User = ReturnType<typeof userEvent.setup>

/** The same show, and the app open at its page on an iPhone, over the stand-in native bridge. */
async function setUpIphone() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native })} />)
  const user = userEvent.setup()
  await openShow(user)
  return { data, native, user }
}

async function openShow(user: User) {
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: new RegExp(show.title) }))
  await screen.findByRole('list', { name: 'Episodes' })
}

async function signOut(user: User) {
  await openLibrary(user)
  await chooseLibraryAction(user, 'Sign out')
  await screen.findByRole('heading', { name: 'Sign in to TinCan' })
}

async function signIn(user: User) {
  await user.type(screen.getByLabelText('Email'), owner.email)
  await user.type(screen.getByLabelText('Password'), owner.password)
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await screen.findByRole('navigation', { name: 'Sections' })
}

/** Signs in and opens the show's page, once all that is stored has been looked at. */
async function signInToShow(user: User) {
  await signIn(user)
  await openShow(user)
  await settle()
}

/** Lets everything that can happen without anything more arriving happen. */
async function settle() {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
}

/** The first episode's entry in the list on screen. */
function row() {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByRole('heading', { name: first.title }))
  if (!item) throw new Error('No episode in the list')
  return item
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('playback, after signing out and back in', () => {
  async function playAndOpenNowPlaying(user: User) {
    await user.click(within(row()).getByRole('button', { name: first.title }))
    await user.click(
      within(screen.getByRole('region', { name: 'Mini player' })).getByRole('button', { name: new RegExp(first.title) }),
    )
  }

  it('uses the speed chosen before signing out', async () => {
    const { native, user } = await setUpIphone()
    await playAndOpenNowPlaying(user)
    await user.click(screen.getByRole('button', { name: /Change speed/ }))
    fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), { target: { value: '1.85' } })
    await user.click(screen.getByRole('button', { name: 'Close now playing' }))

    await signOut(user)
    await signInToShow(user)
    await playAndOpenNowPlaying(user)

    await waitFor(() => expect(native.audio.speed).toBe(1.85))
  })
})
