import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { download } from './test/nativePlayback'
import { first, owner, second, show, third } from './test/shows'
import { chooseAction, episodeRow, miniPlayer, openActions, openExampleShow, openLibrary, plays, saveOn, setIphoneVisibility } from './test/ui'

const start = { ...first, title: '42 · The Last Transmission' }
const next = { ...second, showNotes: '1:22 Signals', title: '43 · Into the White and back through the northern passage in winter' }
const last = { ...third, title: '44 · Home' }

async function launch(theme = 'dark', data = fakeDataApi()) {
  const podcast = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const [id44, id42, id43] = data.ingest(podcast, [last, start, next])
  const other = data.anotherDevice()
  await saveOn(other, id42, podcast, { positionSeconds: 930 })
  await saveOn(other, id43, podcast, { played: true, positionSeconds: 3723, queueOrder: 2 })
  await saveOn(other, id44, podcast, { queueOrder: 1 })
  await fakeAuth(owner).signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  device.library(owner).set('theme', theme)
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openExampleShow(user)
  return { user, data, device, unmount, other, podcast, id42, id43, id44, native, audio: native.audio }
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

it('offers Play from here first and restarts even the loaded episode without dequeuing it', async () => {
  const { user, audio, other, podcast, id42 } = await launch()
  const row = episodeRow(start.title)
  await user.click(within(row).getByRole('button', { name: plays(start.title) }))
  expect(audio.loaded?.position).toBe(930)
  await saveOn(other, id42, podcast, { queueOrder: 3 })
  await openActions(user, row)
  const actions = within(row).getByRole('group', { name: `More actions for ${start.title}` })
  const action = within(actions).getAllByRole('button')[0]
  expect(action).toHaveAccessibleName('Play from here')
  await user.click(action)
  await waitFor(() => expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 0, status: 'waiting' }))
  expect(audio.queue.map(({ episode }) => episode.title)).toEqual([last.title, next.title, start.title])
})

it.each(['dark', 'light'])('plays the next release outside search and Unplayed in %s mode', async (theme) => {
  const { user, audio, data, id42, id43, id44 } = await launch(theme)
  expect(document.documentElement.dataset.theme).toBe(theme)
  const list = screen.getByRole('list', { name: 'Episodes' })
  expect(within(list).getAllByRole('heading').map((h) => h.textContent)).toEqual([last.title, next.title, start.title])
  await user.click(screen.getByRole('button', { name: 'Unplayed' }))
  await user.click(screen.getByRole('button', { name: 'Search episodes' }))
  await user.type(screen.getByRole('searchbox'), 'Transmission')
  expect(within(list).getAllByRole('heading')).toHaveLength(1)
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(within(miniPlayer()).getByText(start.title))
  expect(screen.getByText('Playing in order')).toBeVisible()
  expect(screen.getByText('Next · ' + next.title)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Queue' })).toBeVisible()
  expect(screen.getByRole('button', { name: /Speed 1/ })).toBeVisible()
  await act(async () => audio.playTo(80, 2700))
  await user.click(screen.getByRole('button', { name: 'Next episode' }))
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0 })
  expect(await screen.findByText('Next · ' + last.title)).toBeVisible()
  await act(async () => audio.playTo(25, 3723))
  await user.click(screen.getByRole('button', { name: 'Next episode' }))
  expect(audio.loaded).toMatchObject({ episode: { id: id44 }, position: 0 })
  expect(screen.getByText('Last available episode')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Next episode' })).toBeNull()
  await waitFor(() => expect(data.savedState(id42)).toMatchObject({ positionSeconds: 80, played: false }))
  expect(data.savedState(id43)).toMatchObject({ positionSeconds: 25, played: true, queueOrder: 2 })
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it.each(['end', 'remote Next'])('rejoins 44 after successive advances by %s without touching the queue', async (action) => {
  const phone = await launch()
  const { user, audio, data, id42, id43, id44, podcast, other } = phone
  await saveOn(other, id44, podcast, { positionSeconds: 510 })
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await setIphoneVisibility(phone, 'hidden')
  const advance = () => action === 'end' ? audio.playToEnd() : audio.useControl('next')
  audio.playTo(130, 2700)
  advance()
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'waiting' })
  audio.playTo(170, 3723)
  advance()
  expect(audio.loaded).toMatchObject({ episode: { id: id44 }, position: 0, status: 'waiting' })
  audio.useControl('pause')
  expect(miniPlayer()).toHaveTextContent(start.title)
  await setIphoneVisibility(phone, 'visible')
  expect(miniPlayer()).toHaveTextContent(last.title)
  await user.click(within(miniPlayer()).getByText(last.title))
  expect(screen.getByRole('slider', { name: 'Seek' })).toHaveValue('0')
  expect(screen.getByText('Last available episode')).toBeVisible()
  expect(data.savedState(id42)).toMatchObject(action === 'end'
    ? { positionSeconds: 2700, played: true }
    : { positionSeconds: 130, played: false })
  expect(data.savedState(id43)).toMatchObject({ positionSeconds: action === 'end' ? 3723 : 170, played: true, queueOrder: 2 })
  await act(async () => {
    audio.useControl('play')
    audio.playTo(5, 7200)
    audio.playToEnd()
  })
  expect(audio.loaded).toMatchObject({ episode: { id: id44 }, status: 'paused' })
  expect(data.savedState(id44)).toMatchObject({ played: true, positionSeconds: 7200, queueOrder: 1 })
  await user.click(screen.getByRole('button', { name: 'Queue' }))
  const queue = await screen.findByRole('list', { name: 'Queued episodes' })
  expect(within(queue).getAllByRole('heading').map((h) => h.textContent)).toEqual([last.title, next.title])
})

it('ignores queue edits and sync until plain Play on the same episode restores the current queue', async () => {
  const { user, other, audio, id42, id43, id44, podcast } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await chooseAction(user, episodeRow(next.title), 'Play next')
  await saveOn(other, id43, podcast, { queueOrder: null })
  await waitFor(() => expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44]))
  await act(async () => {
    audio.playTo(65, 2700)
    audio.pauseByItself()
  })
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, sequenceNext: next.title })
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 65 })
  await act(async () => audio.useControl('next'))
  expect(audio.loaded?.episode?.id).toBe(id44)
  expect(audio.queue).toHaveLength(0)
})

it('carries on in order while the listener rearranges the queue', async () => {
  const { user, audio, id42 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(screen.getByRole('button', { name: 'Queue' }))
  const queue = within(await screen.findByRole('list', { name: 'Queued episodes' }))
  const titles = () => queue.getAllByRole('heading').map((heading) => heading.textContent)
  const row = (title: string) => queue.getByRole('heading', { name: title }).closest('li')!
  expect(titles()).toEqual([last.title, next.title])

  await chooseAction(user, row(next.title), 'Move up')
  expect(titles()).toEqual([next.title, last.title])
  await chooseAction(user, row(next.title), 'Remove')
  expect(titles()).toEqual([last.title])

  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, sequenceNext: next.title })
})

