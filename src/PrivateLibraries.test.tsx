/// <reference types="node" />
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { fakeHttp, feedWithEpisodes } from '../amplify/test/fakes'
import { feedHandlers, firstListener } from '../amplify/test/feedHandlers'
import { App } from './App'
import { type DataApi } from './services'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { openLibrary, plays } from './test/ui'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('counts a retried OPML import as added in a new library, leaving the first listener’s shows private', async () => {
  const shared = 'https://feeds.example.com/shared'
  const paid = 'https://feeds.example.com/paid?token=fixture'
  fakeHttp({ [shared]: feedWithEpisodes(1), [paid]: feedWithEpisodes(1).replace('Long Show', 'Private Show') })
  const api = feedHandlers()
  const second = '00000000-0000-4000-8000-000000000002'
  await api.subscribeAndIngest(shared, firstListener)
  await api.subscribeAndIngest(paid, firstListener)

  // Separate phones, one backend. Deliver the handler's actual results through
  // the fake phone's list and request observers.
  async function launch(sub: string, email: string) {
    localStorage.clear()
    const auth = fakeAuth({ email, password: 'example' })
    await auth.signIn(email, 'example')
    const phone = fakeDataApi()
    for (const podcast of await api.data.store.listPodcasts(sub)) phone.seedPodcast(podcast.feedUrl, podcast)
    const data: DataApi = {
      ...phone,
      subscribeToFeed: (url) => api.subscribe(url, sub),
      observeSubscribeRequest(id, observer) {
        const deliver = () => {
          const request = api.data.request(id)!
          if (request.listenerId !== sub || !request.podcastId) return observer.error()
          const podcast = api.data.podcast(request.podcastId)!
          phone.seedPodcast(podcast.feedUrl, podcast)
          if (request.status === 'subscribed' || request.status === 'alreadySubscribed') {
            observer.next({ status: request.status, podcastId: request.podcastId })
          }
        }
        observers.add(deliver)
        return () => void observers.delete(deliver)
      },
    }
    const { unmount } = render(<App services={fakeIphoneServices({ auth, data })} />)
    const user = userEvent.setup()
    await openLibrary(user)
    return { user, unmount }
  }

  const observers = new Set<() => void>()
  const { user, unmount } = await launch(second, 'second@example.com')
  expect(await screen.findByText('No podcasts yet.')).toBeVisible()
  const xml = `<opml><body><outline type="rss" xmlUrl="${shared}" /></body></opml>`
  await user.upload(screen.getByLabelText('Import OPML file'), new File([xml], 'shows.opml'))
  await screen.findByRole('status', { name: 'OPML import' })
  const event = api.data.takeStreamEvent()
  // Losing the first outcome write after creating a podcast causes stream redelivery.
  vi.spyOn(api.data.store, 'settleSubscribeRequest').mockRejectedValueOnce(new Error('Offline'))
  await expect(api.ingest(event)).rejects.toThrow()
  await api.ingest(event)
  act(() => observers.forEach((deliver) => deliver()))
  expect(await screen.findByText(/Import finished: 1 added, 0 already/)).toBeVisible()
  expect(await screen.findByText('Long Show')).toBeVisible()
  expect(screen.queryByText('Private Show')).toBeNull()
  unmount()

  await launch(firstListener, 'first@example.com')
  expect(await screen.findByText('Long Show')).toBeVisible()
  expect(await screen.findByText('Private Show')).toBeVisible()
})

