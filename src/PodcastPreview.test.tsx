import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { pull, setIphoneVisibility } from './test/ui'
import { owner, rome } from './test/shows'

const laughs = {
  title: 'Laughs',
  author: 'Jo Ker',
  artworkUrl: 'https://cdn.example.com/laughs.jpg',
  feedUrl: 'https://feeds.example.com/laughs.xml',
}
const cooking = {
  title: 'Cooking Hour',
  author: 'Chef',
  artworkUrl: null,
  feedUrl: 'https://feeds.example.com/cooking.xml',
}

async function renderSignedIn(data = fakeDataApi(), device = new FakeDevice()) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  render(<App services={fakeIphoneServices({ auth, data, device })} />)
  await screen.findByRole('navigation', { name: 'Sections' })
  return { data, device, user: userEvent.setup() }
}

async function openSearch(user: ReturnType<typeof userEvent.setup>) {
  if (screen.queryByRole('heading', { name: 'Search' })) return
  await user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Search' }))
  await screen.findByRole('heading', { name: 'Search' })
}

async function searchFor(user: ReturnType<typeof userEvent.setup>, term: string) {
  await openSearch(user)
  const input = screen.getByLabelText('Podcast name')
  await user.clear(input)
  await user.type(input, term)
  await user.click(within(screen.getByRole('search')).getByRole('button', { name: 'Search' }))
}

function resultCard(title: string) {
  const item = screen
    .getAllByRole('listitem')
    .find((li) => within(li).queryByRole('heading', { name: title }) !== null)
  if (!item) throw new Error(`No result titled ${title}`)
  return item
}

function chartButton(name: string) {
  return within(screen.getByRole('group', { name: 'Top shows by genre' })).getByRole('button', { name })
}

function searchTab() {
  return within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Search' })
}

