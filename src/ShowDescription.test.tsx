import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices } from './test/fakes'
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
  const device = new FakeDevice()
  render(<App services={fakeIphoneServices({ auth, data, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('heading', { level: 1, name: 'The Example Show' })
  expect(screen.queryByRole('region', { name: 'Show description' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Show details' }))
  expect(screen.getByRole('dialog', { name: 'Show details' })).toBeVisible()
  return { user, data }
}

describe('a podcast’s show description', () => {
  it('keeps show controls in the sheet and dismisses it on a backdrop tap', async () => {
    const { user } = await openPodcastWithDescription('Show summary')
    const sheet = screen.getByRole('dialog', { name: 'Show details' })
    expect(within(sheet).getByRole('combobox', { name: 'Category' })).toBeVisible()
    expect(within(sheet).getByRole('button', { name: 'Refresh' })).toBeVisible()
    expect(within(sheet).getByRole('button', { name: 'Unsubscribe' })).toBeVisible()
    await user.click(within(sheet).getByText('Show summary'))
    expect(sheet).toBeVisible()
    await user.click(sheet)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Unsubscribe' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favorite' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Settings' })).toBeVisible()
  })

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

  it('opens long descriptions in full and lets the listener collapse and expand them', async () => {
    const longDescription =
      'Every week we dive deep into forgotten chapters of engineering, science, and design, interviewing builders and historians about how everyday systems were invented, what went wrong along the way, and why those decisions still shape the world around us today.'
    const { user } = await openPodcastWithDescription(longDescription)

    const region = screen.getByRole('region', { name: 'Show description' })
    const body = region.querySelector('.show-description-body')!
    expect(body).not.toHaveClass('clamped')
    const less = within(region).getByRole('button', { name: 'Less' })
    expect(less).toHaveAttribute('aria-expanded', 'true')
    await user.click(less)

    const more = within(region).getByRole('button', { name: 'More' })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    expect(body).toHaveClass('clamped')
    await user.click(more)
    expect(body).not.toHaveClass('clamped')
  })

  it('shows all paragraphs in the sheet', async () => {
    await openPodcastWithDescription('<p>Line one.</p><p>Line two.</p><p>Line three.</p><p>Line four.</p>')

    const region = screen.getByRole('region', { name: 'Show description' })
    expect(within(region).getByText('Line four.')).toBeVisible()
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
})
