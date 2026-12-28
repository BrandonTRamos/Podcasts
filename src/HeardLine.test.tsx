import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { HeardLine } from './HeardLine'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('skips subpixel paints while advancing and redraws at a rewind, resize and the exact end', () => {
  let resize!: (entries: { contentRect: { width: number } }[]) => void
  const disconnect = vi.fn()
  vi.stubGlobal('devicePixelRatio', 2)
  vi.stubGlobal('ResizeObserver', class {
    constructor(report: typeof resize) { resize = report }
    observe() {}
    disconnect = disconnect
  })
  let move!: () => void
  const stop = vi.fn()
  const player = { subscribe(listener: () => void) { move = listener; return stop } }
  let seconds = 0
  const view = render(<HeardLine player={player} position={() => seconds} duration={3600} />)
  const bar = view.container.querySelector('progress')!
  resize([{ contentRect: { width: 300 } }])
  const paints = vi.spyOn(bar, 'value', 'set')
  for (let n = 1; n <= 120; n++) {
    seconds = n / 2
    move()
  }
  expect(paints).toHaveBeenCalledTimes(10)
  seconds = 59.75
  move()
  expect(bar.value).toBe(seconds)
  seconds = 60.1
  resize([{ contentRect: { width: 400 } }])
  expect(bar.value).toBe(seconds)
  seconds = 3599.9
  move()
  seconds = 3600
  move()
  expect(bar.value).toBe(seconds)
  view.unmount()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(stop).toHaveBeenCalledOnce()
})
