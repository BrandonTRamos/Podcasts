import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { fakeAuth, type FakeDataApi, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { owner, show } from './test/shows'
import { openShowNotes, setIphoneVisibility } from './test/ui'

// The days that Latest is grouped under.

const zone = process.env.TZ

beforeEach(() => {
  process.env.TZ = 'America/New_York'
  vi.useFakeTimers({ toFake: ['Date'] })
})

afterEach(() => {
  vi.useRealTimers()
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
  Reflect.deleteProperty(document, 'visibilityState')
})

const out = (title: string, publishedAt: string | null, durationSeconds = 3600) => ({ title, publishedAt, durationSeconds })

function backend(episodes: ReturnType<typeof out>[]) {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), episodes)
  return data
}

async function launch(now: string, data: FakeDataApi) {
  vi.setSystemTime(new Date(now))
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  await latest()
  return { native, user: userEvent.setup() }
}

const latest = () => screen.findByRole('list', { name: 'Latest episodes' })

const rowOf = (title: string) => screen.getByRole('heading', { level: 3, name: title }).closest('li')!

/** Each heading in Latest, with the titles in the list it names, in order. */
async function days() {
  const list = within(await latest())
  return list.getAllByRole('heading', { level: 2 }).map((heading) => {
    const day = within(list.getByRole('list', { name: heading.textContent! }))
    return [heading.textContent, ...day.getAllByRole('heading', { level: 3 }).map((title) => title.textContent)]
  })
}

const filter = (name: string) => within(screen.getByRole('group', { name: 'Quick filters' })).getByRole('button', { name })

describe('the days of Latest', () => {
  it('start and end at the listener’s midnight, and a future date is today', async () => {
    await launch('2026-12-21T09:00:00-05:00', backend([
      out('Next year', '2027-01-02T12:00:00-05:00'),
      out('Tonight', '2026-12-21T23:00:00-05:00'),
      out('First today', '2026-12-21T00:00:00-05:00'),
      out('Last yesterday', '2026-12-20T23:59:59-05:00'),
      out('First yesterday', '2026-12-20T00:00:00-05:00'),
      out('Two days ago', '2026-12-19T23:59:59-05:00'),
      out('Six days ago', '2026-12-15T00:00:00-05:00'),
      out('Seven days ago', '2026-12-14T23:59:59-05:00'),
      out('Last year', '2025-12-21T09:00:00-05:00'),
    ]))

    expect(screen.getByRole('heading', { level: 1, name: 'Latest' })).toBeInTheDocument()
    expect(await days()).toEqual([
      ['Today', 'Next year', 'Tonight', 'First today'],
      ['Yesterday', 'Last yesterday', 'First yesterday'],
      ['This week', 'Two days ago', 'Six days ago'],
      ['Earlier', 'Seven days ago', 'Last year'],
    ])
  })

  it('are calendar days where the clocks change too', async () => {
    // The clocks went back on November 1, a day of 25 hours.
    await launch('2026-11-02T00:30:00-05:00', backend([
      out('Today', '2026-11-02T00:00:00-05:00'),
      out('Late yesterday', '2026-11-01T23:59:00-05:00'),
      out('Early yesterday', '2026-11-01T00:00:00-04:00'),
      out('The day before', '2026-10-31T23:59:00-04:00'),
    ]))

    expect(await days()).toEqual([
      ['Today', 'Today'],
      ['Yesterday', 'Late yesterday', 'Early yesterday'],
      ['This week', 'The day before'],
    ])
  })

  it.each([
    ['America/New_York', [['Today', 'B'], ['Yesterday', 'A']]],
    ['Asia/Tokyo', [['Today', 'B', 'A']]],
    ['Pacific/Honolulu', [['Today', 'B', 'A']]],
    ['Europe/London', [['Today', 'B'], ['Yesterday', 'A']]],
  ])('follow the time zone %s', async (tz, expected) => {
    process.env.TZ = tz
    await launch('2026-12-21T09:30:00Z', backend([out('B', '2026-12-21T09:00:00Z'), out('A', '2026-12-20T16:00:00Z')]))

    expect(await days()).toEqual(expected)
  })

  it('put an episode with no date under Earlier, without moving the others', async () => {
    const data = backend([])
    const podcastId = data.podcastIdFor('https://feeds.example.com/show.xml')!
    const episode = (title: string, publishedAt: string | null) =>
      ({ id: title, podcastId, title, publishedAt, durationSeconds: 60, enclosureUrl: `https://media.example.com/${title}.mp3`, hasTranscript: false })
    // The backend leaves these out today.
    data.observeLatestEpisodes = (observer) => {
      queueMicrotask(() => observer.next([
        episode('Undated', null), episode('New', '2026-12-21T08:00:00-05:00'), episode('Old', '2026-11-01T08:00:00-05:00'),
      ]))
      return () => {}
    }
    await launch('2026-12-21T09:00:00-05:00', data)

    expect(await days()).toEqual([['Today', 'New'], ['Earlier', 'Undated', 'Old']])
    expect(rowOf('Undated').querySelector('time')).toBeNull()
  })

  it('give the date in place of their rows only under Today and Yesterday', async () => {
    await launch('2026-12-21T09:00:00-05:00', backend([
      out('A', '2026-12-21T08:00:00-05:00'),
      out('B', '2026-12-20T08:00:00-05:00'),
      out('C', '2026-12-18T08:00:00-05:00'),
      out('D', '2026-11-03T08:00:00-05:00'),
    ]))

    const lines = ['A', 'B', 'C', 'D'].map((title) => within(rowOf(title)).getByText(show.title).closest('p')!)
    expect(lines[0]).toHaveTextContent(/The Example Show$/)
    expect(lines[1]).toHaveTextContent(/The Example Show$/)
    expect(lines[2]).toHaveTextContent(/The Example Show · Dec 18$/)
    expect(lines[3]).toHaveTextContent(/The Example Show · Nov 3$/)
  })

  it('are right after midnight, once the app is back in the foreground', async () => {
    const app = await launch('2026-12-21T23:50:00-05:00', backend([
      out('Evening', '2026-12-21T20:00:00-05:00'),
      out('The day before', '2026-12-20T20:00:00-05:00'),
      out('Six days ago', '2026-12-15T20:00:00-05:00'),
    ]))
    expect(await days()).toEqual([['Today', 'Evening'], ['Yesterday', 'The day before'], ['This week', 'Six days ago']])

    await setIphoneVisibility(app, 'hidden')
    vi.setSystemTime(new Date('2026-12-22T00:10:00-05:00'))
    await setIphoneVisibility(app, 'visible')

    expect(await days()).toEqual([['Yesterday', 'Evening'], ['This week', 'The day before'], ['Earlier', 'Six days ago']])
    expect(rowOf('The day before')).toHaveTextContent('Dec 20')
  })

  it('refreshes historical dates even if both time zones have the same offset today', async () => {
    // London and Reykjavík agree in December but differ during British Summer Time.
    process.env.TZ = 'Europe/London'
    const app = await launch('2026-12-21T12:00:00Z', backend([out('Summer', '2026-07-14T23:30:00Z')]))
    expect(rowOf('Summer')).toHaveTextContent('Jul 15')

    await setIphoneVisibility(app, 'hidden')
    process.env.TZ = 'Atlantic/Reykjavik'
    await setIphoneVisibility(app, 'visible')
    expect(rowOf('Summer')).toHaveTextContent('Jul 14')
  })

  it('uses the same local calendar for headings and row dates after changing time zones', async () => {
    const app = await launch('2026-12-21T17:00:00Z', backend([
      out('Recent', '2026-12-20T01:00:00Z'),
      out('Older', '2026-12-18T01:00:00Z'),
    ]))
    expect(await days()).toEqual([['This week', 'Recent', 'Older']])
    expect(rowOf('Older')).toHaveTextContent('Dec 17')

    await setIphoneVisibility(app, 'hidden')
    process.env.TZ = 'Europe/London'
    await setIphoneVisibility(app, 'visible')

    expect(await days()).toEqual([['Yesterday', 'Recent'], ['This week', 'Older']])
    expect(rowOf('Older')).toHaveTextContent('Dec 18')
  })
})

