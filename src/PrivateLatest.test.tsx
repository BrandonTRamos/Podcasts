import { act, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { App } from './App'
import { amplifyServices } from './amplifyServices'
import { fakeDataApi, fakeIphoneServices } from './test/fakes'
import { episode } from './test/shows'

const { getCurrentUser, generateClient } = vi.hoisted(() => ({ getCurrentUser: vi.fn(), generateClient: vi.fn() }))
vi.mock('aws-amplify/auth', () => ({ getCurrentUser }))
vi.mock('aws-amplify/data', () => ({ generateClient }))

const first = '00000000-0000-4000-8000-000000000001'
const second = '00000000-0000-4000-8000-000000000002'

it('fills Latest from the signed-in library across short pages and merges live releases at the 50-episode cutoff', async () => {
  for (const userId of [first, second]) {
    getCurrentUser.mockResolvedValue({ userId, username: 'listener@example.com' })
    const data = fakeDataApi()
    const shared = data.seedPodcast('https://example.com/shared', { title: 'Shared' })
    const solo = userId === first ? 'News' : 'Music'
    const exclusive = data.seedPodcast('https://example.com/' + solo, { title: solo })
    const release = (number: number) => ({
      ...episode,
      id: 'release-' + number,
      podcastId: number % 2 ? shared : exclusive,
      title: (number % 2 ? 'Shared ' : solo + ' ') + number,
      publishedAt: new Date(Date.UTC(userId === first ? 2020 : 2026, 0, number)).toISOString(),
    })
    const rows = Array.from({ length: 60 }, (_, i) => release(60 - i))
    type Release = ReturnType<typeof release>
    let publish!: (item: Release | null) => void
    const stream = () => ({ subscribe: () => ({ unsubscribe() {} }) })
    generateClient.mockReturnValue({
      models: { Episode: {
        onCreate: () => ({ subscribe(observer: { next: typeof publish }) {
          publish = observer.next
          return { unsubscribe() {} }
        } }),
        onUpdate: stream,
        onDelete: stream,
        async listEpisodesByDate({ listing }: { listing: string }, options: {
          sortDirection: string; limit: number; nextToken?: string
        }) {
          // The API authorizes this sub only. Page size may be shorter than the requested limit.
          if (listing !== userId) return { data: [] }
          const sorted = options.sortDirection === 'DESC' ? rows : [...rows].reverse()
          const start = Number(options.nextToken ?? 0)
          const end = start + Math.min(19, options.limit)
          return { data: sorted.slice(start, end), nextToken: end < rows.length ? String(end) : null }
        },
      } },
    })
    const api = amplifyServices()
    data.observeLatestEpisodes = api.data.observeLatestEpisodes
    const app = render(<App services={fakeIphoneServices({ auth: api.auth, data })} />)
    const list = within(await screen.findByRole('list', { name: 'Latest episodes' }))
    const titles = () => list.getAllByRole('heading', { level: 3 }).map(item => item.textContent)
    const initial = titles()
    expect(initial).toHaveLength(50)
    expect(initial[0]).toBe(solo + ' 60')
    expect(initial.at(-1)).toBe('Shared 11')
    act(() => publish(null))
    expect(titles()).toEqual(initial)
    act(() => publish(release(61)))
    const updated = titles()
    expect(updated).toHaveLength(50)
    expect(updated[0]).toBe('Shared 61')
    expect(updated.at(-1)).toBe(solo + ' 12')
    app.unmount()
  }
})
