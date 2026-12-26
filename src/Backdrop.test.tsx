import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { App } from './App'
import type { Chapter } from './services'
import { book, bookRow, connectShelf, launch } from './test/books'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { loadLength, playTo } from './test/nativePlayback'
import { episode, owner, show } from './test/shows'
import { miniPlayer, openExampleShow, plays } from './test/ui'

const coldOpen = 'https://cdn.example.com/chapters/cold-open.jpg'

const chapters: Chapter[] = [
  { start: 0, title: 'Cold open', picture: coldOpen },
  { start: 90, title: 'The news' },
]

async function openShow({ artworkUrl = show.artworkUrl as string | null, publishedChapters = [] as Chapter[] } = {}) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', { ...show, artworkUrl })
  data.ingest(podcastId, [{ ...episode, publishedChapters }])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await openExampleShow(user)
  return { user, native, device }
}

async function openNowPlaying(options?: Parameters<typeof openShow>[0]) {
  const app = await openShow(options)
  await app.user.click(await screen.findByRole('button', { name: plays(episode.title) }))
  await app.user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(episode.title) }))
  await loadLength(app.native, 3600)
  return app
}

/** The picture behind the screen. */
const backdrop = () => document.querySelector<HTMLImageElement>('.backdrop img')

/** The picture in front of it, on Now Playing. */
const cover = () => document.querySelector<HTMLImageElement>('.now-playing-cover img')

it('puts a podcast’s cover behind its page, for the eye only', async () => {
  await openShow()

  expect(backdrop()).toHaveAttribute('src', show.artworkUrl)
  expect(backdrop()?.closest('[aria-hidden="true"]')).not.toBeNull()
})

it('leaves a podcast’s page plain when its cover fails to load', async () => {
  await openShow()
  const main = screen.getByRole('main')
  main.querySelectorAll('img').forEach((picture) => fireEvent.error(picture))

  // Nor is a broken picture left where the cover was.
  expect(main.querySelector('img')).toBeNull()
  expect(document.querySelector('.backdrop')).toBeNull()
  expect(screen.getByRole('heading', { level: 1, name: show.title })).toBeVisible()
})

it('leaves a podcast’s page plain when it has no cover', async () => {
  await openShow({ artworkUrl: null })

  expect(document.querySelector('.backdrop')).toBeNull()
})

it('follows the picture Now Playing shows, from a chapter’s to the podcast’s', async () => {
  const { native, device } = await openNowPlaying({ publishedChapters: chapters })
  await screen.findByRole('button', { name: /^Chapter 1 of/ })
  expect(backdrop()).toHaveAttribute('src', coldOpen)
  expect(backdrop()).toHaveAttribute('referrerpolicy', 'no-referrer')

  act(() => device.goOffline())
  expect(backdrop()).toHaveAttribute('src', show.artworkUrl)
  act(() => device.goOnline())
  expect(backdrop()).toHaveAttribute('src', coldOpen)

  await playTo(native, 100)
  expect(backdrop()).toHaveAttribute('src', show.artworkUrl)
})

it('goes back to the podcast’s cover when a chapter’s picture fails to load, then to a plain page when that fails too', async () => {
  await openNowPlaying({ publishedChapters: chapters })
  await screen.findByRole('button', { name: /^Chapter 1 of/ })

  fireEvent.error(cover()!)
  expect(backdrop()).toHaveAttribute('src', show.artworkUrl)

  fireEvent.error(backdrop()!)
  fireEvent.error(cover()!)
  expect(document.querySelector('.now-playing img')).toBeNull()
  expect(document.querySelector('.backdrop')).toBeNull()
  expect(screen.getByRole('button', { name: 'Pause' })).toBeEnabled()
})

it('has an audiobook’s cover behind it, and nothing once that fails to load', async () => {
  const app = await launch()
  await connectShelf(app, [book])
  await app.user.click(within(bookRow('Windward')).getByRole('button', { name: /^Windward/ }))
  expect(await screen.findByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  expect(backdrop()).toHaveAttribute('src', book.cover)

  fireEvent.error(backdrop()!)
  expect(document.querySelector('.backdrop')).toBeNull()
})