describe('each filter of Latest', () => {
  async function launchFiltered() {
    const data = fakeDataApi()
    const favorite = data.seedPodcast('https://feeds.example.com/show.xml', { ...show, favoriteOrder: 1 })
    const other = data.seedPodcast('https://feeds.example.com/other.xml', { title: 'Another Show' })
    const [heard] = data.ingest(favorite, [
      out('Heard favorite', '2026-12-21T08:00:00-05:00'),
      out('Old favorite', '2026-11-03T08:00:00-05:00', 30 * 60),
    ])
    data.ingest(other, [out('Quick', '2026-12-20T08:00:00-05:00', 29 * 60), out('Long', '2026-12-18T08:00:00-05:00')])
    data.seedEpisodeState({ episodeId: heard, podcastId: favorite, positionSeconds: 0, played: true })
    return launch('2026-12-21T09:00:00-05:00', data)
  }

  it.each([
    ['All', [['Today', 'Heard favorite'], ['Yesterday', 'Quick'], ['This week', 'Long'], ['Earlier', 'Old favorite']]],
    ['Unplayed', [['Yesterday', 'Quick'], ['This week', 'Long'], ['Earlier', 'Old favorite']]],
    ['Favorites', [['Today', 'Heard favorite'], ['Earlier', 'Old favorite']]],
    ['Under 30 min', [['Yesterday', 'Quick']]],
  ])('%s keeps the days, and leaves out those with nothing in them', async (name, expected) => {
    const { user } = await launchFiltered()
    const chips = within(screen.getByRole('group', { name: 'Quick filters' })).getAllByRole('button')
    expect(chips.map((chip) => chip.textContent)).toEqual(['All', 'Unplayed', 'Favorites', 'Under 30 min'])

    await user.click(filter(name))

    expect(filter(name)).toHaveAttribute('aria-pressed', 'true')
    expect(await days()).toEqual(expected)
  })

  it('is still on after show notes', async () => {
    const { user } = await launchFiltered()
    await user.click(filter('Favorites'))
    await openShowNotes(user, rowOf('Old favorite'))
    await user.click(await screen.findByRole('button', { name: 'Back to Latest' }))

    expect(filter('Favorites')).toHaveAttribute('aria-pressed', 'true')
    expect(await days()).toEqual([['Today', 'Heard favorite'], ['Earlier', 'Old favorite']])
  })
})
