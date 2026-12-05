import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { FakeAudio, fakeAuth, fakeDataApi, FakeDevice, fakeWebServices } from './test/fakes'
import hostileShowNotes from './test/fixtures/hostile-show-notes.html?raw'
import { openLibrary } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

/** Signs in to a library holding one show with the given description, and opens its screen. */
async function openPodcastWithDescription(description: string | null) {
  const data = fakeDataApi()
  data.seedPodcast('https://feeds.example.com/show.xml', {
    title: 'The Example Show',
    author: 'Example Media',
    description,
  })
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const audio = new FakeAudio()
  const device = new FakeDevice()
  render(<App services={fakeWebServices({ auth, data, audio, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('heading', { level: 1, name: 'The Example Show' })
  return { user, data, audio }
}

describe('a podcast’s show description', () => {
  it('shows sanitised HTML with safe external links and no timestamp seek buttons', async () => {
    await openPodcastWithDescription(
      '<p>Weekly stories about <strong>history</strong> at 1:22. Visit <a href="https://example.com/show" target="_self" rel="opener">our site</a> or <a href="mailto:host@example.com">email us</a>.</p>',
    )

    const region = screen.getByRole('region', { name: 'Show description' })
    expect(within(region).getByText('history').tagName).toBe('STRONG')
    expect(region).toHaveTextContent('at 1:22.')
    expect(within(region).queryByRole('button')).not.toBeInTheDocument()

    const siteLink = within(region).getByRole('link', { name: 'our site' })
    expect(siteLink).toHaveAttribute('href', 'https://example.com/show')
    expect(siteLink).toHaveAttribute('target', '_blank')
    expect(siteLink.getAttribute('rel')?.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))
    expect(within(region).getByRole('link', { name: 'email us' })).toHaveAttribute('href', 'mailto:host@example.com')
  })

  it('renders plain-text descriptions with links and decoded entities, without timestamp buttons', async () => {
    await openPodcastWithDescription('New episodes at 1:22 &amp; more at https://example.com/feed.')

    const region = screen.getByRole('region', { name: 'Show description' })
    expect(region).toHaveTextContent('New episodes at 1:22 & more at https://example.com/feed.')
    expect(within(region).queryByRole('button')).not.toBeInTheDocument()
    const link = within(region).getByRole('link', { name: 'https://example.com/feed' })
    expect(link).toHaveAttribute('href', 'https://example.com/feed')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link.getAttribute('rel')?.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))
  })

  it('strips hostile scripts, attributes, active elements, and unsafe link schemes', async () => {
    await openPodcastWithDescription(hostileShowNotes)

    const region = screen.getByRole('region', { name: 'Show description' })
    expect(region).toHaveTextContent('Thanks for listening to episode 12.')
    expect(region).toHaveTextContent('See you next week.')
    expect(region).toHaveTextContent('javascript link')
    expect(region).toHaveTextContent('relative link')

    const forbidden =
      'script, style, link, meta, base, iframe, frame, frameset, object, embed, applet, form, input, textarea, select, ' +
      'svg, math, template, noscript, img, video, audio, source, canvas'
    expect(region.querySelectorAll(forbidden)).toHaveLength(0)

    const links = within(region).getAllByRole('link')
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['https://example.com/sponsor'])
    expect(links[0]).toHaveAttribute('target', '_blank')
    expect(links[0].getAttribute('rel')?.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))

    expect(region.textContent).not.toMatch(/pwned|alert|noscript text|display: none|Sign in|svg link/)
    // Ensure no feed-supplied attributes survive on content elements inside the description body.
    const body = region.querySelector('.show-description-body')!
    for (const element of Array.from(body.querySelectorAll('*'))) {
      const allowed = element.tagName === 'A' ? ['href', 'target', 'rel'] : []
      for (const { name } of Array.from(element.attributes)) {
        expect(allowed, `<${element.tagName.toLowerCase()} ${name}>`).toContain(name)
      }
    }
  })

  it('clamps long descriptions with a More / Less toggle and aria-expanded state', async () => {
    const longDescription =
      'Every week we dive deep into forgotten chapters of engineering, science, and design, interviewing builders and historians about how everyday systems were invented, what went wrong along the way, and why those decisions still shape the world around us today.'
    const { user } = await openPodcastWithDescription(longDescription)

    const region = screen.getByRole('region', { name: 'Show description' })
    const body = region.querySelector('.show-description-body')!
    expect(body).toHaveClass('clamped')

    const more = within(region).getByRole('button', { name: 'More' })
    expect(more).toHaveAttribute('aria-expanded', 'false')

    await user.click(more)

    const less = within(region).getByRole('button', { name: 'Less' })
    expect(less).toHaveAttribute('aria-expanded', 'true')
    expect(body).not.toHaveClass('clamped')

    await user.click(less)

    expect(within(region).getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'false')
    expect(body).toHaveClass('clamped')
  })

  it('clamps multi-paragraph descriptions with a More / Less toggle', async () => {
    const { user } = await openPodcastWithDescription('<p>Line one.</p><p>Line two.</p><p>Line three.</p><p>Line four.</p>')

    const region = screen.getByRole('region', { name: 'Show description' })
    const more = within(region).getByRole('button', { name: 'More' })
    expect(more).toHaveAttribute('aria-expanded', 'false')

    await user.click(more)
    expect(within(region).getByRole('button', { name: 'Less' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('omits the More button for a short description', async () => {
    await openPodcastWithDescription('A short one-line description.')

    const region = screen.getByRole('region', { name: 'Show description' })
    expect(region).toHaveTextContent('A short one-line description.')
    expect(within(region).queryByRole('button', { name: /More|Less/ })).not.toBeInTheDocument()
  })

  it.each([
    ['null', null],
    ['blank whitespace', '   \n\t  '],
    ['hostile markup with no surviving text', '<script>window.pwned = true</script><iframe src="https://evil.example.com/"></iframe>'],
  ])('omits the description block when the description is %s', async (_case, description) => {
    await openPodcastWithDescription(description)

    expect(screen.queryByRole('region', { name: 'Show description' })).not.toBeInTheDocument()
  })

  it('omits the description block for a cached podcast stored before descriptions existed', async () => {
    const data = fakeDataApi()
    data.goOffline()
    const device = new FakeDevice()
    device.storage.set(
      'copy:podcasts',
      JSON.stringify([
        {
          id: 'podcast-old',
          title: 'The Example Show',
          author: 'Example Media',
          artworkUrl: null,
          lastFetchedAt: null,
          lastFetchError: null,
          categoryId: null,
          libraryOrder: null,
          favoriteOrder: null,
        },
      ]),
    )
    const auth = fakeAuth(owner)
    await auth.signIn(owner.email, owner.password)
    render(<App services={fakeWebServices({ auth, data, device })} />)
    const user = userEvent.setup()
    await openLibrary(user)
    await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
    await screen.findByRole('heading', { level: 1, name: 'The Example Show' })

    expect(screen.queryByRole('region', { name: 'Show description' })).not.toBeInTheDocument()
  })
})
