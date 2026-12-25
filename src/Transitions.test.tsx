import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { Collapsible } from './MotionViews'
import { screenTransition, type ScreenSnapshot } from './motion'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { plays } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }

async function renderSignedIn(data = fakeDataApi()) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const device = new FakeDevice()
  const native = new FakeNativeBridge()
  const rendered = render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await screen.findByRole('navigation', { name: 'Sections' })
  return { ...rendered, user, data, native, device }
}

function stage() {
  return document.querySelector<HTMLElement>('.screen-stage')!
}

describe('screenTransition', () => {
  const tab = (name: 'library' | 'latest' | 'queue' | 'downloads' | 'search'): ScreenSnapshot => ({
    nowPlayingOpen: false,
    screenName: name,
    tab: name,
  })

  it('wipes directionally along the tab bar order', () => {
    expect(screenTransition(null, tab('latest'))).toBe('none')
    expect(screenTransition(tab('library'), tab('latest'))).toBe('wipe-from-right')
    expect(screenTransition(tab('latest'), tab('search'))).toBe('wipe-from-right')
    expect(screenTransition(tab('search'), tab('queue'))).toBe('wipe-from-left')
    expect(screenTransition(tab('queue'), tab('library'))).toBe('wipe-from-left')
  })

  it('pushes into podcasts and episodes and pops back out', () => {
    const podcast: ScreenSnapshot = { nowPlayingOpen: false, screenName: 'podcast', tab: 'library' }
    const episode: ScreenSnapshot = { nowPlayingOpen: false, screenName: 'episode', tab: 'library', fromNowPlaying: false }

    expect(screenTransition(tab('library'), podcast)).toBe('push')
    expect(screenTransition(podcast, episode)).toBe('push')
    expect(screenTransition(episode, podcast)).toBe('pop')
    expect(screenTransition(podcast, tab('library'))).toBe('pop')
    // Jumping from a podcast directly to a different tab wipes directionally.
    expect(screenTransition(podcast, tab('search'))).toBe('wipe-from-right')
  })

  it('rises and settles for Now Playing, and pushes/pops for its show notes', () => {
    const nowPlaying: ScreenSnapshot = { nowPlayingOpen: true, screenName: 'latest', tab: 'latest' }
    const notes: ScreenSnapshot = { nowPlayingOpen: false, screenName: 'episode', tab: 'latest', fromNowPlaying: true }

    expect(screenTransition(tab('latest'), nowPlaying)).toBe('sheet-up')
    expect(screenTransition(nowPlaying, tab('latest'))).toBe('sheet-down')
    expect(screenTransition(nowPlaying, notes)).toBe('push')
    expect(screenTransition(notes, nowPlaying)).toBe('pop')
  })

  it('drops in for Settings and fades when leaving', () => {
    const settings: ScreenSnapshot = { nowPlayingOpen: false, screenName: 'settings', tab: null }
    expect(screenTransition(tab('latest'), settings)).toBe('drop-in')
    expect(screenTransition(settings, tab('library'))).toBe('fade')
  })
})