it('starts from Latest only after the complete saved order arrives, even with an older cached list', async () => {
  const data = fakeDataApi()
  const observe = data.observeEpisodes
  let slow = false
  let deliver = () => {}
  data.observeEpisodes = (id, observer) => observe(id, {
    next(saved) {
      if (slow) deliver = () => observer.next(saved)
      else observer.next(saved)
    },
    error: observer.error,
  })
  const { user, audio, podcast } = await launch('dark', data)
  await user.click(screen.getByRole('button', { name: 'Latest' }))
  const list = await screen.findByRole('list', { name: 'Latest episodes' })
  const between = { ...second, title: 'Bonus', publishedAt: '2026-11-05T12:00:00Z' }
  act(() => { data.ingest(podcast, [between]) })
  slow = true
  const row = within(list).getByRole('heading', { name: start.title }).closest('li')!
  await chooseAction(user, row, 'Play from here')
  expect(audio.loaded).toBeNull()
  await act(async () => deliver())
  expect(audio.loaded?.sequenceNext).toBe('Bonus')
})

it('cannot apply a delayed Next to plain playback when the same episode is selected again', async () => {
  const { user, native, audio, id42 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(within(miniPlayer()).getByText(start.title))
  native.changes.holdReads()
  await user.click(screen.getByRole('button', { name: 'Next episode' }))
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  await act(async () => native.changes.releaseReads())
  expect(audio.loaded?.episode?.id).toBe(id42)
})

it('keeps an overlapping queue entry while seeking from the playing episode’s notes', async () => {
  const { user, audio, id43 } = await launch()
  await chooseAction(user, episodeRow(next.title), 'Play from here')
  await user.click(within(miniPlayer()).getByText(next.title))
  await user.click(screen.getByRole('button', { name: 'Show notes' }))
  await user.click(await screen.findByRole('button', { name: 'Seek to 1:22' }))
  expect(audio.loaded).toMatchObject({ position: 82, sequenceNext: last.title })
  expect(audio.queue.map(({ episode }) => episode.id)).toContain(id43)
})

it('resumes 42 from its own place after regular Play on 42, then advances to 43 at zero', async () => {
  const { user, audio, id42, id43 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => {
    audio.playTo(930)
    audio.pauseByItself()
  })
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  await act(async () => {
    audio.playTo(1250)
    audio.pauseByItself()
  })
  expect(miniPlayer()).not.toHaveTextContent('Playing in order')
  const resume = await screen.findByRole('button', { name: /Continue listening.*42.*15:30 of 45:00/ })
  await user.click(resume)
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'waiting', sequenceNext: next.title })
  await act(async () => {
    audio.playTo(2699, 2700)
    audio.playToEnd()
  })
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'waiting' })
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  expect(await screen.findByRole('button', { name: /Continue listening.*43.*0:00 of 1:02:03/ })).toBeVisible()
})

function reopen(phone: Awaited<ReturnType<typeof launch>>, cold = true) {
  const { native, data, device, unmount } = phone
  native.endPage()
  const bridge = cold ? native.endApp() : native
  unmount()
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native: bridge, device })} />)
  return bridge.audio
}

it.each(['dark', 'light'])('restores the last sequence paused on Latest after an offline rewind in %s mode', async (theme) => {
  const phone = await launch(theme)
  const { user, audio, device, data, id42, id43 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  act(() => {
    device.goOffline()
    data.goOffline()
    audio.playTo(1540, 2700)
    audio.pauseByItself()
    audio.scrubTo(930)
  })
  const fresh = reopen(phone)
  expect(await screen.findByRole('heading', { name: 'Latest' })).toBeVisible()
  const mini = await screen.findByRole('region', { name: 'Mini player' })
  expect(within(mini).getByRole('button', { name: /42.*The Example Show.*Playing in order/ })).toBeVisible()
  expect(fresh.loaded).toMatchObject({ episode: { id: id42 }, status: 'paused', position: 930, sequenceNext: next.title })
  await user.click(within(mini).getByRole('button', { name: 'Play' }))
  expect(fresh.loaded).toMatchObject({ status: 'waiting', position: 930 })
  await act(async () => {
    fresh.playTo(2699, 2700)
    fresh.playToEnd()
  })
  expect(fresh.loaded).toMatchObject({ episode: { id: id43 }, position: 0 })
})

it.each(['light', 'dark'])('shows the confirmed paused seek with long titles and no invented duration in %s mode', async (theme) => {
  const { user, data, podcast, audio } = await launch(theme)
  const title = 'Expedition diary · ' + 'Northern Passage '.repeat(6) + 'finale'
  act(() => { data.ingest(podcast, [{ ...last, title, durationSeconds: null }]) })
  await chooseAction(user, episodeRow(title), 'Play from here')
  await act(async () => {
    audio.playTo(960)
    audio.pauseByItself()
  })
  await user.click(within(miniPlayer()).getByRole('button', { name: /Expedition diary.*Playing in order/ }))
  await user.click(screen.getByRole('button', { name: 'Skip back 15 seconds' }))
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  const resume = await screen.findByRole('button', { name: /Continue listening/ })
  expect(resume).toHaveAccessibleName('Continue listening ' + title + ' 15:45')
  expect(resume).toBeVisible()
  await user.click(resume)
  expect(audio.loaded).toMatchObject({ status: 'waiting', position: 945, sequenceNext: null })
})

it('keeps both shows across a book and regular Play, even after restarting offline', async () => {
  const data = fakeDataApi()
  const b = data.seedPodcast('https://feeds.example.com/other.xml', { ...show, title: 'Northern Lights' })
  const [other] = data.ingest(b, [{ ...first, title: 'First Light' }])
  const phone = await launch('dark', data)
  const { audio, native, device, user, id42 } = phone
  const openB = async () => {
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /Northern Lights/ }))
    await screen.findByRole('list', { name: 'Episodes' })
  }
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.playTo(930))
  await openB()
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, status: 'playing' })
  await user.click(within(miniPlayer()).getByRole('button', { name: 'Pause' }))
  await chooseAction(user, episodeRow('First Light'), 'Play from here')
  await act(async () => audio.playTo(180))
  expect(audio.loaded?.episode?.id).toBe(other)

  native.books.pages = [[{
    id: 'one', title: 'Windward', author: 'Alex Lake', duration: 3660,
    format: 'M4B', supported: true, edition: '2025',
  }]]
  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'Audiobooks' }))
  await user.click(await screen.findByRole('button', { name: 'Connect Audiobookshelf' }))
  await user.click(await screen.findByRole('button', { name: /^Windward/ }))
  await user.click(await screen.findByRole('button', { name: 'Play' }))
  expect(audio.loaded?.book?.title).toBe('Windward')
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
  await openExampleShow(user)
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  await act(async () => {
    audio.playTo(1250)
    audio.pauseByItself()
    device.goOffline()
    data.goOffline()
  })
  const fresh = reopen(phone)
  expect(await screen.findByRole('region', { name: 'Mini player' })).not.toHaveTextContent('Playing in order')
  expect(fresh.loaded).toMatchObject({ episode: { id: id42 }, status: 'paused', position: 1250 })
  await openB()
  expect(await screen.findByRole('button', { name: /Continue listening First Light 3:00/ })).toBeVisible()
  await openExampleShow(user)
  await user.click(await screen.findByRole('button', { name: /Continue listening.*42.*15:30/ }))
  expect(fresh.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'waiting', sequenceNext: next.title })
  await act(async () => {
    fresh.playTo(2699, 2700)
    fresh.playToEnd()
  })
  expect(fresh.loaded).toMatchObject({ episode: { id: phone.id43 }, position: 0 })
})

