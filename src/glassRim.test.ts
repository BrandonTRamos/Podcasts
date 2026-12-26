import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followScreen, rimShift, rimTargets } from './glassRim'

const BAR = new DOMRect(16, 700, 358, 68)

/** An element drawn from `top`, `height` tall. */
function box(tag: string, top: number, height: number, ...children: Element[]) {
  const element = document.createElement(tag)
  element.getBoundingClientRect = () => new DOMRect(12, top, 366, height)
  element.append(...children)
  return element
}

describe('rimShift', () => {
  it('bends the edge alike all round, and leaves the middle and the outside alone', () => {
    expect(rimShift(-32, 0, 34)).toBeGreaterThan(0)
    expect(rimShift(32, 0, 34)).toBe(rimShift(0, -32, 34))
    expect(rimShift(0, 0, 34)).toBe(0)
    expect(rimShift(35, 0, 34)).toBe(0)
  })
})

describe('rimTargets', () => {
  it('takes the rows under the bar, not the list that holds them', () => {
    const rows = [box('li', 500, 130), box('li', 640, 130), box('li', 770, 130)]
    const screen = box('main', 0, 2000, box('div', 0, 2000, box('h1', 10, 40), box('ul', 60, 1900, ...rows)))
    expect([...rimTargets(screen, BAR)]).toEqual([rows[1]])
  })

  it.each([1, 9])('keeps a %i-row podcast list and its ancestors out of the displacement filter', (count) => {
    const rows = Array.from({ length: count }, (_, i) => box('li', 720 + i * 96, 96))
    const list = box('ul', 720, count * 96, ...rows)
    list.className = 'podcasts'
    const heading = box('div', 672, 48)
    const section = box('section', 672, 48 + count * 96, heading, list)
    const screen = box('main', 0, 2000, section)

    expect([...rimTargets(screen, BAR)]).toEqual([heading])
  })

  it('leaves an open menu and a dialog alone, with the row each is in', () => {
    const words = box('p', 690, 30)
    const menu = box('div', 700, 100)
    menu.className = 'more-actions-panel'
    const dialog = box('div', 0, 800)
    dialog.className = 'dialog-backdrop'
    const screen = box('main', 0, 800, box('li', 680, 100, words, menu), dialog)
    expect([...rimTargets(screen, BAR)]).toEqual([words])
  })
})

describe('followScreen', () => {
  let page: DOMRect
  let row: Element
  let bar: HTMLElement
  let map: SVGFEImageElement
  let stop: () => void

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('innerHeight', 802)
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    })
    page = new DOMRect(0, 0, 390, 1600)
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(1600)
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockImplementation(() => page)

    row = box('li', 690, 130)
    bar = box('nav', 700, 68)
    const bars = box('div', 700, 68, bar)
    bars.className = 'bottom-bars'
    bars.style.bottom = '34px'
    const stage = box('div', 0, 1600, box('main', 0, 1600, row))
    stage.className = 'screen-stage'
    const shell = box('div', 0, 1600, stage, bars)
    shell.className = 'app-shell'
    document.body.append(shell)
    map = document.createElementNS('http://www.w3.org/2000/svg', 'feImage')
    stop = followScreen(bar, map)
    vi.runAllTimers()
  })

  afterEach(() => {
    stop()
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps the bend under the bar as the page scrolls, then rests, and undoes it at the end', () => {
    expect(row).toHaveAttribute('data-glass-rim')
    page = new DOMRect(0, -96, 390, 1600)
    window.dispatchEvent(new Event('scroll'))
    vi.runAllTimers()
    expect(map.getAttribute('y')).toBe('796')
    expect(vi.getTimerCount()).toBe(0)

    stop()
    expect(row).not.toHaveAttribute('data-glass-rim')
  })

  it('stays with the bar while iOS bounces the page, whose bar can report moving with it', () => {
    vi.stubGlobal('scrollY', -39)
    bar.getBoundingClientRect = () => new DOMRect(12, 739, 366, 68)
    bar.parentElement!.getBoundingClientRect = () => new DOMRect(12, 739, 366, 68)
    window.dispatchEvent(new Event('touchmove'))
    vi.runAllTimers()
    // The bar's foot is 34px above the window's: 802 - 34 - 68 = 700, on a page 39px lower.
    expect(map.getAttribute('y')).toBe('661')
  })
})
