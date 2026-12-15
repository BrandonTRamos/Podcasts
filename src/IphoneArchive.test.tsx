import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { owner, show } from './test/shows'
import { chooseAction, miniPlayer, openExampleShow, setIphoneVisibility } from './test/ui'

function release(n: number) {
  return {
    title: n === 20 ? 'The beginning' : n === 21 ? 'The crossing through the northern passage into the long winter' : 'Release ' + n,
    publishedAt: new Date(Date.UTC(2020, 0, n)).toISOString(), durationSeconds: 120,
  }
}

async function launch(theme = 'dark', data = fakeDataApi()) {
  const podcast = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const saved = data.ingest(podcast, Array.from({ length: 100 }, (_, i) => release(401 + i)))
  const [id20, id21, id22] = data.publishOlderEpisodes(podcast, Array.from({ length: 381 }, (_, i) => release(20 + i)))
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  device.library(owner).set('theme', theme)
  const mount = () => render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const view = mount()
  const user = userEvent.setup()
  await openExampleShow(user)
  await user.type(screen.getByRole('searchbox'), 'beginning{Enter}')
  const results = await screen.findByRole('list', { name: 'More from the feed' })
  expect(within(results).queryByRole('button', { name: 'More actions' })).toBeNull()
  await user.click(within(results).getByRole('button', { name: 'Add The beginning' }))
  const start = () => chooseAction(user, within(results).getByRole('listitem'), 'Play from here')
  return { user, data, podcast, native, audio: native.audio, id20, id21, id22, saved, device, view, mount, start }
}

afterEach(() => { Reflect.deleteProperty(document, 'visibilityState') })

it.each(['dark', 'light'])('shows the actual unsaved successor after Add without importing the archive in %s', async theme => {
  const { user, data, audio, start } = await launch(theme)
  const keep = vi.spyOn(data, 'keepEpisode')
  await start()
  expect(document.documentElement.dataset.theme).toBe(theme)
  expect(audio.loaded?.sequenceNext).toBe(release(21).title)
  await user.click(within(miniPlayer()).getByText(release(20).title))
  expect(screen.getByText('Next · ' + release(21).title)).toBeVisible()
  expect(keep).not.toHaveBeenCalled()
})

it('keeps only 21 and 22 after two locked advances and saves history without adding to Recently Added', async () => {
  const phone = await launch()
  const { audio, data, id21, id22, start } = phone
  const keep = vi.spyOn(data, 'keepEpisode')
  await start()
  await setIphoneVisibility(phone, 'hidden')
  audio.playTo(10, 120)
  audio.playToEnd()
  expect(audio.loaded).toMatchObject({ episode: { id: id21 }, position: 0 })
  audio.playTo(15, 120)
  audio.playToEnd()
  expect(audio.loaded).toMatchObject({ episode: { id: id22 }, position: 0 })
  expect(keep).not.toHaveBeenCalled()
  await setIphoneVisibility(phone, 'visible')
  await waitFor(() => expect(keep.mock.calls.map(([, id]) => id)).toEqual([id21, id22]))
  expect(data.savedState(id21)).toMatchObject({ positionSeconds: 120, played: true, addedAt: null })
  expect(data.savedState(id22)).toBeUndefined()
})

it('uses only the last complete order offline and never falls through to 401 when a refresh fails', async () => {
  const data = fakeDataApi()
  const archive = vi.spyOn(data, 'episodeArchive')
  const { audio, start, device, user, native } = await launch('dark', data)
  archive.mockRejectedValueOnce(new Error('Missing page'))
  await start()
  const failure = await screen.findByRole('alert')
  expect(failure).toHaveTextContent('Couldn’t load the episodes')
  expect(failure).toHaveTextContent('The beginning')
  expect(failure).toHaveTextContent('Your place hasn’t changed')
  expect(audio.loaded).toBeNull()
  expect(screen.queryByText('Caught up')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Skip episode' })).toBeNull()
  const retry = within(failure).getByRole('button', { name: 'Retry' })
  expect(retry).toHaveFocus()
  await user.click(retry)
  expect(audio.loaded?.sequenceNext).toBe(release(21).title)
  archive.mockRejectedValue(new Error('Missing page'))
  await start()
  expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the episodes')
  await chooseAction(user, within(screen.getByRole('list', { name: 'More from the feed' })).getByRole('listitem'), 'Download')
  await act(async () => native.downloads.finish(release(20).title))
  await act(async () => device.goOffline())
  await start()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(audio.loaded?.sequenceNext).toBe(release(21).title)
})

it('retains history behind a failed keep across restart and coalesces duplicate reaches', async () => {
  const phone = await launch()
  const { data, native, audio, podcast, id21, start, view, device } = phone
  await start()
  data.breakFeedOf(podcast)
  await setIphoneVisibility(phone, 'hidden')
  audio.useControl('next')
  audio.playTo(14, 120)
  audio.useControl('pause')
  native.changes.store({ kind: 'reached', episodeId: id21, podcastId: podcast, at: Date.now() })
  await setIphoneVisibility(phone, 'visible')
  expect(data.savedState(id21)).toBeUndefined()
  const next = native.endApp()
  view.unmount()
  data.repairFeedOf(podcast)
  const keep = vi.spyOn(data, 'keepEpisode')
  render(<App services={fakeIphoneServices({ data, device, native: next, auth: fakeAuth(owner) })} />)
  await waitFor(() => expect(data.savedState(id21)).toMatchObject({ positionSeconds: 14, played: false }))
  expect(keep).toHaveBeenCalledTimes(1)
  expect(next.changes.stored.filter(c => c.episodeId === id21)).toEqual([
    expect.objectContaining({ kind: 'sequence', position: 14 }),
  ])
  expect(next.audio.loaded).toMatchObject({
    episode: { id: id21 }, status: 'paused', position: 14, sequenceNext: release(22).title,
  })
})

it('uses the current feed title at the saved boundary once, then plays the saved-only release', async () => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  data.episodeArchive = async podcastId => (await archive(podcastId))
    .filter(e => e.title !== 'Release 402')
    .map(e => e.title === 'Release 401' ? { ...e, title: 'Updated title' } : e)
  const phone = await launch('dark', data)
  const { audio, native, saved, start } = phone
  await start()
  expect(native.downloads.started).toEqual([])
  await setIphoneVisibility(phone, 'hidden')
  for (let current = 20; current < 400; current++) audio.useControl('next')
  expect(audio.loaded?.sequenceNext).toBe('Updated title')
  audio.useControl('next')
  expect(audio.loaded).toMatchObject({ episode: { id: saved[0] }, sequenceNext: 'Release 402' })
  audio.useControl('next')
  expect(audio.loaded?.episode?.id).toBe(saved[1])
  native.endPage()
})