it.each([true, false])('prefers the locked advance over a stale screen when cold launch is %s', async (cold) => {
  const phone = await launch()
  const { user, audio, native, id43 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  native.background(true)
  audio.useControl('next')
  audio.playTo(92)
  expect(miniPlayer()).toHaveTextContent(start.title)
  native.background(false)
  const current = reopen(phone, cold)
  const mini = await screen.findByRole('region', { name: 'Mini player' })
  expect(mini).toHaveTextContent(next.title)
  expect(current.loaded).toMatchObject({
    episode: { id: id43 }, position: 92, status: cold ? 'paused' : 'playing', sequenceNext: last.title,
  })
  await openExampleShow(user)
  expect(await screen.findByRole('button', { name: /Continue listening.*43.*1:32/ })).toBeVisible()
})

it('forgets the active show on unsubscribe even with an outstanding read', async () => {
  const phone = await launch()
  const { user, native, audio } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  native.changes.holdReads()
  act(() => audio.scrubTo(900))
  await user.click(screen.getByRole('button', { name: 'Show details' }))
  await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
  const dialog = screen.getByRole('alertdialog', { name: `Unsubscribe from ${show.title}?` })
  await user.click(within(dialog).getByRole('button', { name: 'Unsubscribe' }))
  await act(async () => native.changes.releaseReads())
  const fresh = reopen(phone)
  await screen.findByRole('heading', { name: 'Latest' })
  expect(fresh.loaded).toBeNull()
  expect(native.changes.stored.filter((c) => c.podcastId === phone.podcast)).toEqual([])
})

it('deleting the active download stops restoration without discarding the show’s place', async () => {
  const phone = await launch()
  const { user, audio } = phone
  await download(phone, start.title, episodeRow(start.title))
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.playTo(930))
  await user.click(screen.getByRole('button', { name: 'Downloads' }))
  await user.click(await screen.findByRole('button', { name: 'Delete download' }))
  expect(audio.loaded).toBeNull()
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(fresh.loaded).toBeNull()
  expect(await screen.findByRole('button', { name: /Continue listening.*15:30/ })).toBeVisible()
})

async function blockedOffline(theme: string) {
  const phone = await launch(theme)
  const { user, audio, data, device, native, other, id43, podcast } = phone
  const earlier = { ...start, title: '41 · Departure', publishedAt: '2026-11-01T08:00:00Z', enclosureUrl: 'https://media.example.com/41.mp3' }
  await saveOn(other, id43, podcast, { played: false, positionSeconds: 0 })
  await act(async () => { data.ingest(podcast, [earlier]) })
  for (const { title } of [earlier, start, last]) await download(phone, title, episodeRow(title))
  await chooseAction(user, episodeRow(earlier.title), 'Play from here')
  await act(async () => {
    device.goOffline()
    data.goOffline()
  })
  await chooseAction(user, episodeRow(earlier.title), 'Play from here')
  expect(audio.localCopy).toBe(native.downloads.of(earlier.title)?.url)
  await setIphoneVisibility(phone, 'hidden')
  audio.playTo(2699, 2700)
  audio.playToEnd()
  expect(audio.loaded).toMatchObject({ episode: { id: phone.id42 }, position: 0 })
  expect(audio.localCopy).toBe(native.downloads.of(start.title)?.url)
  audio.playTo(2699, 2700)
  audio.playToEnd()
  expect(audio.localCopy).toBeNull()
  audio.fail('NSURLErrorDomain -1009')
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'failed' })
  await setIphoneVisibility(phone, 'visible')
  expect(native.downloads.started.map(d => d.title)).toEqual([earlier.title, start.title, last.title])
  return phone
}

it.each(['dark', 'light'])('offers offline recovery at 43 and retries it after reconnect in %s', async theme => {
  const phone = await blockedOffline(theme)
  const { user, id43, id42, device, data } = phone
  await user.click(within(miniPlayer()).getByText(next.title))
  expect(screen.getByRole('heading', { name: next.title })).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Episode unavailable offline' })).toBeVisible()
  expect(screen.queryByText(/You’re offline. Downloaded episodes/)).toBeNull()
  expect(screen.getByText(/Your place is saved.*44/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Skip episode' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  expect(screen.queryByRole('slider', { name: 'Seek' })).toBeNull()
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(fresh.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'paused' })
  await user.click(await screen.findByRole('button', { name: /Continue listening.*43.*0:00/ }))
  await act(async () => fresh.fail('NSURLErrorDomain -1009'))
  await act(async () => {
    data.goOnline()
    device.goOnline()
  })
  expect(fresh.loaded?.status).toBe('failed')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(fresh.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'waiting', sequenceNext: last.title })
  await waitFor(() => expect(data.savedState(id42)).toMatchObject({ played: true }))
  expect(data.savedState(id43)).toMatchObject({ played: false, queueOrder: 2 })
})

