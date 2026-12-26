import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { first, owner, second, show } from './test/shows'
import { chooseAction, episodeRow, openExampleShow, openShowNotes, saveOn } from './test/ui'

/** 45 minutes long, started and then played on its own. */
const started = { ...first, title: '42 · The Last Transmission' }
/** Of no known length. */
const unmeasured = { ...second, title: '43 · Into the White', durationSeconds: null }

async function openShow() {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', { ...show, author: 'Mara Quill' })
  const [startedId] = data.ingest(podcastId, [started, unmeasured])
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth: await signedIn(), data, native, device: new FakeDevice() })} />)
  const user = userEvent.setup()
  await openExampleShow(user)
  return { user, data, podcastId, startedId, audio: native.audio }
}

async function signedIn() {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  return auth
}

/** Plays an episode in order, then pauses it at `seconds`. */
async function leaveAt({ user, audio }: Awaited<ReturnType<typeof openShow>>, title: string, seconds: number) {
  await chooseAction(user, episodeRow(title), 'Play from here')
  await act(async () => audio.pauseByItself(seconds))
}

const continueButton = () => screen.findByRole('button', { name: /^Continue listening/ })

it('names the episode to continue and how much of it is left, and its place for VoiceOver', async () => {
  const app = await openShow()
  await leaveAt(app, started.title, 930)

  const button = await continueButton()
  expect(within(button).getByText(started.title)).toBeVisible()
  expect(within(button).getByText('30 min left')).toBeVisible()
  expect(button).toHaveAccessibleName(`Continue listening ${started.title} 15:30 of 45:00 · 30 min left`)

  await app.user.click(button)
  expect(app.audio.loaded).toMatchObject({ episode: { id: app.startedId }, position: 930, status: 'waiting' })
})

it('gives the timestamp to continue from when the episode’s length isn’t known', async () => {
  const app = await openShow()
  await leaveAt(app, unmeasured.title, 930)

  const button = await continueButton()
  expect(within(button).getByText('15:30')).toBeVisible()
  expect(button).not.toHaveTextContent('left')
})

it('has the menu in the top row only while there is a place to clear, and then moves the focus to the title', async () => {
  const app = await openShow()
  const topRow = within(screen.getByRole('button', { name: 'Back to library' }).closest('nav')!)
  expect(topRow.queryByRole('button', { name: 'Sequence options' })).toBeNull()

  await leaveAt(app, started.title, 930)
  await continueButton()
  await app.user.click(topRow.getByRole('button', { name: 'Sequence options' }))
  await app.user.click(topRow.getByRole('button', { name: 'Clear sequential playback' }))
  const question = screen.getByRole('alertdialog', { name: 'Clear sequential playback?' })
  await app.user.click(within(question).getByRole('button', { name: 'Clear sequential playback' }))

  await waitFor(() => expect(topRow.queryByRole('button', { name: 'Sequence options' })).toBeNull())
  expect(screen.queryByRole('button', { name: /^Continue listening/ })).toBeNull()
  expect(screen.getByRole('heading', { level: 1, name: show.title })).toHaveFocus()
})

const chip = (name: 'All' | 'Unplayed') => screen.getByRole('button', { name })
const searchButton = () => screen.getByRole('button', { name: 'Search episodes' })
const searchBox = () => screen.queryByRole('searchbox', { name: 'Search episodes' })
const titles = (list: string) =>
  within(screen.getByRole('list', { name: list })).getAllByRole('heading').map((heading) => heading.textContent)

it('filters both tabs to the unplayed, and back to all', async () => {
  const { user, data, podcastId, startedId } = await openShow()
  await user.click(screen.getByRole('button', { name: `Add ${started.title}` }))
  await user.click(screen.getByRole('button', { name: `Add ${unmeasured.title}` }))
  await saveOn(data.anotherDevice(), startedId, podcastId, { played: true, positionSeconds: 2700 })
  expect(chip('All')).toHaveAttribute('aria-pressed', 'true')
  expect(titles('Episodes')).toEqual([unmeasured.title, started.title])

  await user.click(chip('Unplayed'))
  expect(chip('Unplayed')).toHaveAttribute('aria-pressed', 'true')
  expect(titles('Episodes')).toEqual([unmeasured.title])

  await user.click(screen.getByRole('tab', { name: 'Recently Added' }))
  expect(chip('Unplayed')).toHaveAttribute('aria-pressed', 'true')
  expect(titles('Recently added')).toEqual([unmeasured.title])

  await user.click(chip('All'))
  expect(titles('Recently added')).toHaveLength(2)
})

it('opens the search in the filters’ place with the cursor in it, and closing it clears the words', async () => {
  const { user } = await openShow()
  expect(searchBox()).toBeNull()

  await user.click(searchButton())
  expect(searchBox()).toHaveFocus()
  expect(screen.queryByRole('button', { name: 'Unplayed' })).toBeNull()

  await user.keyboard('white')
  expect(titles('Episodes')).toEqual([unmeasured.title])
  await user.clear(searchBox()!)
  expect(searchBox()).toHaveFocus()
  await user.keyboard('white')

  await user.click(screen.getByRole('button', { name: 'Close search' }))
  expect(searchBox()).toBeNull()
  expect(searchButton()).toHaveFocus()
  expect(chip('All')).toBeVisible()
  expect(titles('Episodes')).toEqual([unmeasured.title, started.title])

  await user.click(searchButton())
  expect(searchBox()).toHaveValue('')
})

it('keeps the search open while it has words: past the other tab, and on coming back to the page', async () => {
  const { user } = await openShow()
  await user.click(searchButton())
  await user.keyboard('white')

  // Recently Added isn't searched: it has the filters.
  await user.click(screen.getByRole('tab', { name: 'Recently Added' }))
  expect(searchBox()).toBeNull()
  expect(chip('Unplayed')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Search episodes' })).toBeNull()
  await user.click(screen.getByRole('tab', { name: 'Episodes' }))
  expect(searchBox()).toHaveValue('white')

  await openShowNotes(user, episodeRow(unmeasured.title))
  await user.click(await screen.findByRole('button', { name: /Back to/ }))
  await screen.findByRole('list', { name: 'Episodes' })
  expect(searchBox()).toHaveValue('white')
  // No keyboard comes up over the list.
  expect(searchBox()).not.toHaveFocus()
  expect(titles('Episodes')).toEqual([unmeasured.title])

  // Taking out the last letter leaves the field to type in.
  await user.clear(searchBox()!)
  expect(searchBox()).toHaveFocus()
})

it('leaves an empty search behind on changing tab', async () => {
  const { user } = await openShow()
  await user.click(searchButton())
  await user.click(screen.getByRole('tab', { name: 'Recently Added' }))
  await user.click(screen.getByRole('tab', { name: 'Episodes' }))
  expect(searchBox()).toBeNull()
  expect(searchButton()).toBeVisible()
})