afterEach(() => {
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('Search card navigation and preserved Search state', () => {
  it('opens a subscribed card into PodcastScreen with a Search back button, highlights Search, and preserves Search query and results on Back without re-fetching', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome, { genre: 'history' })
    data.listInDirectory(laughs, { genre: 'comedy' })
    data.seedPodcast(rome.feedUrl, { title: rome.title, author: rome.author })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await searchFor(user, 'rome')
    await screen.findByRole('list', { name: 'Search results' })
    const searchesBefore = data.searchRequests.length
    const chartsBefore = data.chartRequests.length

    const card = resultCard('The History of Rome')
    expect(within(card).queryByRole('button', { name: 'Open' })).not.toBeInTheDocument()
    expect(card).toHaveTextContent('Subscribed')
    expect(card.querySelector('button button')).toBeNull()

    // Tap the author area on the card body.
    await user.click(within(card).getByText('Mike Duncan'))

    expect(await screen.findByRole('heading', { level: 1, name: 'The History of Rome' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to Search' })).toHaveTextContent('Search')
    expect(searchTab()).toHaveAttribute('aria-current', 'page')

    await user.click(screen.getByRole('button', { name: 'Back to Search' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
    expect(screen.getByLabelText('Podcast name')).toHaveValue('rome')
    expect(screen.getByRole('list', { name: 'Search results' })).toBeInTheDocument()
    expect(resultCard('The History of Rome')).toHaveTextContent('Subscribed')
    expect(data.searchRequests).toHaveLength(searchesBefore)
    expect(data.chartRequests).toHaveLength(chartsBefore)
  })

  it('preserves the selected genre chart on Back from a subscribed podcast without re-fetching', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome, { genre: 'history' })
    data.listInDirectory(laughs, { genre: 'comedy' })
    data.seedPodcast(laughs.feedUrl, { title: laughs.title, author: laughs.author })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(chartButton('Comedy'))
    await screen.findByRole('list', { name: 'Top shows in Comedy' })
    const chartsBefore = data.chartRequests.length

    await user.click(resultCard('Laughs'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Laughs' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back to Search' }))

    expect(await screen.findByRole('list', { name: 'Top shows in Comedy' })).toBeInTheDocument()
    expect(chartButton('Comedy')).toHaveAttribute('aria-pressed', 'true')
    expect(data.chartRequests).toHaveLength(chartsBefore)
  })

  it('subscribing directly from an unsubscribed card does not open preview and stays Subscribed after returning to Search', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.listInDirectory(cooking)
    data.seedPodcast(cooking.feedUrl, { title: cooking.title })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    const romeCard = resultCard('The History of Rome')
    expect(romeCard.querySelector('button button')).toBeNull()

    await user.click(within(romeCard).getByRole('button', { name: 'Subscribe' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(0)

    act(() => data.finishSubscribing())
    expect(await within(resultCard('The History of Rome')).findByText('Subscribed')).toBeInTheDocument()

    // Navigate to another subscribed show and come back: newly subscribed card stays Subscribed.
    await user.click(resultCard('Cooking Hour'))
    expect(await screen.findByRole('heading', { level: 1, name: 'Cooking Hour' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back to Search' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
    expect(resultCard('The History of Rome')).toHaveTextContent('Subscribed')
    expect(within(resultCard('The History of Rome')).queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
  })
})

describe('PreviewScreen header, description, episodes, and caching', () => {
  it('shows directory artwork, title, author, and Subscribe immediately while loading, then renders clamped sanitised description and newest 25 episodes without library controls', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const longDescription =
      '<p>A weekly narrative history of <strong>Ancient Rome</strong> from the founding of the city through the fall of the Western Roman Empire, covering politics, warfare, culture, and daily life across more than a thousand years. <script>window.pwned = true</script>Visit <a href="https://example.com/rome">the site</a>.</p>'
    const episodes = Array.from({ length: 30 }, (_, index) => ({
      title: `Episode ${index + 1}`,
      publishedAt: new Date(Date.UTC(2026, 9, 30 - index, 8, 0, 0)).toISOString(),
      durationSeconds: 1800 + index * 60,
      showNotes: `<p>Notes for episode ${index + 1}</p>`,
    }))
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      author: 'Mike Duncan',
      artworkUrl: null, // feed omits artwork: should keep directory artwork without flickering
      description: longDescription,
      episodes,
    })
    data.holdPreviews()

    const { user } = await renderSignedIn(data)
    await searchFor(user, 'rome')
    await screen.findByRole('list', { name: 'Search results' })

    // Tap the unsubscribed card body.
    await user.click(resultCard('The History of Rome'))

    // Directory metadata + Subscribe render immediately while feed loads.
    expect(screen.getByRole('heading', { level: 1, name: 'The History of Rome' })).toBeInTheDocument()
    expect(screen.getByText('Mike Duncan')).toBeInTheDocument()
    expect(screen.getByRole('main').querySelector('img')).toHaveAttribute('src', rome.artworkUrl)
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent('Loading episodes…')
    expect(screen.getByRole('button', { name: 'Back to Search' })).toHaveTextContent('Search')
    expect(searchTab()).toHaveAttribute('aria-current', 'page')

    // Release the preview response.
    await act(async () => data.releasePreviews())

    const list = await screen.findByRole('list', { name: 'Episodes' })
    const items = within(list).getAllByRole('listitem')
    expect(items).toHaveLength(25)
    expect(items[0]).toHaveTextContent('Episode 1')
    expect(items[0]).toHaveTextContent('30 min')
    expect(items[0].querySelector('time')).toHaveAttribute('dateTime', episodes[0].publishedAt)
    expect(within(items[0]).getByRole('button', { name: 'Episode 1' })).toBeInTheDocument()
    expect(items[24]).toHaveTextContent('Episode 25')
    expect(screen.queryByText('Episode 26')).not.toBeInTheDocument()

    // Keeps directory artwork fallback when feed omitted it.
    expect(screen.getByRole('main').querySelector('img')).toHaveAttribute('src', rome.artworkUrl)

    // Clamped sanitised ShowDescription with More / Less toggle.
    const descriptionRegion = screen.getByRole('region', { name: 'Show description' })
    expect(within(descriptionRegion).getByText('Ancient Rome').tagName).toBe('STRONG')
    expect(descriptionRegion.querySelector('script')).toBeNull()
    const siteLink = within(descriptionRegion).getByRole('link', { name: 'the site' })
    expect(siteLink).toHaveAttribute('href', 'https://example.com/rome')
    expect(siteLink).toHaveAttribute('target', '_blank')
    expect(siteLink.getAttribute('rel')?.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))
    const more = within(descriptionRegion).getByRole('button', { name: 'More' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    await user.click(more)
    expect(within(descriptionRegion).getByRole('button', { name: 'Less' })).toHaveAttribute('aria-expanded', 'true')

    // No library-only controls on preview screen.
    expect(screen.queryByRole('button', { name: /^Add / })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^More actions/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('searchbox', { name: 'Search episodes' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Search episodes' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Recently Added' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument()
  })

  it('shows No episodes yet. when the preview feed has no episodes and omits description when absent', async () => {
    const data = fakeDataApi()
    data.listInDirectory(cooking)
    data.publishPreview(cooking.feedUrl, {
      title: 'Cooking Hour',
      author: 'Chef',
      artworkUrl: null,
      description: null,
      episodes: [],
    })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('Cooking Hour'))

    expect(await screen.findByText('No episodes yet.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Show description' })).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Episodes' })).not.toBeInTheDocument()
  })

  it('preserves Search state on Back and reuses the session-cached preview on revisit without a second fetch', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      author: 'Mike Duncan',
      artworkUrl: rome.artworkUrl,
      description: 'History of Rome.',
      episodes: [{ title: 'Episode 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 1200 }],
    })
    const { user } = await renderSignedIn(data)

    await searchFor(user, 'rome')
    await screen.findByRole('list', { name: 'Search results' })
    const searchesBefore = data.searchRequests.length

    await user.click(resultCard('The History of Rome'))
    expect(await screen.findByText('Episode 1')).toBeInTheDocument()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Back to Search' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
    expect(screen.getByLabelText('Podcast name')).toHaveValue('rome')
    expect(data.searchRequests).toHaveLength(searchesBefore)

    // Revisit the same preview: served from session memory with no second backend call.
    await user.click(resultCard('The History of Rome'))
    expect(await screen.findByText('Episode 1')).toBeInTheDocument()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(1)
  })

  it.each([
    ['an empty title', ''],
    ['a whitespace-only title', '   '],
  ])('keeps the directory title when the preview feed returns %s', async (_case, feedTitle) => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: feedTitle,
      author: null,
      artworkUrl: null,
      description: 'Feed without a channel title.',
      episodes: [{ title: 'Episode 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 900, showNotes: '<p>Notes.</p>' }],
    })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('The History of Rome'))

    expect(await screen.findByText('Episode 1')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'The History of Rome' })).toBeInTheDocument()
    expect(screen.getByText('Mike Duncan')).toBeInTheDocument()

    // Preview episode show notes also carry the directory title fallback.
    await user.click(screen.getByRole('button', { name: 'Episode 1' }))
    expect(await screen.findByRole('button', { name: 'Back to The History of Rome' })).toBeInTheDocument()
  })
})

describe('PreviewScreen error states and Retry', () => {
  it('shows an unreachable alert and retries when Retry is clicked', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.setPreviewOutcome(rome.feedUrl, 'unreachable')
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('The History of Rome'))

    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn’t (reach|load)/i)
    expect(data.previewAskedFor(rome.feedUrl)).toBe(1)

    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      author: 'Mike Duncan',
      episodes: [{ title: 'Episode 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 900 }],
    })
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Episode 1')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(2)
  })

  it.each(['invalidUrl', 'notAFeed'] as const)(
    'shows a clear invalid-feed alert for %s and lets the owner Retry',
    async (outcome) => {
      const data = fakeDataApi()
      data.listInDirectory(rome)
      data.setPreviewOutcome(rome.feedUrl, outcome)
      const { user } = await renderSignedIn(data)

      await openSearch(user)
      await screen.findByRole('list', { name: 'Top shows' })
      await user.click(resultCard('The History of Rome'))

      expect(await screen.findByRole('alert')).toHaveTextContent('The directory gave this show a feed that doesn’t work.')
      expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
      expect(data.previewAskedFor(rome.feedUrl)).toBe(1)

      data.publishPreview(rome.feedUrl, {
        title: 'The History of Rome',
        episodes: [{ title: 'Recovered Episode', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 600 }],
      })
      await user.click(screen.getByRole('button', { name: 'Retry' }))

      expect(await screen.findByText('Recovered Episode')).toBeInTheDocument()
      expect(data.previewAskedFor(rome.feedUrl)).toBe(2)
    },
  )

  it('shows an offline alert when offline and retries once back online', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      episodes: [{ title: 'Online Episode', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 600 }],
    })
    const device = new FakeDevice()
    const { user } = await renderSignedIn(data, device)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })

    act(() => {
      data.goOffline()
      device.goOffline()
    })

    await user.click(resultCard('The History of Rome'))

    expect(await screen.findByRole('alert')).toHaveTextContent(/offline|connection/i)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(1)

    act(() => {
      data.goOnline()
      device.goOnline()
    })
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Online Episode')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(2)
  })
})