it('skips offline from the restored 43 to downloaded 44 without taking either queue entry', async () => {
  const phone = await blockedOffline('light')
  const { user, native, id43, id44, device, data } = phone
  const fresh = reopen(phone)
  await screen.findByRole('region', { name: 'Mini player' })
  await act(async () => fresh.fail('NSURLErrorDomain -1009'))
  await user.click(within(miniPlayer()).getByRole('button', { name: 'View error' }))
  await user.click(screen.getByRole('button', { name: 'Skip episode' }))
  expect(fresh.loaded).toMatchObject({ episode: { id: id44 }, position: 0, status: 'waiting' })
  expect(fresh.localCopy).toBe(native.downloads.of(last.title)?.url)
  await act(async () => {
    fresh.playTo(12, 7200)
    fresh.pauseByItself()
    data.goOnline()
    device.goOnline()
  })
  await waitFor(() => expect(data.savedState(id44)).toMatchObject({ positionSeconds: 12, queueOrder: 1 }))
  expect(data.savedState(id43)).toMatchObject({ played: false, queueOrder: 2 })
  expect(fresh.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it('discards a late order retry if the listener has already skipped on the lock screen', async () => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  let attempt = 0
  let release = () => {}
  data.episodeArchive = async (...args) => {
    if (++attempt === 2) throw new Error('Missing page')
    if (attempt === 3) await new Promise<void>(resolve => { release = resolve })
    return archive(...args)
  }
  const { user, audio, id43 } = await launch('dark', data)
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(screen.getByText('Finding episodes…')).toBeVisible()
  await act(async () => audio.useControl('next'))
  await act(async () => release())
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, sequenceNext: last.title })
  expect(screen.queryByText('Finding episodes…')).toBeNull()
})

it('retries a broken stream at 15:30, then stops on each failure without falling through to the queue', async () => {
  const { user, audio, data, id42, id43, id44 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(within(miniPlayer()).getByText(start.title))
  await act(async () => {
    audio.playTo(930, 2700)
    audio.fail()
  })
  expect(screen.getByRole('alert')).toHaveTextContent('Your place is saved at 15:30')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'waiting' })
  audio.holdReports()
  audio.fail()
  await user.click(screen.getByRole('button', { name: 'Next episode' }))
  await act(async () => audio.releaseReports())
  expect(screen.getByRole('heading', { name: next.title })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  await act(async () => audio.fail())
  expect(screen.getByRole('heading', { name: 'Couldn’t play this episode' })).toBeVisible()
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'failed' })
  await user.click(screen.getByRole('button', { name: 'Skip episode' }))
  await act(async () => audio.fail())
  expect(audio.loaded).toMatchObject({ episode: { id: id44 }, position: 0, status: 'failed' })
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Skip episode' })).toBeNull()
  expect(screen.queryByText('Caught up')).toBeNull()
  expect(data.savedState(id42)).toMatchObject({ played: false, positionSeconds: 930 })
  expect(data.savedState(id43)).toMatchObject({ played: true, queueOrder: 2 })
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])

  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(audio.loaded).toMatchObject({ episode: { id: id44 }, position: 0, status: 'waiting' })
  expect(screen.getByText('Last available episode')).toBeVisible()
  await act(async () => {
    audio.playTo(7199, 7200)
    audio.playToEnd()
  })
  expect(screen.getByText('Caught up')).toBeVisible()
  expect(data.savedState(id44)).toMatchObject({ played: true, queueOrder: 1 })
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it.each(['dark', 'light'])('keeps the saved place until a different start is confirmed in %s mode', async (theme) => {
  const phone = await launch(theme)
  const { user, audio, id42, id43, id44 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.playTo(930))
  for (const action of ['Cancel', 'dismiss', 'Play from here']) {
    await chooseAction(user, episodeRow(next.title), 'Play from here')
    const dialog = screen.getByRole('alertdialog', { name: 'Start from ' + next.title + '?' })
    expect(dialog).toHaveAccessibleDescription('This replaces your saved place in ' + start.title + ' at 15:30. ' + next.title + ' will start at 0:00.')
    expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'playing', sequenceNext: next.title })
    if (action === 'dismiss') await user.click(dialog)
    else await user.click(within(dialog).getByRole('button', { name: action }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    if (action !== 'Play from here') {
      await setIphoneVisibility(phone, 'hidden')
      await setIphoneVisibility(phone, 'visible')
      expect(screen.getByRole('button', { name: /Continue listening.*42.*15:30/ })).toBeVisible()
    }
  }
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'waiting', sequenceNext: last.title })
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(fresh.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'paused' })
  expect(screen.getByRole('button', { name: /Continue listening.*43.*0:00/ })).toBeVisible()
})

async function askToClear(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Sequence options' }))
  await user.click(screen.getByRole('button', { name: 'Clear sequential playback' }))
  return screen.getByRole('alertdialog', { name: 'Clear sequential playback?' })
}

it.each(['dark', 'light'])('only clears after confirmation and finishes without advancing in %s mode', async (theme) => {
  const phone = await launch(theme)
  const { user, audio, data, id42, id43, id44 } = phone
  await download(phone, start.title, episodeRow(start.title))
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => {
    audio.playTo(930, 2700)
    audio.pauseByItself()
  })
  await user.click(within(miniPlayer()).getByRole('button', { name: 'Play' }))
  await act(async () => audio.playTo(930))
  for (const action of ['Cancel', 'dismiss', 'Clear sequential playback']) {
    expect(screen.getByRole('button', { name: /Continue listening.*42.*15:30/ })).toBeVisible()
    const dialog = await askToClear(user)
    expect(dialog).toHaveAccessibleDescription('This removes your saved place in The Example Show. The current episode will finish, then playback will stop.')
    expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'playing', sequenceNext: next.title })
    if (action === 'dismiss') await user.click(dialog)
    else await user.click(within(dialog).getByRole('button', { name: action }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  }
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(miniPlayer()).not.toHaveTextContent('Playing in order')
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'playing' })
  await setIphoneVisibility(phone, 'hidden')
  audio.playTo(2699)
  audio.playToEnd()
  await setIphoneVisibility(phone, 'visible')
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, status: 'paused' })
  expect(audio.loaded?.caughtUp).toBeUndefined()
  await waitFor(() => expect(data.savedState(id42)).toMatchObject({ played: true, positionSeconds: 2700 }))
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Downloads' }))
  expect(await screen.findByRole('button', { name: 'Delete download' })).toBeVisible()
})

