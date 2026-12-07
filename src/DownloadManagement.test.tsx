import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download as downloadWhole } from './test/nativePlayback'
import { openShowNotes } from './test/ui'

// Managing downloads from the downloads screen. The iPhone suites
// (IphoneDownloadManagement, IphoneDownloads) cover the rest.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show' }
const other = { title: 'Another Show' }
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
const elsewhere = {
  title: 'Elsewhere 1: Hello',
  publishedAt: '2026-11-05T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/other/1.mp3',
}

/** Two shows, and the app open on an iPhone, already signed in, at the library. Native code downloads. */
async function setUpIphone() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const otherId = data.seedPodcast('https://feeds.example.com/other.xml', other)
  data.ingest(podcastId, [first, second])
  data.ingest(otherId, [elsewhere])
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, ...(await launchIphone(data, new FakeNativeBridge(), new FakeDevice())) }
}

/** Opens the iPhone app, already signed in, at the library, as a launch of it on this phone would. */
async function launchIphone(data: FakeDataApi, native: FakeNativeBridge, device: FakeDevice) {
  const { unmount } = render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { native, device, user: userEvent.setup(), unmount }
}

type User = ReturnType<typeof userEvent.setup>

/** Opens the show's page, from wherever the listener is. */
async function openShow(user: User, title: string) {
  if (screen.queryByRole('heading', { level: 1, name: title })) return
  await user.click(screen.getByRole('button', { name: 'Library' }))
  await user.click(await screen.findByRole('button', { name: new RegExp(title) }))
  await screen.findByRole('list', { name: 'Episodes' })
}

async function openDownloads(user: User) {
  await user.click(screen.getByRole('button', { name: 'Downloads' }))
  await screen.findByRole('heading', { level: 1, name: 'Downloads' })
}

/** The episode's entry in whichever list on screen holds it. */
function row(title: string) {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByText(title))
  if (!item) throw new Error(`No episode "${title}" on screen`)
  return item
}

/** The titles in a list on the downloads screen, or none if it isn't shown. */
function titlesIn(name: string) {
  const list = screen.queryByRole('list', { name })
  return list ? within(list).getAllByRole('listitem').map((li) => within(li).getByRole('heading').textContent) : []
}

/** Downloads the episode from its show’s page, and waits for it to finish: native code stores the whole file. */
async function downloadOnIphone(app: Awaited<ReturnType<typeof setUpIphone>>, showTitle: string, title: string) {
  await openShow(app.user, showTitle)
  await downloadWhole(app, title, row(title))
  await within(row(title)).findByText('Downloaded')
}

describe('the downloads screen', () => {
  it('opens a downloaded episode’s show notes, and comes back from them', async () => {
    const app = await setUpIphone()
    const { user } = app
    await downloadOnIphone(app, show.title, first.title)
    await openDownloads(user)

    await openShowNotes(user, row(first.title))

    expect(await screen.findByRole('heading', { level: 1, name: first.title })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Show notes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Downloads' })).toHaveAttribute('aria-current', 'page')
    await user.click(screen.getByRole('button', { name: 'Back to Downloads' }))
    expect(titlesIn('Downloaded episodes')).toEqual([first.title])
  })
})

describe('deleting a download', () => {
  it('stays deleted after a relaunch', async () => {
    const app = await setUpIphone()
    await downloadOnIphone(app, show.title, first.title)
    await openDownloads(app.user)
    await app.user.click(within(row(first.title)).getByRole('button', { name: 'Delete download' }))
    await waitFor(() => expect(app.native.downloads.of(first.title)).toBeUndefined())
    const phone = app.native.endApp()
    app.unmount()

    const relaunched = await launchIphone(app.data, phone, app.device)
    await openDownloads(relaunched.user)

    expect(screen.getByText('Nothing is downloaded to this device.')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Lost downloads' })).not.toBeInTheDocument()
  })
})