it('keeps undated and tied releases in stable ID order when overlapping archive pages reverse', async () => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  let reverse = false
  data.episodeArchive = async podcastId => {
    const feed = await archive(podcastId)
    const [start, earlier, later, tiedA, tiedB] = [20, 21, 22, 23, 24].map(n => feed.find(e => e.title === release(n).title)!)
    const rows = [
      ...[start, earlier, later].map(e => ({ ...e, publishedAt: null })),
      ...[tiedA, tiedB].map(e => ({ ...e, publishedAt: release(24).publishedAt })),
      { ...earlier, publishedAt: null },
    ]
    return reverse ? rows.reverse() : rows
  }
  const { start, audio, id21, user } = await launch('dark', data)
  const keep = vi.spyOn(data, 'keepEpisode')
  for (const reversed of [false, true]) {
    reverse = reversed
    await start()
    if (reversed) {
      const dialog = screen.getByRole('alertdialog', { name: 'Start from The beginning?' })
      await user.click(within(dialog).getByRole('button', { name: 'Play from here' }))
    }
    for (const n of [21, 22, 23, 24]) {
      expect(audio.loaded?.sequenceNext).toBe(release(n).title)
      await act(async () => audio.useControl('next'))
    }
    expect(audio.loaded?.sequenceNext).toBe('Release 401')
  }
  expect(keep.mock.calls.some(([, id]) => id === id21)).toBe(true)
})

it('resumes an unsaved episode after an offline launch and a switch, then keeps the next archive release', async () => {
  const { data, native, audio, podcast, id21, id22, start, view, device, user } = await launch()
  await start()
  native.background(true)
  audio.useControl('next')
  audio.playTo(37, 120)
  audio.useControl('pause')
  const next = native.endApp()
  view.unmount()
  device.goOffline()
  data.goOffline()
  render(<App services={fakeIphoneServices({ data, device, native: next, auth: fakeAuth(owner) })} />)
  const mini = await screen.findByRole('region', { name: 'Mini player' })
  expect(mini).toHaveTextContent(release(21).title)
  expect(next.audio.loaded).toMatchObject({
    episode: { id: id21 }, status: 'paused', position: 37, sequenceNext: release(22).title,
  })
  await openExampleShow(user)
  const resume = await screen.findByRole('button', { name: /Continue listening The crossing.*0:37/ })
  data.breakFeedOf(podcast)
  await act(async () => {
    data.goOnline()
    device.goOnline()
  })
  await user.click(screen.getByText(release(401).title))
  expect(next.audio.loaded?.sequenceNext).toBeUndefined()
  await user.click(resume)
  expect(next.audio.loaded).toMatchObject({
    episode: { id: id21 }, status: 'waiting', position: 37, sequenceNext: release(22).title,
  })
  expect(data.savedState(id21)).toBeUndefined()
  data.repairFeedOf(podcast)
  await act(async () => {
    next.audio.playTo(119, 120)
    next.audio.playToEnd()
    next.audio.playTo(7, 120)
    next.audio.useControl('pause')
  })
  expect(next.audio.loaded).toMatchObject({ episode: { id: id22 }, sequenceNext: release(23).title })
  await waitFor(() => expect(data.savedState(id22)).toMatchObject({ positionSeconds: 7, played: false }))
  expect(data.savedState(id21)).toMatchObject({ positionSeconds: 120, played: true })
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  const library = within(await screen.findByRole('list', { name: 'Episodes' }))
  expect(await library.findByText(release(22).title)).toBeVisible()
  expect(library.queryByText(release(23).title)).toBeNull()
})