describe('UI transitions in the app', () => {
  it('applies directional wipes on tab switches and push/pop on drill-in navigation', async () => {
    const data = fakeDataApi()
    const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', { title: 'The Show' })
    data.ingest(podcastId, [{ title: 'Ep 1', publishedAt: '2026-11-01T00:00:00.000Z', durationSeconds: 600 }])
    const { user } = await renderSignedIn(data)

    // Initial launch renders with no spurious animation.
    expect(stage()).toHaveAttribute('data-transition', 'none')

    const tabs = screen.getByRole('navigation', { name: 'Sections' })
    // Latest (1) -> Queue (2): wipes from right.
    await user.click(within(tabs).getByRole('button', { name: 'Queue' }))
    expect(stage()).toHaveAttribute('data-transition', 'wipe-from-right')

    // Queue (2) -> Library (0): wipes from left.
    await user.click(within(tabs).getByRole('button', { name: 'Library' }))
    expect(stage()).toHaveAttribute('data-transition', 'wipe-from-left')

    // Library -> Podcast pushes; Podcast -> Episode pushes; Back pops.
    await user.click(await screen.findByRole('button', { name: /The Show/ }))
    expect(stage()).toHaveAttribute('data-transition', 'push')

    await user.click(await screen.findByRole('button', { name: 'Ep 1' }))
    expect(stage()).toHaveAttribute('data-transition', 'push')

    await user.click(screen.getByRole('button', { name: 'Back to The Show' }))
    expect(stage()).toHaveAttribute('data-transition', 'pop')

    await user.click(screen.getByRole('button', { name: 'Back to library' }))
    expect(stage()).toHaveAttribute('data-transition', 'pop')

    // Settings drops in from the gear at the top.
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(stage()).toHaveAttribute('data-transition', 'drop-in')
  })

  it('animates Now Playing rising as a sheet and unfolding the playback speed drawer', async () => {
    const data = fakeDataApi()
    const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', { title: 'The Show' })
    data.ingest(podcastId, [{ title: 'Ep 1', publishedAt: '2026-11-01T00:00:00.000Z', durationSeconds: 600 }])
    const { user } = await renderSignedIn(data)

    await user.click(await screen.findByRole('button', { name: plays('Ep 1') }))
    const mini = await screen.findByRole('region', { name: 'Mini player' })
    await user.click(within(mini).getByRole('button', { name: /Ep 1/ }))

    expect(stage()).toHaveAttribute('data-transition', 'sheet-up')

    const speedButton = screen.getByRole('button', { name: /Change speed/ })
    expect(document.getElementById('speed-controls')).toBeNull()

    await user.click(speedButton)
    const drawer = document.getElementById('speed-controls')!
    expect(drawer).toHaveClass('collapsible', 'speed-drawer')
    expect(drawer).toHaveAttribute('data-phase', 'open')
    expect(screen.getByRole('slider', { name: 'Playback speed' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Hide speed/ }))
    expect(document.getElementById('speed-controls')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Close now playing' }))
    expect(stage()).toHaveAttribute('data-transition', 'sheet-down')
    expect(document.querySelector('.bottom-bars')).toHaveAttribute('data-returning', 'true')
  })

  it('slides segmented views directionally in Library', async () => {
    const { user } = await renderSignedIn()
    await user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Library' }))

    const view = () => document.querySelector<HTMLElement>('.library .directional-view')!
    expect(view()).toHaveAttribute('data-direction', 'none')

    await user.click(screen.getByRole('tab', { name: 'In Progress' }))
    expect(view()).toHaveAttribute('data-direction', 'from-right')

    await user.click(screen.getByRole('tab', { name: 'Podcasts' }))
    expect(view()).toHaveAttribute('data-direction', 'from-left')
  })
})

describe('Collapsible animated lifecycle', () => {
  const originalAnimate = Element.prototype.animate

  afterEach(() => {
    Element.prototype.animate = originalAnimate
    vi.useRealTimers()
  })

  it('steps through entering -> open -> closing -> unmounted when Web Animations are supported', () => {
    vi.useFakeTimers()
    // Simulate a browser/iOS WebKit environment where Web Animations exist.
    Element.prototype.animate = vi.fn() as unknown as typeof Element.prototype.animate

    const { rerender } = render(
      <Collapsible open={false} durationMs={260} id="drawer">
        <p>Controls</p>
      </Collapsible>,
    )
    expect(document.getElementById('drawer')).toBeNull()

    rerender(
      <Collapsible open={true} durationMs={260} id="drawer">
        <p>Controls</p>
      </Collapsible>,
    )
    const drawer = document.getElementById('drawer')!
    expect(drawer).toHaveAttribute('data-phase', 'entering')

    act(() => {
      vi.advanceTimersByTime(40)
    })
    expect(drawer).toHaveAttribute('data-phase', 'open')

    rerender(
      <Collapsible open={false} durationMs={260} id="drawer">
        <p>Controls</p>
      </Collapsible>,
    )
    expect(drawer).toHaveAttribute('data-phase', 'closing')
    expect(drawer).toHaveAttribute('aria-hidden', 'true')

    act(() => {
      vi.advanceTimersByTime(260)
    })
    expect(document.getElementById('drawer')).toBeNull()
  })
})