it('clears the blocked 43 offline without promising playback or reviving its place after restart', async () => {
  const phone = await blockedOffline('dark')
  const { user, audio, id43, id44 } = phone
  const dialog = await askToClear(user)
  expect(dialog).toHaveAccessibleDescription('This removes your saved place in The Example Show. Your listening history and queue will stay the same.')
  await user.click(within(dialog).getByRole('button', { name: 'Clear sequential playback' }))
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(miniPlayer()).not.toHaveTextContent('Playing in order')
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(fresh.loaded?.sequenceNext).toBeUndefined()
  expect(fresh.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it('cancels a pending Retry on clear and ignores its late report', async () => {
  const phone = await launch()
  const { user, audio, id42, id43, id44 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(within(miniPlayer()).getByText(start.title))
  await act(async () => {
    audio.playTo(930)
    audio.fail()
  })
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  const dialog = await askToClear(user)
  expect(dialog).toHaveAccessibleDescription('This removes your saved place in The Example Show. Your listening history and queue will stay the same.')
  await user.click(within(dialog).getByRole('button', { name: 'Clear sequential playback' }))
  await act(async () => audio.reportLate({ status: 'playing', sequenceNext: next.title }))
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'paused' })
  expect(miniPlayer()).not.toHaveTextContent('Playing in order')
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(audio.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it('keeps a confirmed replacement when an earlier Retry reports a late failure', async () => {
  const phone = await launch()
  const { user, audio, id43, id44 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await user.click(within(miniPlayer()).getByText(start.title))
  await act(async () => {
    audio.playTo(930)
    audio.fail()
  })
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  audio.holdReports()
  audio.fail()
  await chooseAction(user, episodeRow(next.title), 'Play from here')
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Play from here' }))
  await act(async () => audio.releaseReports())
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'waiting', sequenceNext: last.title })
  expect(miniPlayer()).toHaveTextContent(next.title)
  expect(screen.getByRole('button', { name: /Continue listening.*43.*0:00/ })).toBeVisible()
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(fresh.loaded).toMatchObject({ episode: { id: id43 }, position: 0, status: 'paused', sequenceNext: last.title })
  expect(fresh.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it('clears an inactive show offline despite an outstanding checkpoint and restores the other show', async () => {
  const data = fakeDataApi()
  const other = data.seedPodcast('https://feeds.example.com/other.xml', { ...show, title: 'Northern Lights' })
  const [otherId] = data.ingest(other, [{ ...first, title: 'First Light' }])
  const phone = await launch('dark', data)
  const { user, audio, device, native, id43, id44 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.playTo(930))
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /Northern Lights/ }))
  await screen.findByRole('list', { name: 'Episodes' })
  await chooseAction(user, episodeRow('First Light'), 'Play from here')
  await act(async () => {
    audio.playTo(180)
    device.goOffline()
    data.goOffline()
  })
  await openExampleShow(user)
  expect(screen.getByRole('button', { name: /Continue listening.*42.*15:30/ })).toBeVisible()
  const dialog = await askToClear(user)
  expect(dialog).toHaveAccessibleDescription('This removes your saved place in The Example Show. Your listening history and queue will stay the same.')
  native.changes.holdReads()
  await act(async () => audio.scrubTo(192))
  await user.click(within(dialog).getByRole('button', { name: 'Clear sequential playback' }))
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(audio.loaded).toMatchObject({ episode: { id: otherId }, position: 192, status: 'playing', sequenceNext: null })
  await act(async () => native.changes.releaseReads())
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(fresh.loaded).toMatchObject({ episode: { id: otherId }, status: 'paused', position: 192, sequenceNext: null })
  expect(fresh.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it('a delayed order for a replacement cannot restart a cleared sequence', async () => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  let release = () => {}
  let delay = false
  data.episodeArchive = async id => {
    if (delay) await new Promise<void>(resolve => { release = resolve })
    return archive(id)
  }
  const phone = await launch('dark', data)
  const { user, audio, id42 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.playTo(930))
  delay = true
  await chooseAction(user, episodeRow(next.title), 'Play from here')
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Play from here' }))
  expect(screen.getByText('Finding episodes…')).toBeVisible()
  await user.click(within(await askToClear(user)).getByRole('button', { name: 'Clear sequential playback' }))
  await act(async () => release())
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'playing' })
  expect(miniPlayer()).not.toHaveTextContent('Playing in order')
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(fresh.loaded?.sequenceNext).toBeUndefined()
})

it('plain Play on the same paused episode returns to the manual queue after clear', async () => {
  const { user, audio, id44 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  await user.click(within(await askToClear(user)).getByRole('button', { name: 'Clear sequential playback' }))
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  expect(audio.loaded).toMatchObject({ position: 930, status: 'waiting' })
  await act(async () => {
    audio.playTo(2699, 2700)
    audio.playToEnd()
  })
  expect(audio.loaded?.episode?.id).toBe(id44)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
})

it('asks about the episode actually playing while its new checkpoint is still on the way', async () => {
  const { user, native, audio, id42 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  native.changes.holdReads()
  await act(async () => {
    audio.useControl('next')
    audio.playTo(45)
  })
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  const dialog = screen.getByRole('alertdialog', { name: 'Start from ' + start.title + '?' })
  expect(dialog).toHaveAccessibleDescription('This replaces your saved place in ' + next.title + ' at 0:45. ' + start.title + ' will start at 0:00.')
  await user.click(within(dialog).getByRole('button', { name: 'Play from here' }))
  await act(async () => native.changes.releaseReads())
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 0, status: 'waiting' })
  expect(screen.getByRole('button', { name: /Continue listening.*42.*0:00/ })).toBeVisible()
})

it.each(['dark', 'light'])('shows caught up only after a locked natural end in %s mode', async theme => {
  const phone = await launch(theme)
  const { user, audio, data, podcast, id44 } = phone
  const title = '50 · ' + 'The long journey through the northern passage '.repeat(3) + 'home'
  const [id50] = await act(async () => data.ingest(podcast, [{ ...last, title, publishedAt: '2026-12-01T00:00:00Z' }]))
  await chooseAction(user, episodeRow(title), 'Play from here')
  await act(async () => audio.pauseByItself(7199))
  expect(await screen.findByRole('button', { name: /Continue listening.*50/ })).toBeVisible()
  await setIphoneVisibility(phone, 'hidden')
  audio.useControl('play')
  audio.playTo(7199, 7200)
  audio.playToEnd()
  await setIphoneVisibility(phone, 'visible')
  expect(audio.loaded).toMatchObject({ episode: { id: id50 }, status: 'paused', position: 7200 })
  expect(data.savedState(id50)).toMatchObject({ played: true, positionSeconds: 7200 })
  expect(data.savedState(id44)?.queueOrder).toBe(1)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  await user.click(within(miniPlayer()).getByRole('button', { name: /50.*Caught up/ }))
  expect(screen.getByText('Caught up')).toBeVisible()
  expect(screen.getByText('You’ve finished the latest episode.')).toBeVisible()
  expect(screen.queryByText(/Last available episode|Next ·/)).toBeNull()
  expect(screen.queryByRole('button', { name: 'Next episode' })).toBeNull()
})

it('restores caught up paused after a cold launch and keeps the card hidden through plain Play', async () => {
  const phone = await launch()
  const { user, audio, id44 } = phone
  await chooseAction(user, episodeRow(last.title), 'Play from here')
  await act(async () => {
    audio.playTo(7199, 7200)
    audio.playToEnd()
  })
  const fresh = reopen(phone)
  const mini = await screen.findByRole('region', { name: 'Mini player' })
  expect(mini).toHaveTextContent('Caught up')
  expect(fresh.loaded).toMatchObject({ episode: { id: id44 }, status: 'paused', position: 7200, sequenceNext: null })
  await openExampleShow(user)
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  await act(async () => fresh.playTo(960))
  expect(mini).not.toHaveTextContent('Caught up')
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
})

function release(n: number) {
  return {
    title: n === 51 ? '51 · ' + 'The northern lights over the mountains '.repeat(3) + 'at midnight' : 'Release ' + n,
    durationSeconds: 2280, publishedAt: new Date(Date.UTC(2026, 11, n - 49)).toISOString(),
  }
}

async function finish50(theme = 'dark', data = fakeDataApi()) {
  const phone = await launch(theme, data)
  const { user, audio, podcast } = phone
  const [id50] = await act(async () => data.ingest(podcast, [release(50)]))
  await chooseAction(user, episodeRow(release(50).title), 'Play from here')
  await act(async () => {
    audio.playTo(2279, 2280)
    audio.playToEnd()
  })
  return { ...phone, id50 }
}

it.each(['dark', 'light'])('offers only the first new release at zero on repeated refreshes in %s mode', async theme => {
  const phone = await finish50(theme)
  const { data, podcast, audio, id50, other } = phone
  const refresh = (day: number) => act(async () => {
    data.recordRefresh(podcast, { lastFetchedAt: new Date(Date.UTC(2026, 11, day)).toISOString(), lastFetchError: null })
  })
  await refresh(2)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  const [, id51] = await act(async () => data.ingest(podcast, [release(53), release(51), release(52)]))
  await saveOn(other, id51, podcast, { played: true, positionSeconds: 157 })
  await refresh(5)
  await refresh(6)
  const card = await screen.findByRole('button', { name: /Continue listening/ })
  expect(card).toHaveAccessibleName('Continue listening ' + release(51).title + ' New episode · 0:00 of 38:00')
  expect(audio.loaded).toMatchObject({ episode: { id: id50 }, position: 2280, status: 'paused', sequenceNext: null })
  expect(miniPlayer()).toHaveTextContent('Caught up')
  await act(async () => {
    data.goOffline()
    phone.device.goOffline()
  })
  const fresh = reopen(phone)
  expect(await screen.findByRole('region', { name: 'Mini player' })).toHaveTextContent('Caught up')
  expect(fresh.loaded).toMatchObject({ episode: { id: id50 }, status: 'paused', position: 2280, sequenceNext: null })
  await openExampleShow(phone.user)
  expect(await screen.findByRole('button', { name: /Continue listening.*51.*New episode/ })).toBeVisible()
})

it('starts the new release at zero only on tap and continues through 52 and 53', async () => {
  const { user, audio, data, podcast } = await finish50()
  const [id53, id52, id51] = await act(async () => data.ingest(podcast, [release(53), release(52), release(51)]))
  await user.click(within(episodeRow(release(51).title)).getByRole('button', { name: plays(release(51).title) }))
  await act(async () => {
    audio.playTo(600, 2280)
    data.recordRefresh(podcast, { lastFetchedAt: '2026-12-06T00:00:00Z', lastFetchError: null })
  })
  const card = await screen.findByRole('button', { name: /Continue listening.*51.*New episode.*0:00/ })
  expect(audio.loaded).toMatchObject({ episode: { id: id51 }, status: 'playing', position: 600 })
  await user.click(card)
  for (const id of [id51, id52, id53]) {
    expect(audio.loaded).toMatchObject({ episode: { id }, status: 'waiting', position: 0 })
    await act(async () => {
      audio.playTo(10, 2280)
      audio.playToEnd()
    })
  }
  expect(screen.getByText('Caught up')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  await act(async () => data.recordRefresh(podcast, { lastFetchedAt: '2026-12-07T00:00:00Z', lastFetchError: null }))
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
})

it('waits through an incomplete refresh and saves the feed-only first release only on tap', async () => {
  const { data, podcast, audio, user, id50 } = await finish50()
  const [id51] = data.publishOlderEpisodes(podcast, [release(51), release(52)])
  data.breakFeedOf(podcast)
  await act(async () => {
    data.ingest(podcast, [release(53)])
    data.recordRefresh(podcast, { lastFetchedAt: '2026-12-04T00:00:00Z', lastFetchError: null })
  })
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  data.repairFeedOf(podcast)
  await act(async () => data.recordRefresh(podcast, { lastFetchedAt: '2026-12-05T00:00:00Z', lastFetchError: null }))
  const card = await screen.findByRole('button', { name: /Continue listening.*51.*New episode/ })
  const saved = () => within(screen.getByRole('list', { name: 'Episodes' }))
  expect(saved().queryByText(release(51).title)).toBeNull()
  expect(audio.loaded).toMatchObject({ episode: { id: id50 }, status: 'paused' })
  await user.click(card)
  expect(audio.loaded).toMatchObject({ episode: { id: id51 }, position: 0, sequenceNext: release(52).title })
  await user.click(screen.getByRole('button', { name: 'Close now playing' }))
  expect(await saved().findByText(release(51).title)).toBeVisible()
  expect(saved().queryByText(release(52).title)).toBeNull()
})

it('uses the live releases even when storage cannot replace the earlier order', async () => {
  const { device, data, podcast, audio, user } = await finish50()
  device.storage.full = true
  const [id51] = await act(async () => data.ingest(podcast, [release(51), release(52)]))
  await user.click(await screen.findByRole('button', { name: /Continue listening.*51.*New episode/ }))
  expect(audio.loaded).toMatchObject({ episode: { id: id51 }, position: 0, sequenceNext: release(52).title })
})

it('clears a new release offer without reviving the finished sequence on refresh or restart', async () => {
  const phone = await finish50()
  const { user, data, podcast, audio, id50, id44, id43 } = phone
  await act(async () => data.ingest(podcast, [release(51)]))
  expect(await screen.findByRole('button', { name: /Continue listening.*51.*New episode/ })).toBeVisible()
  const dialog = await askToClear(user)
  expect(dialog).toHaveAccessibleDescription('This removes your saved place in The Example Show. Your listening history and queue will stay the same.')
  await user.click(within(dialog).getByRole('button', { name: 'Clear sequential playback' }))
  expect(audio.loaded).toMatchObject({ episode: { id: id50 }, status: 'paused', position: 2280 })
  expect(audio.loaded?.caughtUp).toBeUndefined()
  expect(miniPlayer()).not.toHaveTextContent(/Caught up|Playing in order/)
  await act(async () => data.ingest(podcast, [release(52)]))
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(fresh.loaded?.sequenceNext).toBeUndefined()
  expect(fresh.loaded?.caughtUp).toBeUndefined()
  expect(data.savedState(id50)).toMatchObject({ played: true, positionSeconds: 2280 })
  expect(fresh.queue.map(({ episode }) => episode.id)).toEqual([id44, id43])
})

it.each(['dark', 'light'])('restores another phone’s saved place on a fresh %s installation without autoplay', async theme => {
  const phone = await launch(theme)
  const { user, audio, other, id42, id43, id44 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  await act(async () => audio.pauseByItself(1110))
  phone.native.endPage()
  phone.unmount()

  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  device.library(owner).set('theme', theme)
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data: other, device, native })} />)
  await openExampleShow(user)
  const card = await screen.findByRole('button', { name: /Continue listening.*42.*15:30 of 45:00/ })
  expect(document.documentElement.dataset.theme).toBe(theme)
  expect(native.audio.loaded).toBeNull()
  expect(native.audio.queue.map(q => q.episode.id)).toEqual([id44, id43])
  await user.click(card)
  expect(native.audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, sequenceNext: next.title })
})

it('replays an offline restart against a later clear without letting the old player revive it', async () => {
  const phone = await launch()
  const { user, data, device, audio, other, podcast, id42, id43, id44 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => {
    data.disconnect()
    device.goOffline()
    audio.pauseByItself(930)
  })
  const fresh = reopen(phone)
  await openExampleShow(user)
  expect(await screen.findByRole('button', { name: /Continue listening.*15:30/ })).toBeVisible()
  const later = { podcastId: podcast, episodeId: id42, position: 25, state: 'cleared' as const, changedAt: new Date().toISOString() }
  await other.saveSequence(later)
  await act(async () => {
    data.reconnect()
    device.goOnline()
  })
  await waitFor(() => expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull())
  expect(fresh.loaded).toMatchObject({ episode: { id: id42 }, position: 930, status: 'paused', stopsAfterCurrent: true })
  await act(async () => {
    fresh.useControl('play')
    fresh.playTo(2699, 2700)
    fresh.playToEnd()
  })
  expect(fresh.loaded).toMatchObject({ episode: { id: id42 }, status: 'paused' })
  expect(fresh.queue.map(q => q.episode.id)).toEqual([id44, id43])
  await expect(other.saveSequence({ ...later, changedAt: '2020-01-01T00:00:00.000Z' })).resolves.toEqual(later)
})

it('sends offline decisions oldest first and retries a lost answer without losing the replacement', async () => {
  const phone = await launch()
  const { user, data, device, audio, id42, id43 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => {
    data.disconnect()
    device.goOffline()
    audio.pauseByItself(930)
    audio.useControl('next')
    audio.pauseByItself(30)
  })
  const sent: string[] = []
  const save = data.saveSequence
  let lost = true
  data.saveSequence = async change => {
    sent.push(change.episodeId)
    const answer = await save(change)
    if (lost) throw new Error('Lost response')
    return answer
  }
  const fresh = reopen(phone)
  await openExampleShow(user)
  await act(async () => {
    data.reconnect()
    device.goOnline()
  })
  expect(sent.length).toBeGreaterThan(0)
  expect(new Set(sent)).toEqual(new Set([id42]))
  expect(fresh.loaded).toMatchObject({ episode: { id: id43 }, position: 30, status: 'paused' })
  lost = false
  await act(async () => { device.goOffline(); device.goOnline() })
  await waitFor(() => expect(sent.slice(-2)).toEqual([id42, id43]))
  expect(await screen.findByRole('button', { name: /Continue listening.*43.*0:30/ })).toBeVisible()
  const answered = sent.length
  await act(async () => { device.goOffline(); device.goOnline() })
  expect(sent).toHaveLength(answered)
})

it('refreshes a replacement missed while asleep, then follows a live rewind and ignores an older reading', async () => {
  const phone = await launch()
  const { user, audio, data, id43, podcast, other } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  data.sleep()
  await setIphoneVisibility(phone, 'hidden')
  const replacement = {
    podcastId: podcast, episodeId: id43, position: 120, state: 'playing' as const, changedAt: new Date().toISOString(),
  }
  await other.saveSequence(replacement)
  data.wake()
  await setIphoneVisibility(phone, 'visible')
  expect(await screen.findByRole('button', { name: /Continue listening.*43.*2:00/ })).toBeVisible()
  const rewind = { ...replacement, position: 15, changedAt: new Date(Date.parse(replacement.changedAt) + 1).toISOString() }
  await act(async () => { await other.saveSequence(rewind); await other.saveSequence(replacement) })
  expect(audio.loaded?.status).toBe('paused')
  await user.click(await screen.findByRole('button', { name: /Continue listening.*43.*0:15/ }))
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 15, sequenceNext: last.title })
})

