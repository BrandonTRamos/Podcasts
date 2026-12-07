import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import type { Chapter } from './services'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { loadLength, playTo } from './test/nativePlayback'
import { openLibrary } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show', author: 'Example Media', artworkUrl: 'https://cdn.example.com/show/artwork.jpg' }
const episode = {
  title: 'Episode 12: Open Podcasts',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 3600,
  enclosureUrl: 'https://media.example.com/show/ep12.mp3',
}

const coldOpen = 'https://cdn.example.com/chapters/cold-open.jpg'
const interview = 'https://cdn.example.com/chapters/interview.png'

/** Three chapters: the first with a picture and a link, the second with neither, the third with a picture. */
const chapters: Chapter[] = [
  { start: 0, title: 'Cold open', picture: coldOpen, link: 'https://example.org/story?id=1' },
  { start: 90, title: 'The news' },
  { start: 1500, title: 'Interview', picture: interview },
]

/**
 * Signs in to a library holding one episode with these published chapters,
 * plays it and opens now playing, where the file's length arrives and the
 * chapters show.
 */
async function play(publishedChapters: Chapter[], { device = new FakeDevice() }: { device?: FakeDevice } = {}) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(podcastId, [{ ...episode, publishedChapters }])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await user.click(await screen.findByRole('button', { name: episode.title }))
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(episode.title) }))
  await loadLength(native, 3600)
  await screen.findByRole('button', { name: /^Chapter 1 of/ })
  return { native, device, user }
}

function miniPlayer() {
  return screen.getByRole('region', { name: 'Mini player' })
}

/** The artwork in now playing. */
function cover() {
  return document.querySelector('.now-playing-cover img')
}

async function openList(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /Show all chapters$/ }))
  return screen.getByRole('dialog', { name: 'Chapters' })
}

/** The row in the list for the chapter with this title. */
function row(list: HTMLElement, title: string) {
  return within(list).getByRole('button', { name: new RegExp(`^${title},`) }).closest('li') as HTMLElement
}

describe('a chapter’s link and picture in the list of chapters', () => {
  it('show in its row: the link beside the chapter’s button, opening apart from the app, the picture small', async () => {
    const { user } = await play(chapters)

    const list = await openList(user)
    const first = row(list, 'Cold open')
    const link = within(first).getByRole('link', { name: /example\.org/ })
    expect(link).toHaveAttribute('href', 'https://example.org/story?id=1')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link.closest('button')).toBeNull()

    const picture = first.querySelector('img')
    expect(picture).toHaveAttribute('src', coldOpen)
    expect(picture).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(picture).toHaveAttribute('alt', '')
  })

  it('are missing from a chapter without them', async () => {
    const { user } = await play(chapters)

    const second = row(await openList(user), 'The news')

    expect(within(second).queryByRole('link')).not.toBeInTheDocument()
    expect(second.querySelector('img')).toBeNull()
  })

  it('lose a picture that fails to load, and nothing else in the row', async () => {
    const { user } = await play(chapters)
    const list = await openList(user)
    const first = row(list, 'Cold open')
    const button = within(first).getByRole('button')
    const name = button.getAttribute('aria-label')
    const text = button.textContent

    fireEvent.error(first.querySelector('img') as HTMLImageElement)

    expect(first.querySelector('img')).toBeNull()
    expect(within(first).getByRole('button')).toHaveAttribute('aria-label', name)
    expect(within(first).getByRole('button')).toHaveTextContent(text as string)
    expect(within(first).getByRole('link', { name: /example\.org/ })).toBeInTheDocument()
  })

  it('ask for an http picture over https', async () => {
    const { user } = await play([
      { start: 0, title: 'Cold open', picture: 'http://cdn.example.com/chapters/cold-open.jpg' },
      { start: 90, title: 'The news' },
    ])

    const first = row(await openList(user), 'Cold open')

    expect(first.querySelector('img')).toHaveAttribute('src', 'https://cdn.example.com/chapters/cold-open.jpg')
  })
})

describe('a hostile chapter link or picture', () => {
  const hostile: Chapter[] = [
    { start: 0, title: 'Cold open', picture: 'javascript:alert(1)', link: 'javascript:alert(document.cookie)' },
    { start: 90, title: 'The news', picture: 'data:image/svg+xml,<svg onload="alert(1)"/>', link: 'data:text/html,<script>alert(1)</script>' },
    { start: 200, title: 'Mail', picture: '/settings', link: 'mailto:someone@example.com' },
    { start: 300, title: 'Relative', picture: '//evil.example.com/x.png', link: '/settings' },
  ]

  it('never reaches the page, even when the data API gives one', async () => {
    const { user } = await play(hostile)

    const list = await openList(user)

    expect(within(list).queryAllByRole('link')).toHaveLength(0)
    expect(list.querySelectorAll('img')).toHaveLength(0)
    expect(cover()).toHaveAttribute('src', show.artworkUrl)
    expect(document.body.innerHTML).not.toMatch(/javascript:|data:|mailto:|evil\.example/)
  })
})

describe('now playing’s artwork, with chapter pictures', () => {
  it('is the playing chapter’s picture, fetched with no referrer', async () => {
    await play(chapters)

    expect(cover()).toHaveAttribute('src', coldOpen)
    expect(cover()).toHaveAttribute('referrerpolicy', 'no-referrer')
  })

  it('is the podcast’s for a chapter without one, the picture before not carrying over, and the next chapter’s after', async () => {
    const { native } = await play(chapters)

    await playTo(native, 100)
    expect(cover()).toHaveAttribute('src', show.artworkUrl)

    await playTo(native, 1600)
    expect(cover()).toHaveAttribute('src', interview)
  })

  it('is the podcast’s when the picture fails to load', async () => {
    await play(chapters)

    fireEvent.error(cover() as HTMLImageElement)

    expect(cover()).toHaveAttribute('src', show.artworkUrl)
  })

  it('is the podcast’s while the device is offline, and the picture again once back online', async () => {
    const { device } = await play(chapters)

    act(() => device.goOffline())
    expect(cover()).toHaveAttribute('src', show.artworkUrl)

    act(() => device.goOnline())
    expect(cover()).toHaveAttribute('src', coldOpen)
  })

  it('is the podcast’s for chapters with no pictures, as before', async () => {
    await play([
      { start: 0, title: 'Cold open' },
      { start: 90, title: 'The news' },
    ])

    expect(cover()).toHaveAttribute('src', show.artworkUrl)
  })

  it('leaves the mini player and the lock screen with the podcast’s', async () => {
    const { native, user } = await play(chapters)
    expect(cover()).toHaveAttribute('src', coldOpen)

    // The lock screen shows the artwork that native code was given with the episode.
    expect(native.audio.loaded?.episode.artworkUrl).toBe(show.artworkUrl)
    await user.click(screen.getByRole('button', { name: 'Close now playing' }))
    expect(miniPlayer().querySelector('img')).toHaveAttribute('src', show.artworkUrl)
  })
})
