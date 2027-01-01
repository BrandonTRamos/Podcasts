import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download } from './test/nativePlayback'
import { first, owner, show } from './test/shows'
import { chooseAction, episodeRow, openLibrary } from './test/ui'

// Where the Ad-free marker stands on each screen that has it, and that it is whole there.

const longName = 'The Extraordinarily Long-Winded and Thoroughly Unabridged Chronicle of Everything That Ever Happened, Weekly'

const wordings: { label: string; hint: string; stored: { adFree?: true } | null }[] = [
  { label: 'Ad-free ready', hint: 'Available online with automatic ad skipping enabled.', stored: null },
  { label: 'Ad-free online', hint: 'The current download is unchanged.', stored: {} },
  { label: 'Ad-free', hint: 'Saved on this device.', stored: { adFree: true } },
]

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

afterEach(() => { vi.useRealTimers() })

it.each([
  ...wordings.map((wording) => ({ ...wording, title: show.title, named: 'a short show name' })),
  ...wordings.map((wording) => ({ ...wording, title: longName, named: 'a very long show name' })),
])('ends the line it is on with “$label”, whole and explained, on every screen, with $named', async ({ label, hint, stored, title }) => {
  // List dates omit the year only when it matches the episode's publication year.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-10T12:00:00Z') })
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://example.com/feed', { ...show, title })
  data.ingest(podcastId, [{ ...first, id: 'first' }])
  data.seedEpisodeState({ episodeId: 'first', podcastId, positionSeconds: 600, played: false })
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const expires = Math.floor(Date.now() / 1000) + 3600
  render(<App services={fakeIphoneServices({
    auth: { ...auth, refreshPreparedAccess: async () => true },
    data: { ...data, preparedEpisodes: async () => new Map([['first', expires]]) },
    native, device,
  })} />)
  const user = userEvent.setup()
  const tab = (name: string) =>
    user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name }))

  /** The one marker in `place` ends a line of exactly what `before` matches, then the marker and its explanation. */
  async function expectMarker(place: HTMLElement, before: string) {
    const marker = await within(place).findByText(label)
    expect(marker).toBeVisible()
    expect(within(place).getAllByText(/^Ad-free/)).toHaveLength(1)
    expect(marker.closest('p')).toHaveTextContent(new RegExp(`^${before} · ${escaped(`${label}. ${hint}`)}$`))
    return marker
  }

  /** In an episode row the line is over the title. */
  async function expectMarkerInRow(row: HTMLElement, before: string) {
    const marker = await expectMarker(row, before)
    const heading = within(row).getByRole('heading', { name: first.title })
    expect(marker.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  }

  const showName = escaped(title)
  // A list may leave out a date that its headings give.
  const showAndDate = `${showName}( · Nov 3)?`

  const latest = await screen.findByRole('list', { name: 'Latest episodes' })
  const inLatest = () => within(latest).getByRole('heading', { name: first.title }).closest('li')!
  if (stored) {
    await download({ user, native }, first.title, inLatest())
    act(() => native.downloads.finish(first.title, 1000, stored.adFree))
  }
  await expectMarkerInRow(inLatest(), showAndDate)

  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'In Progress' }))
  await expectMarkerInRow(await screen.findByRole('list', { name: 'In progress' }), showAndDate)

  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  await user.click(within(await screen.findByRole('list', { name: 'Podcasts' })).getByRole('button', { name: new RegExp(showName) }))
  await screen.findByRole('list', { name: 'Episodes' })
  await expectMarkerInRow(episodeRow(first.title), 'Nov 3')
  await chooseAction(user, episodeRow(first.title), 'Add to queue')

  await tab('Queue')
  await expectMarker(await screen.findByRole('list', { name: 'Queued episodes' }), `${showName} · 45 min`)

  if (stored) {
    await tab('Downloads')
    await expectMarker(await screen.findByRole('list', { name: 'Downloaded episodes' }), showName)
  }

  await tab('Latest')
  await user.click(await screen.findByRole('button', { name: first.title }))
  await screen.findByRole('heading', { level: 1, name: first.title })
  await expectMarker(screen.getByRole('main'), `${showName} · Nov 3, 2026 · 45 min`)
})