it.each(['dark', 'light'])('restores a synced boundary on another %s phone and clears the first new release', async theme => {
  const phone = await finish50(theme)
  phone.native.endPage()
  phone.unmount()
  const { user, data, other, podcast } = phone
  data.ingest(podcast, [release(53), release(51), release(52)])
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  device.library(owner).set('theme', theme)
  render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data: other, device, native })} />)
  await openExampleShow(user)
  expect(await screen.findByRole('button', { name: /Continue listening.*51.*New episode.*0:00/ })).toBeVisible()
  expect(native.audio.loaded).toBeNull()
  const dialog = await askToClear(user)
  expect(dialog).toHaveAccessibleDescription('This removes your saved place in The Example Show. Your listening history and queue will stay the same.')
  await user.click(within(dialog).getByRole('button', { name: 'Clear sequential playback' }))
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  await expect(data.saveSequence({
    podcastId: podcast, episodeId: phone.id50, position: 0, state: 'playing', changedAt: '2020-01-01T00:00:00.000Z',
  })).resolves.toMatchObject({ state: 'cleared', episodeId: phone.id50, position: 2280 })
})

it('can resume a remote checkpoint even when there is no space for another cached order', async () => {
  const { device, other, id43, podcast, audio, user } = await launch()
  device.storage.full = true
  await act(async () => {
    await other.saveSequence({
      podcastId: podcast, episodeId: id43, position: 90, state: 'playing', changedAt: new Date().toISOString(),
    })
  })
  await user.click(await screen.findByRole('button', { name: /Continue listening.*43.*1:30/ }))
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 90, sequenceNext: last.title })
})

