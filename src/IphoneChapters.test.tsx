import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import type { Chapter } from './services'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { playTo as playOnTo } from './test/nativePlayback'
import { chooseAction, openLibrary, setIphoneVisibility } from './test/ui'

// Embedded chapters: those that native code reads from the loaded file, on the iPhone app.

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const show = { title: 'The Example Show' }
const first = {
  title: 'Episode 1: The Beginning',
  publishedAt: '2026-11-03T08:00:00.000Z',
  durationSeconds: 3600,
  enclosureUrl: 'https://media.example.com/show/ep1.m4a',
}

const second = {
  title: 'Episode 2: The Sequel',
  publishedAt: '2026-11-10T08:00:00.000Z',
  durationSeconds: 1800,
  enclosureUrl: 'https://media.example.com/show/ep2.mp3',
}

const embedded: Chapter[] = [
  { start: 0, title: 'Hello' },
  { start: 300, title: 'The middle' },
  { start: 2400, title: 'Goodbye' },
]

type User = ReturnType<typeof userEvent.setup>

type Ingested = Parameters<FakeDataApi['ingest']>[1][number]

async function renderShow(episodes: Ingested[] = [first, second], data = fakeDataApi()) {
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), episodes)
  await fakeAuth(owner).signIn(owner.email, owner.password)
  return { data, ...(await launch(data)) }
}

/** Launches the app, or loads its page again beside native code, and opens the show from the library. */
async function launch(data: FakeDataApi, native = new FakeNativeBridge(), device = new FakeDevice()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner, { device }), data, native, device })
  const { unmount } = render(<App services={services} />)
  const user = userEvent.setup()
  await openLibrary(user)
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
  return { native, audio: native.audio, device, user, unmount, log: services.device.playbackLog }
}

/** The episode's entry in the show's list. */
function row(title: string) {
  const item = screen.getAllByRole('listitem').find((li) => within(li).queryByRole('heading', { name: title }))
  if (!item) throw new Error(`No episode "${title}" in the list`)
  return item
}

async function tap(user: User, title: string) {
  await user.click(within(row(title)).getByRole('button', { name: title }))
}

/** Plays the first episode, which native code says is 3600 seconds long, and opens now playing. */
async function playFirst(app: Awaited<ReturnType<typeof renderShow>>) {
  await tap(app.user, first.title)
  await playOnTo(app, 10, 3600)
  await openNowPlaying(app.user)
}

const miniPlayer = () => screen.getByRole('region', { name: 'Mini player' })

async function openNowPlaying(user: User, title = first.title) {
  await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(title) }))
}

const chapterTitle = (name: string) => screen.findByRole('button', { name: `${name}. Show all chapters` })

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('embedded chapters in now playing', () => {
  it('show once native code has read them from the file', async () => {
    const app = await renderShow()
    await playFirst(app)
    expect(screen.queryByRole('button', { name: /Show all chapters/ })).not.toBeInTheDocument()

    act(() => app.audio.readChapters(embedded))

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
    await app.user.click(screen.getByRole('button', { name: 'Next chapter' }))
    expect(app.audio.loaded?.position).toBe(300)
  })
})

const noChapters = () => expect(screen.queryByRole('button', { name: /Show all chapters/ })).not.toBeInTheDocument()

describe('embedded chapters and the app’s comings and goings', () => {
  it('read while the app is in the background, show once it is back, though native code says nothing there', async () => {
    const app = await renderShow()
    await playFirst(app)
    await setIphoneVisibility(app, 'hidden')

    act(() => app.audio.readChapters(embedded))
    await setIphoneVisibility(app, 'visible')

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
  })

  it('show on a page loaded again beside native audio that has read them', async () => {
    const app = await renderShow()
    await playFirst(app)
    app.native.endPage()
    app.unmount()
    app.audio.readChapters(embedded)

    const next = await launch(app.data, app.native, app.device)
    await openNowPlaying(next.user)

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
  })

  it('go with their episode: the next one has none until its own are read', async () => {
    const app = await renderShow()
    await chooseAction(app.user, row(second.title), 'Add to queue')
    await playFirst(app)
    act(() => app.audio.readChapters(embedded))
    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()

    await act(async () => app.audio.playToEnd())
    await act(async () => app.audio.playTo(5, 1800))

    expect(await screen.findByRole('heading', { name: second.title })).toBeInTheDocument()
    noChapters()
    act(() => app.audio.readChapters([{ start: 0, title: 'Again' }, { start: 60, title: 'And again' }]))
    expect(await chapterTitle('Chapter 1 of 2: Again')).toBeInTheDocument()
  })

  it('show offline, for a downloaded episode', async () => {
    const app = await renderShow([{ ...first, showNotes: notes, publishedChapters: published }])
    await chooseAction(app.user, row(first.title), 'Download')
    act(() => app.native.downloads.finish(first.title))
    app.data.goOffline()
    app.device.goOffline()
    await playFirst(app)
    noChapters()

    act(() => app.audio.readChapters(embedded))

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
  })
})

const notes = '<ul><li>00:00 Notes intro</li><li>10:00 Notes middle</li><li>20:00 Notes end</li></ul>'
const published: Chapter[] = [
  { start: 0, title: 'Cold open' },
  { start: 90, title: 'The news' },
]

describe('which chapters are used on the iPhone app', () => {
  it('published chapters before embedded ones', async () => {
    const app = await renderShow([{ ...first, showNotes: notes, publishedChapters: published }])
    await playFirst(app)
    act(() => app.audio.readChapters(embedded))

    expect(await chapterTitle('Chapter 1 of 2: Cold open')).toBeInTheDocument()
  })

  it('embedded chapters until published ones arrive, which then take over', async () => {
    const data = fakeDataApi()
    data.holdPublishedChapters()
    const app = await renderShow([{ ...first, showNotes: notes, publishedChapters: published }], data)
    await playFirst(app)
    act(() => app.audio.readChapters(embedded))
    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()

    act(() => data.releasePublishedChapters())

    expect(await chapterTitle('Chapter 1 of 2: Cold open')).toBeInTheDocument()
  })

  it('embedded chapters when the published ones can’t be had', async () => {
    const data = fakeDataApi()
    data.failPublishedChapters()
    const app = await renderShow([{ ...first, showNotes: notes, publishedChapters: published }], data)
    await playFirst(app)
    act(() => app.audio.readChapters(embedded))

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
  })

  it('show-notes chapters until embedded ones are read, which then take over', async () => {
    const app = await renderShow([{ ...first, showNotes: notes }])
    await playFirst(app)
    expect(await chapterTitle('Chapter 1 of 3: Notes intro')).toBeInTheDocument()

    act(() => app.audio.readChapters(embedded))

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
  })

  it('embedded chapters at once, without waiting for the show notes or the published ones', async () => {
    const data = fakeDataApi()
    data.holdShowNotes()
    data.holdPublishedChapters()
    const app = await renderShow([{ ...first, showNotes: notes }], data)
    await playFirst(app)
    act(() => app.audio.readChapters(embedded))

    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
    await act(async () => {
      data.releaseShowNotes()
      data.releasePublishedChapters()
    })
    expect(await chapterTitle('Chapter 1 of 3: Hello')).toBeInTheDocument()
  })

  it('show-notes chapters when fewer than two embedded ones start inside the file', async () => {
    const app = await renderShow([{ ...first, showNotes: notes }])
    await playFirst(app)
    act(() => app.audio.readChapters([{ start: 0, title: 'Hello' }, { start: 3600, title: 'At the very end' }]))

    expect(await chapterTitle('Chapter 1 of 3: Notes intro')).toBeInTheDocument()
  })
})
