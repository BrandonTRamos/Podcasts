import { render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AudioOutput } from './AudioOutput'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { owner } from './test/shows'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(document, 'visibilityState')
})

function mount(native = new FakeNativeBridge()) {
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data: fakeDataApi(), native })
  const view = render(<main><AudioOutput place={services.placeAudioOutput} theme="dark" /></main>)
  const row = view.container.querySelector('main')!
  const slot = row.querySelector('.audio-output')!
  slot.getBoundingClientRect = () => new DOMRect(100, 60, 240, 44)
  vi.advanceTimersToNextFrame()
  return { ...view, native, row, slot, placement: () => native.audioOutput.placement }
}

it('moves with the visual viewport, hides a clipped button and cancels a pending move on close', () => {
  const viewport = Object.assign(new EventTarget(), { offsetLeft: 80, offsetTop: 20, width: 280, height: 400, scale: 1.5 })
  vi.stubGlobal('visualViewport', viewport)
  const { row, slot, placement, native, unmount } = mount()
  expect(placement()).toEqual({ visible: true, x: 30, y: 60, width: 360, height: 66, theme: 'dark' })

  // Zoom cuts off some of the name on the left. The trailing picker still fits.
  viewport.offsetLeft = 120
  viewport.dispatchEvent(new Event('scroll'))
  vi.advanceTimersToNextFrame()
  expect(placement()).toMatchObject({ visible: true, x: 0, width: 330 })
  slot.getBoundingClientRect = () => new DOMRect(100, 10, 240, 44)
  row.dispatchEvent(new Event('scroll'))
  vi.advanceTimersToNextFrame()
  expect(placement()).toEqual({ visible: false })

  viewport.offsetTop = 0
  viewport.dispatchEvent(new Event('resize'))
  vi.advanceTimersToNextFrame()
  expect(placement()).toMatchObject({ visible: true, y: 15 })
  window.dispatchEvent(new Event('resize'))
  unmount()
  vi.advanceTimersToNextFrame()
  expect(placement()).toEqual({ visible: false })
  expect(native.audio.calls).toEqual([])
})

it('avoids placing the native picker again when a nested scroll leaves its bounds unchanged', () => {
  const { row, placement } = mount()
  const first = placement()
  for (let frame = 0; frame < 30; frame++) {
    row.dispatchEvent(new Event('scroll'))
    vi.advanceTimersToNextFrame()
  }
  expect(placement()).toBe(first)
})

it('hides on backgrounding without waiting for a frame and restores the picker on return', () => {
  const { placement } = mount()
  expect(placement().visible).toBe(true)
  for (const state of ['hidden', 'visible']) {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(placement().visible).toBe(false)
  }
  vi.advanceTimersToNextFrame()
  expect(placement().visible).toBe(true)
})

it('removes the picker on a page reload and ignores cleanup from the previous page', () => {
  const first = mount()
  first.native.endPage()
  expect(first.placement().visible).toBe(false)
  const second = mount(first.native)
  first.unmount()
  expect(second.placement().visible).toBe(true)
  second.unmount()
  expect(second.placement().visible).toBe(false)
})

it('keeps the player independent of picker failures and logs only the refusal code', async () => {
  const native = new FakeNativeBridge()
  vi.spyOn(native.audioOutput, 'forPage').mockReturnValue({
    place: async () => { throw Object.assign(new Error('Personal headphones'), { code: 'UNAVAILABLE' }) },
  })
  const services = fakeIphoneServices({ auth: fakeAuth(owner), data: fakeDataApi(), native })
  services.placeAudioOutput({ visible: true, x: 60, y: 47, width: 315, height: 44, theme: 'light' })
  await Promise.resolve()
  const log = services.device.playbackLog.lines().join('\n')
  expect(log).toContain('output picker unavailable: UNAVAILABLE')
  expect(log).not.toContain('Personal headphones')
  expect(native.audio.calls).toEqual([])
})
