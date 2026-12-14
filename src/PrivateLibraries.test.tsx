/// <reference types="node" />
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { fakeHttp, feedWithEpisodes } from '../amplify/test/fakes'
import { feedHandlers, firstListener } from '../amplify/test/feedHandlers'
import { App } from './App'
import { type DataApi } from './services'
import { fakeAuth, fakeDataApi, fakeIphoneServices } from './test/fakes'
import { openLibrary } from './test/ui'

afterEach(() => vi.unstubAllGlobals())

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
