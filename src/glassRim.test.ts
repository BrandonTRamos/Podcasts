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

  it.each(['latest-days', 'transcript-cues', 'downloads-list', 'book-list', 'search-results'])(
    'bounds geometry reads on long variable-height %s lists without missing a row or a menu',
    className => {
      let reads = 0
      let top = 0
      const bounds: DOMRect[] = []
      const rows = Array.from({ length: 1024 }, (_, i) => {
        const height = 30 + (i * 17) % 110
        const rect = new DOMRect(12, top, 366, height)
        top += height
        bounds.push(rect)
        const row = document.createElement('li')
        row.getBoundingClientRect = () => { reads++; return rect }
        return row
      })
      const list = box('ol', 0, top, ...rows)
      list.className = className
      const screen = box('main', 0, top, list)
      for (const y of [0, bounds[17].bottom, bounds[512].top - 1, top * 0.8, top - 20]) {
        reads = 0
        const bar = new DOMRect(16, y, 358, 68)
        const expected = rows.filter((_, i) => bounds[i].bottom > bar.top && bounds[i].top < bar.bottom)
        expect([...rimTargets(screen, bar)]).toEqual(expected)
        expect(reads).toBeLessThanOrEqual(16)
      }
      const menu = box('div', bounds[900].top, 44)
      menu.className = 'more-actions-panel'
      rows[900].append(menu)
      const overMenu = new DOMRect(0, bounds[900].top, 358, 10)
      expect([...rimTargets(screen, overMenu)]).toEqual([])
    },
  )

  it('does not assume an animated queue has vertically ordered children', () => {
    const rows = Array.from({ length: 20 }, (_, i) => box('li', i * 100, 100))
    const moved = rows.pop()!
    rows.unshift(moved)
    const list = box('ol', 0, 2000, ...rows)
    list.className = 'queued'
    expect([...rimTargets(box('main', 0, 2000, list), new DOMRect(0, 1900, 390, 44))]).toEqual([moved])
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

  it('skips a long episode list without measuring individual rows', () => {
    const read = vi.fn((index: number) => new DOMRect(12, index * 90, 366, 90))
    const rows = Array.from({ length: 1024 }, (_, i) => {
      const row = document.createElement('li')
      row.getBoundingClientRect = () => read(i)
      return row
    })
    const list = box('ol', 0, rows.length * 90, ...rows)
    list.className = 'episodes tray'
    expect([...rimTargets(box('main', 0, rows.length * 90, list), BAR)]).toEqual([])
    expect(read).not.toHaveBeenCalled()
  })

  it.each([1, 12])('keeps a %i-row episode list and its ancestors out of the displacement filter', count => {
    let bottom = 720
    const rows = Array.from({ length: count }, (_, i) => {
      const height = i % 2 ? 84 : 144
      const row = box('li', bottom, height)
      bottom += height
      return row
    })
    const list = box('ol', 720, bottom - 720, ...rows)
    list.className = 'episodes'
    const view = box('div', 720, bottom - 720, list)
    const tools = box('div', 672, 48)
    const section = box('div', 672, bottom - 672, tools, view)
    const screen = box('main', 0, bottom, section)

    for (const [page, wrapper] of [['podcast', 'show-episodes'], ['podcast preview', 'tray'], ['latest', 'latest-days']]) {
      screen.className = page
      section.className = wrapper
      expect([...rimTargets(screen, BAR)], page).toEqual([tools])
      expect([...rimTargets(screen, new DOMRect(16, bottom - 40, 358, 68))], page).toEqual([])
    }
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
