import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { first, owner, second, show, third } from './test/shows'
import { chooseAction, episodeRow, miniPlayer, openActions, openExampleShow, saveOn, setIphoneVisibility } from './test/ui'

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
  render(<App services={services} />)
  const user = userEvent.setup()
  await openExampleShow(user)
  return { user, data, other, podcast, id42, id43, id44, native, audio: native.audio }
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

it('offers Play from here first and restarts even the loaded episode without dequeuing it', async () => {
  const { user, audio, other, podcast, id42 } = await launch()
  const row = episodeRow(start.title)
  await user.click(within(row).getByRole('button', { name: start.title }))
  expect(audio.loaded?.position).toBe(930)
  await saveOn(other, id42, podcast, { queueOrder: 3 })
  await openActions(user, row)
  const actions = within(row).getByRole('group', { name: 'More actions' })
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
  await user.click(screen.getByRole('checkbox', { name: 'Unplayed only' }))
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
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: start.title }))
  expect(audio.loaded).toMatchObject({ episode: { id: id42 }, position: 65 })
  await act(async () => audio.useControl('next'))
  expect(audio.loaded?.episode?.id).toBe(id44)
  expect(audio.queue).toHaveLength(0)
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
  const row = within(list).getAllByRole('listitem').find((li) => within(li).queryByText(start.title))!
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
  await user.click(within(episodeRow(start.title)).getByRole('button', { name: start.title }))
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