describe('read-only preview episode show notes', () => {
  it('opens EpisodeScreen from its title using in-memory showNotes with no backend fetches, no Download or Transcript controls, and Back returning to PreviewScreen', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    const [ep1] = data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      author: 'Mike Duncan',
      episodes: [
        {
          title: 'Episode 1: In the Beginning',
          publishedAt: '2026-10-01T08:00:00.000Z',
          durationSeconds: 1860,
          showNotes: '<p>We begin with <strong>Romulus</strong>. <script>alert(1)</script><a href="https://example.com/ep1">Sources</a></p>',
        },
        {
          title: 'Episode 2: No Notes',
          publishedAt: '2026-09-24T08:00:00.000Z',
          durationSeconds: 1200,
          showNotes: null,
        },
      ],
    })
    const { user } = await renderSignedIn(data)

    await searchFor(user, 'rome')
    await screen.findByRole('list', { name: 'Search results' })
    await user.click(resultCard('The History of Rome'))
    await screen.findByRole('list', { name: 'Episodes' })
    expect(data.previewAskedFor(rome.feedUrl)).toBe(1)

    await user.click(screen.getByRole('button', { name: 'Episode 1: In the Beginning' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Episode 1: In the Beginning' })).toBeInTheDocument()
    expect(screen.getByText('The History of Rome', { ignore: 'button, button *' })).toBeInTheDocument()
    expect(screen.getByText('31 min')).toBeInTheDocument()
    expect(searchTab()).toHaveAttribute('aria-current', 'page')

    const notesRegion = screen.getByRole('region', { name: 'Show notes' })
    expect(within(notesRegion).getByText('Romulus').tagName).toBe('STRONG')
    expect(notesRegion.querySelector('script')).toBeNull()
    expect(within(notesRegion).getByRole('link', { name: 'Sources' })).toHaveAttribute('href', 'https://example.com/ep1')

    // No backend getShowNotes call and no observeEpisodeStates subscription for preview podcast.
    expect(data.showNotesAskedFor(ep1.id)).toBe(0)
    expect(data.episodeStatesObservedFor(ep1.podcastId)).toBe(0)

    // No Download control and no Transcript pill; Play button is enabled for ephemeral playback.
    expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Transcript' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('main')).getByRole('button', { name: 'Play' })).toBeEnabled()

    // Back returns to PreviewScreen without re-fetching, and Back again returns to preserved Search.
    await user.click(screen.getByRole('button', { name: 'Back to The History of Rome' }))
    expect(await screen.findByRole('list', { name: 'Episodes' })).toBeInTheDocument()
    expect(data.previewAskedFor(rome.feedUrl)).toBe(1)

    // Episode with null show notes displays empty notes message immediately without backend call.
    await user.click(screen.getByRole('button', { name: 'Episode 2: No Notes' }))
    expect(await screen.findByText('This episode has no show notes.')).toBeInTheDocument()
    expect(data.showNotesAskedFor(ep1.id)).toBe(0)

    await user.click(screen.getByRole('button', { name: 'Back to The History of Rome' }))
    await user.click(screen.getByRole('button', { name: 'Back to Search' }))
    expect(screen.getByLabelText('Podcast name')).toHaveValue('rome')
  })
})