it('keeps separate queues and resumes the surviving subscription after a rewind, late replay and unsubscribe', async () => {
  const feed = 'https://feeds.example.com/shared'
  fakeHttp({ [feed]: feedWithEpisodes(2) })
  const api = feedHandlers()
  const early = '2026-11-14T08:00:00.000Z'
  const late = '2026-11-14T09:00:00.000Z'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(early))
  async function follow(sub: string, positionSeconds: number, queueOrder: number) {
    const { podcastId } = await api.subscribeAndIngest(feed, sub)
    const [latest, older] = api.data.episodesOf(podcastId!)
    const target = { podcastId: podcastId!, episodeId: latest.id }
    await api.saveEpisodeState({ ...target, positionSeconds, queueOrder, changedAt: early }, sub)
    await api.saveEpisodeState({
      podcastId: podcastId!, episodeId: older.id, queueOrder: 3 - queueOrder, changedAt: early, played: queueOrder === 2,
    }, sub)
    return { sub, target, native: new FakeNativeBridge() }
  }
  const first = await follow(firstListener, 120, 1)
  const second = await follow('00000000-0000-4000-8000-000000000002', 300, 2)

  // Each launch reads a fresh copy through the phone's list observers.
  async function launch({ sub, native }: typeof first) {
    localStorage.clear()
    const email = sub === firstListener ? 'one@example.com' : 'two@example.com'
    const auth = fakeAuth({ email, password: 'example' })
    await auth.signIn(email, 'example')
    const phone = fakeDataApi()
    for (const podcast of await api.data.store.listPodcasts(sub)) {
      phone.seedPodcast(feed, podcast)
      phone.ingest(podcast.id, api.data.episodesOf(podcast.id))
    }
    for (const state of api.data.episodeStates().filter((row) => row.listenerId === sub)) {
      phone.seedEpisodeState({ ...state, episodeId: state.id })
    }
    const data: DataApi = {
      ...phone,
      async saveEpisodeState(episodeId, podcastId, change, changedAt) {
        const saved = await api.saveEpisodeState({ episodeId, podcastId, ...change, changedAt }, sub)
        return phone.saveEpisodeState(episodeId, podcastId, saved, saved.changedAt!)
      },
      async unsubscribe(podcastId) {
        await api.unsubscribe(podcastId, sub)
        await phone.unsubscribe(podcastId)
      },
    }
    const { unmount } = render(<App services={fakeIphoneServices({ auth, data, native })} />)
    const user = userEvent.setup()
    await openLibrary(user)
    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    const progress = await screen.findByRole('list', { name: 'In progress' })
    expect(within(progress).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Episode 2'])
    await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
    await user.click(await screen.findByRole('button', { name: /Long Show/ }))
    await screen.findByRole('list', { name: 'Episodes' })
    return { user, unmount }
  }

  const queued = (phone: typeof first) => phone.native.audio.queue.map(({ episode, position }) => [episode.title, position])
  const secondApp = await launch(second)
  await waitFor(() => expect(queued(second)).toEqual([['Episode 1', 0], ['Episode 2', 300]]))
  await secondApp.user.click(screen.getByRole('button', { name: 'Add Episode 2' }))
  await secondApp.user.click(screen.getByRole('tab', { name: 'Recently Added' }))
  expect(await screen.findByRole('list', { name: 'Recently added' })).toHaveTextContent('Episode 2')
  secondApp.unmount()
  second.native = second.native.endApp()
  await api.saveEpisodeState({ ...second.target, positionSeconds: 45, changedAt: late }, second.sub)
  await api.saveEpisodeState({ ...second.target, played: true, positionSeconds: 900, changedAt: early }, second.sub)

  const { user, unmount } = await launch(first)
  await waitFor(() => expect(queued(first)).toEqual([['Episode 2', 120], ['Episode 1', 0]]))
  await user.click(screen.getByRole('tab', { name: 'Recently Added' }))
  expect(await screen.findByText(/Nothing recently added/)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Show details' }))
  await user.click(screen.getByRole('button', { name: 'Unsubscribe' }))
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unsubscribe' }))
  expect(await screen.findByText('No podcasts yet.')).toBeVisible()
  unmount()

  const again = await launch(second)
  await waitFor(() => expect(queued(second)).toEqual([['Episode 1', 0], ['Episode 2', 45]]))
  await again.user.click(screen.getByRole('tab', { name: 'Recently Added' }))
  const recent = await screen.findByRole('list', { name: 'Recently added' })
  await again.user.click(within(recent).getByRole('button', { name: plays('Episode 2') }))
  await waitFor(() => expect(second.native.audio.loaded).toMatchObject({ episode: { title: 'Episode 2' }, position: 45 }))
}, 15_000)