it('starts a fresh sequence after following the same feed again under its stable ID', async () => {
  const { user, data, audio, podcast, other } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  await user.click(screen.getByRole('button', { name: 'Show details' }))
  await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
  const dialog = screen.getByRole('alertdialog', { name: `Unsubscribe from ${show.title}?` })
  await user.click(within(dialog).getByRole('button', { name: 'Unsubscribe' }))
  const [episodeId] = await act(async () => {
    data.seedPodcast('https://feeds.example.com/show.xml', { ...show, id: podcast })
    return data.ingest(podcast, [start])
  })
  await openExampleShow(user)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(35))
  await expect(other.saveSequence({
    podcastId: podcast, episodeId, position: 0, state: 'playing', changedAt: '2020-01-01T00:00:00.000Z',
  })).resolves.toMatchObject({ position: 35 })
})

it('cancels a waiting load when another phone clears the sequence', async () => {
  const { user, audio, other, podcast, id42 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  expect(audio.loaded?.status).toBe('waiting')
  await act(async () => {
    await other.saveSequence({
      podcastId: podcast, episodeId: id42, position: 0, state: 'cleared', changedAt: new Date(Date.now() + 1000).toISOString(),
    })
  })
  expect(audio.loaded).toMatchObject({ status: 'paused', stopsAfterCurrent: true })
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
})

it('does not rewind the native sequence from a stale Continue card while journal reads are delayed', async () => {
  const { user, native, audio, id43 } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  const card = await screen.findByRole('button', { name: /Continue listening.*15:30/ })
  native.changes.holdReads()
  await act(async () => audio.useControl('next'))
  await user.click(card)
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 0, sequenceNext: last.title })
  await act(async () => native.changes.releaseReads())
  expect(native.changes.stored.findLast(c => c.kind === 'sequence')?.episodeId).toBe(id43)
})