describe('subscribing from PreviewScreen', () => {
  it('opens the preview from episode artwork and the podcast after subscribing during playback', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      ...rome,
      episodes: [{ title: 'Pilot', publishedAt: null, durationSeconds: 900, enclosureUrl: 'https://media.example.com/pilot.mp3' }],
    })
    const { user } = await renderSignedIn(data)
    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard(rome.title))
    await user.click(await screen.findByRole('button', { name: 'Pilot' }))
    const cover = { name: `Open podcast ${rome.title}` }
    await user.click(screen.getByRole('button', cover))
    await user.click(await screen.findByRole('button', { name: /^Play Pilot/ }))
    await user.click(screen.getByRole('button', { name: 'Subscribe' }))
    act(() => data.finishSubscribing())
    await screen.findByRole('button', { name: 'Show details' })
    await user.click(screen.getByRole('button', { name: 'Back to Search' }))
    await user.click(screen.getByRole('button', cover))
    expect(await screen.findByRole('button', { name: 'Back to Search' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: rome.title })).toBeInTheDocument()
  })

  it('transitions in place to PodcastScreen once subscribed, keeps Search back navigation, and updates the Search card to Subscribed', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.listInDirectory(cooking)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      author: 'Mike Duncan',
      artworkUrl: rome.artworkUrl,
      episodes: [{ title: 'Preview Ep 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 900 }],
    })
    const { user } = await renderSignedIn(data)

    await searchFor(user, 'rome')
    await screen.findByRole('list', { name: 'Search results' })
    const searchesBefore = data.searchRequests.length

    await user.click(resultCard('The History of Rome'))
    await screen.findByText('Preview Ep 1')

    await user.click(screen.getByRole('button', { name: 'Subscribe' }))
    expect(screen.getByRole('button', { name: 'Subscribing…' })).toBeDisabled()

    act(() => data.finishSubscribing())

    // Transitions in place to the subscribed PodcastScreen.
    expect(await screen.findByRole('button', { name: 'Show details' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'The History of Rome' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to Search' })).toHaveTextContent('Search')
    expect(searchTab()).toHaveAttribute('aria-current', 'page')

    // Back returns to preserved Search where the card now shows Subscribed.
    await user.click(screen.getByRole('button', { name: 'Back to Search' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
    expect(screen.getByLabelText('Podcast name')).toHaveValue('rome')
    expect(data.searchRequests).toHaveLength(searchesBefore)
    const card = resultCard('The History of Rome')
    expect(card).toHaveTextContent('Subscribed')
    expect(within(card).queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()

    // Tapping the card now opens PodcastScreen directly.
    await user.click(card)
    expect(await screen.findByRole('button', { name: 'Show details' })).toBeInTheDocument()
  })

  it('transitions in place when the podcast was alreadySubscribed on another device', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      author: 'Mike Duncan',
      episodes: [{ title: 'Preview Ep 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 900 }],
    })
    const { user } = await renderSignedIn(data)

    await searchFor(user, 'rome')
    await screen.findByRole('list', { name: 'Search results' })
    await user.click(resultCard('The History of Rome'))
    await screen.findByText('Preview Ep 1')

    // Another device subscribed while this preview was open.
    data.seedPodcast(rome.feedUrl, { title: rome.title, author: rome.author })

    await user.click(screen.getByRole('button', { name: 'Subscribe' }))

    expect(await screen.findByRole('button', { name: 'Show details' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Back to Search' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back to Search' }))
    expect(resultCard('The History of Rome')).toHaveTextContent('Subscribed')
  })

  it('shows an inline alert and stays on PreviewScreen when subscribing fails', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      episodes: [{ title: 'Preview Ep 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 900 }],
    })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('The History of Rome'))
    await screen.findByText('Preview Ep 1')

    data.failNextRequest()
    await user.click(screen.getByRole('button', { name: 'Subscribe' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t subscribe. Check your connection and try again.')
    expect(screen.getByRole('button', { name: 'Subscribe' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument()
  })
})

describe('PullToRefresh and background view persistence on preview screens', () => {
  it('disables PullToRefresh on PreviewScreen', async () => {
    const data = fakeDataApi()
    data.seedPodcast(cooking.feedUrl, { title: cooking.title })
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      episodes: [{ title: 'Preview Ep 1', publishedAt: '2026-10-01T08:00:00.000Z', durationSeconds: 900 }],
    })
    const { user } = await renderSignedIn(data)

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('The History of Rome'))
    await screen.findByText('Preview Ep 1')

    await pull(300)

    expect(data.refreshRequests()).toEqual([])
    expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument()
  })

  it('stores Search (never preview data) in VIEW_KEY when hidden on PreviewScreen, and reopens on Search', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      description: 'Secret preview description text.',
      episodes: [
        {
          title: 'Preview Ep 1',
          publishedAt: '2026-10-01T08:00:00.000Z',
          durationSeconds: 900,
          showNotes: '<p>Ephemeral show notes</p>',
        },
      ],
    })
    const device = new FakeDevice()
    const native = new FakeNativeBridge()
    const auth = fakeAuth(owner)
    await auth.signIn(owner.email, owner.password)
    const first = render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
    await screen.findByRole('navigation', { name: 'Sections' })
    const user = userEvent.setup()

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('The History of Rome'))
    await screen.findByText('Preview Ep 1')

    await setIphoneVisibility({ native }, 'hidden')
    const rawView = device.library(owner).get('view')
    expect(rawView).not.toBeNull()
    expect(JSON.parse(rawView!).history).toEqual([{ name: 'search' }])
    expect(rawView).not.toContain('history-of-rome')
    expect(rawView).not.toContain('Ephemeral show notes')
    expect(rawView).not.toContain('Secret preview description')

    first.unmount()
    Reflect.deleteProperty(document, 'visibilityState')

    render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native: native.endApp(), device })} />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
  })

  it('stores Search (never preview episode or show notes) in VIEW_KEY when hidden on a preview episode screen', async () => {
    const data = fakeDataApi()
    data.listInDirectory(rome)
    data.publishPreview(rome.feedUrl, {
      title: 'The History of Rome',
      episodes: [
        {
          title: 'Preview Ep 1',
          publishedAt: '2026-10-01T08:00:00.000Z',
          durationSeconds: 900,
          showNotes: '<p>Ephemeral episode notes</p>',
        },
      ],
    })
    const device = new FakeDevice()
    const native = new FakeNativeBridge()
    const auth = fakeAuth(owner)
    await auth.signIn(owner.email, owner.password)
    const first = render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
    await screen.findByRole('navigation', { name: 'Sections' })
    const user = userEvent.setup()

    await openSearch(user)
    await screen.findByRole('list', { name: 'Top shows' })
    await user.click(resultCard('The History of Rome'))
    await screen.findByText('Preview Ep 1')
    await user.click(screen.getByRole('button', { name: 'Preview Ep 1' }))
    await screen.findByRole('heading', { level: 1, name: 'Preview Ep 1' })

    await setIphoneVisibility({ native }, 'hidden')
    const rawView = device.library(owner).get('view')
    expect(rawView).not.toBeNull()
    expect(JSON.parse(rawView!).history).toEqual([{ name: 'search' }])
    expect(rawView).not.toContain('Preview Ep 1')
    expect(rawView).not.toContain('Ephemeral episode notes')
    expect(rawView).not.toContain('preview:')

    first.unmount()
    Reflect.deleteProperty(document, 'visibilityState')

    render(<App services={fakeIphoneServices({ auth: fakeAuth(owner), data, native: native.endApp(), device })} />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument()
  })
})
