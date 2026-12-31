import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { PullToRefresh } from './PullToRefresh'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices } from './test/fakes'
import { finger, lifted, openLibrary, pull } from './test/ui'

const owner = { email: 'owner@example.com', password: 'correct horse battery' }
const showUrl = 'https://feeds.example.com/show.xml'
const otherUrl = 'https://feeds.other.example.com/other.xml'

async function renderSignedIn(data: ReturnType<typeof fakeDataApi>, device = new FakeDevice()) {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  render(<App services={fakeIphoneServices({ auth, data, device })} />)
  const user = userEvent.setup()
  await openLibrary(user)
  return user
}

afterEach(() => {
  vi.useRealTimers()
})

describe('pulling down to refresh', () => {
  function renderRefresh() {
    const onRefresh = vi.fn(async () => {})
    const view = (enabled: boolean) => (
      <PullToRefresh enabled={enabled} onRefresh={onRefresh}>{enabled ? 'Latest' : 'Now Playing'}</PullToRefresh>
    )
    const { rerender, container } = render(view(true))
    return { onRefresh, wrapper: container.firstElementChild!, setEnabled: (enabled: boolean) => rerender(view(enabled)) }
  }

  it('clears a lost pull on the next touch and lets a new pull refresh', () => {
    const { onRefresh, wrapper } = renderRefresh()
    fireEvent.touchStart(window, finger(100))
    fireEvent.touchMove(window, finger(400))
    expect(wrapper).toHaveClass('following')

    fireEvent.touchStart(window, finger(120))
    expect(wrapper).not.toHaveClass('following')
    expect(getComputedStyle(wrapper).getPropertyValue('--pull')).toBe('0px')
    expect(onRefresh).not.toHaveBeenCalled()
    fireEvent.touchMove(window, finger(420))
    fireEvent.touchEnd(window, lifted(420))
    expect(onRefresh).toHaveBeenCalledOnce()
  })

  it('discards an unfinished gesture when the player opens, even if the release comes later', () => {
    const { onRefresh, wrapper, setEnabled } = renderRefresh()
    fireEvent.touchStart(window, finger(100))
    fireEvent.touchMove(window, finger(400))
    setEnabled(false)
    fireEvent.touchEnd(window, lifted(400))
    setEnabled(true)
    expect(onRefresh).not.toHaveBeenCalled()
    expect(getComputedStyle(wrapper).getPropertyValue('--pull')).toBe('0px')
  })

  it('keeps an active refresh off the player and finishes it without starting another', async () => {
    vi.useFakeTimers()
    const { onRefresh, wrapper, setEnabled } = renderRefresh()
    await pull(300)
    expect(screen.getByText('Refreshing…')).toBeInTheDocument()
    setEnabled(false)
    expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument()
    expect(wrapper.querySelector('.pull-refresh-spinner')).toBeNull()
    setEnabled(true)
    await pull(300)
    expect(onRefresh).toHaveBeenCalledOnce()
    await act(() => vi.runAllTimersAsync())
    expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument()
  })

  it('asks for every podcast’s feed to be refreshed, showing it refreshing meanwhile', async () => {
    const data = fakeDataApi()
    const showId = data.seedPodcast(showUrl, { title: 'The Example Show' })
    const otherId = data.seedPodcast(otherUrl, { title: 'The Other Show' })
    await renderSignedIn(data)
    await screen.findByRole('button', { name: /The Example Show/ })

    await pull(300)

    expect(screen.getByRole('status')).toHaveTextContent('Refreshing…')
    expect([...data.refreshRequests()].sort()).toEqual([showId, otherId].sort())
    await vi.waitFor(() => expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument())
  })

  it('catches up on what changed while live updates were missed', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    await renderSignedIn(data)
    await screen.findByRole('button', { name: /The Example Show/ })

    // Added while the app was suspended, so its live update never arrived.
    data.sleep()
    act(() => void data.seedPodcast(otherUrl, { title: 'The Other Show' }))
    data.wake()
    expect(screen.queryByRole('button', { name: /The Other Show/ })).not.toBeInTheDocument()

    await pull(300)

    expect(await screen.findByRole('button', { name: /The Other Show/ })).toBeInTheDocument()
  })

  it('moves the whole screen down with the finger, and back up once let go', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    await renderSignedIn(data)
    const library = screen.getByRole('main')
    const offset = () => Number.parseFloat(getComputedStyle(library.closest('.pull-refresh')!).getPropertyValue('--pull'))
    const at = (y: number) => ({ touches: [{ clientX: 150, clientY: y }] })

    fireEvent.touchStart(window, at(100))
    fireEvent.touchMove(window, at(160))
    const partway = offset()
    fireEvent.touchMove(window, at(260))

    expect(partway).toBeGreaterThan(0)
    expect(offset()).toBeGreaterThan(partway)
    expect(library.closest('.pull-refresh-screen')).not.toBeNull()

    fireEvent.touchEnd(window, { touches: [] })
    await act(() => Promise.resolve())
    await vi.waitFor(() => expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument())
    expect(offset()).toBe(0)
  })

  it('does nothing when let go before pulling far enough', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    await renderSignedIn(data)
    await screen.findByRole('button', { name: /The Example Show/ })

    await pull(60)

    expect(data.refreshRequests()).toEqual([])
    expect(screen.queryByText('Refreshing…')).not.toBeInTheDocument()
  })

  it('says it couldn’t refresh when offline, and keeps the library as it was', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    const device = new FakeDevice()
    await renderSignedIn(data, device)
    await screen.findByRole('button', { name: /The Example Show/ })
    act(() => {
      data.disconnect()
      device.goOffline()
    })

    await pull(300)

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t refresh. Check your connection and try again.')
    expect(data.refreshRequests()).toEqual([])
    expect(screen.getByRole('button', { name: /The Example Show/ })).toBeInTheDocument()
  })

  it('says it couldn’t refresh when a podcast couldn’t be asked', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    await renderSignedIn(data)
    await screen.findByRole('button', { name: /The Example Show/ })
    data.failNextRequest()

    await pull(300)

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t refresh.')
  })

  it('works from the latest episodes too', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    const user = await renderSignedIn(data)

    await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Latest' }))
    await pull(300)
    expect(data.refreshRequests()).toHaveLength(1)
  })

  it('leaves downward drags in Show details to the dialog', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    const user = await renderSignedIn(data)
    await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
    await user.click(await screen.findByRole('button', { name: 'Show details' }))

    await pull(300)

    expect(screen.getByRole('dialog', { name: 'Show details' })).toBeVisible()
    expect(data.refreshRequests()).toEqual([])
  })

  it('reports a failed refresh on the open podcast', async () => {
    const data = fakeDataApi()
    data.seedPodcast(showUrl, { title: 'The Example Show' })
    const user = await renderSignedIn(data)
    await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
    await screen.findByText('No episodes yet.')
    data.failNextRequest()

    await pull(300)

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t refresh.')
  })

  it('catches up on missed episodes and requests only the open podcast’s feed', async () => {
    const data = fakeDataApi()
    const showId = data.seedPodcast(showUrl, { title: 'The Example Show' })
    data.seedPodcast(otherUrl, { title: 'The Other Show' })
    const user = await renderSignedIn(data)
    await user.click(await screen.findByRole('button', { name: /The Example Show/ }))
    await screen.findByText('No episodes yet.')

    data.sleep()
    act(() => void data.ingest(showId, [{ title: 'Missed episode', publishedAt: null, durationSeconds: 3600 }]))
    data.wake()
    expect(screen.queryByText('Missed episode')).not.toBeInTheDocument()

    await pull(300)

    expect(data.refreshRequests()).toEqual([showId])
    expect(await screen.findByText('Missed episode')).toBeInTheDocument()
  })
})