it('rejects a delayed start even when a locked Next never reached JavaScript', async () => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  let release = () => {}
  let delay = false
  data.episodeArchive = async id => {
    if (delay) await new Promise<void>(resolve => { release = resolve })
    return archive(id)
  }
  const phone = await launch('dark', data)
  const { user, audio, id43 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  delay = true
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await setIphoneVisibility(phone, 'hidden')
  audio.useControl('next')
  await act(async () => release())
  await setIphoneVisibility(phone, 'visible')
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, sequenceNext: last.title })
})

it.each(['playing', 'cleared'] as const)('abandons a confirmed start on a newer remote %s decision without changing loaded ID', async state => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  let release = () => {}
  let delay = false
  data.episodeArchive = async id => {
    if (delay) await new Promise<void>(resolve => { release = resolve })
    return archive(id)
  }
  const { user, audio, other, podcast, id42, id44 } = await launch('dark', data)
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.playTo(930))
  delay = true
  await chooseAction(user, episodeRow(next.title), 'Play from here')
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Play from here' }))
  await act(async () => {
    await other.saveSequence({ podcastId: podcast, episodeId: id44, position: 10, state, changedAt: new Date().toISOString() })
  })
  await act(async () => release())
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 930, stopsAfterCurrent: true })
  expect(screen.queryByText('Finding episodes…')).toBeNull()
})

it.each([false, true])('drops the old sequence on remote re-follow, missed unsubscribe = %s', async missed => {
  const { user, data, native, other, podcast, audio, device } = await launch()
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  expect(await screen.findByRole('button', { name: /Continue listening.*15:30/ })).toBeVisible()
  if (missed) data.sleep()
  await act(async () => other.unsubscribe(podcast))
  await act(async () => {
    data.seedPodcast('https://feeds.example.com/show.xml', { ...show, id: podcast, sourceRequestId: 'second' })
    data.ingest(podcast, [start])
  })
  if (missed) {
    data.wake()
    await setIphoneVisibility({ native }, 'visible')
  }
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(native.changes.stored.some(c => c.podcastId === podcast)).toBe(false)
  expect(device.library(owner).get('episodeOrder:' + podcast)).toBeNull()
  expect(audio.loaded).toBeNull()
})

it('keeps Continue, Clear and Retry available while a fresh phone cannot read the archive', async () => {
  const { user, audio, other, data, podcast, id43 } = await launch()
  data.breakFeedOf(podcast)
  await act(async () => {
    await other.saveSequence({
      podcastId: podcast, episodeId: id43, position: 90, state: 'playing', changedAt: new Date().toISOString(),
    })
  })
  expect(await screen.findByRole('button', { name: /Continue listening.*43.*1:30/ })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Sequence options' }))
  expect(screen.getByRole('button', { name: 'Clear sequential playback' })).toBeVisible()
  await user.keyboard('{Escape}')
  expect(audio.loaded).toBeNull()
  data.repairFeedOf(podcast)
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await user.click(await screen.findByRole('button', { name: /Continue listening.*43.*1:30/ }))
  expect(audio.loaded).toMatchObject({ episode: { id: id43 }, position: 90, sequenceNext: last.title })
})

it('never assigns an offline checkpoint to a new subscription after losing the library cache', async () => {
  const phone = await launch()
  const { user, native, audio, data, other, podcast, device, id42 } = phone
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => {
    device.goOffline()
    data.disconnect()
    audio.pauseByItself(930)
  })
  const fresh = native.endApp()
  phone.unmount()
  const storage = device.library(owner)
  storage.remove('copy:podcasts')
  await other.unsubscribe(podcast)
  data.seedPodcast('https://feeds.example.com/show.xml', { ...show, id: podcast, sourceRequestId: 'second' })
  data.ingest(podcast, [{ ...start, id: id42 }])
  device.goOnline()
  render(<App services={fakeIphoneServices({ data: other, device, native: fresh, auth: fakeAuth(owner) })} />)
  await openExampleShow(user)
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
  expect(fresh.audio.loaded).toBeNull()
  expect(fresh.changes.stored.some(c => c.kind === 'sequence')).toBe(false)
})

it('cancels a pending replacement if another device clears the inactive show', async () => {
  const data = fakeDataApi()
  const archive = data.episodeArchive
  let release = () => {}
  let delay = false
  data.episodeArchive = async id => {
    if (delay) await new Promise<void>(resolve => { release = resolve })
    return archive(id)
  }
  const { user, audio, other, podcast, id42 } = await launch('dark', data)
  await chooseAction(user, episodeRow(start.title), 'Play from here')
  await act(async () => audio.pauseByItself(930))
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: plays(start.title) }))
  delay = true
  await chooseAction(user, episodeRow(next.title), 'Play from here')
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Play from here' }))
  await act(async () => {
    await other.saveSequence({ podcastId: podcast, episodeId: id42, position: 930, state: 'cleared', changedAt: new Date().toISOString() })
  })
  await act(async () => release())
  expect(audio.loaded?.episode?.id).toBe(id42)
  expect(audio.loaded?.sequenceNext).toBeUndefined()
  expect(screen.queryByRole('button', { name: /Continue listening/ })).toBeNull()
})
