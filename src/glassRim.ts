/** How strongly the edge bends what is under it, in pixels, at the filter's `scale`. */
export const RIM_SCALE = 10

/** How far towards the middle of the capsule to sample, as a fraction of the distance from it. 0 outside, and in the clear middle. */
export function rimShift(dx: number, dy: number, radius: number): number {
  const distance = Math.hypot(dx, dy)
  const depth = radius - distance
  if (depth < 0 || depth >= 18 || distance === 0) return 0
  return (4.75 * Math.max(0, 1 - depth / 16) ** 1.7 + 0.6 * Math.sin((Math.PI * depth) / 18)) / distance
}

/** A picture of the capsule's bending, for an SVG displacement filter: red is across, green is down, and grey is none. */
export function rimMap(width: number, height: number): string | null {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  const map = context.createImageData(width, height)
  const radius = height / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - Math.max(radius, Math.min(width - radius, x))
      const dy = y - radius
      const shift = (255 * rimShift(dx, dy, radius)) / RIM_SCALE
      const at = (y * width + x) * 4
      map.data[at] = 128 - dx * shift
      map.data[at + 1] = 128 - dy * shift
      map.data[at + 3] = 255
    }
  }
  context.putImageData(map, 0, 0)
  return canvas.toDataURL()
}

/**
 * Filters pin fixed descendants and put open menus behind later rows. WebKit
 * can also blank a library cover or an entire episode row as the rim
 * crosses it. Keep those lists and their parents out of the filter.
 */
const UNFILTERED = '.backdrop, .dialog-backdrop, .confirm-sheet, .more-actions-panel, .dragged-podcast, .dragged-episode, [role="dialog"], .podcasts, .episodes'

/** An element taller than this is filtered by its parts, as a filter over a whole list is slow and loses sharpness. */
const TALLEST_PX = 320

// These lists lay out every child vertically in document order. The queue
// can reorder and hide rows during a drag, so it uses the general walk.
const STACKS = '.latest-days, .transcript-cues, .downloads-list, .book-list, .search-results'

/** The parts of the screen under the bar: rows and cards, not the lists that hold them. */
export function rimTargets(screen: Element, bar: DOMRect): Set<Element> {
  const targets = new Set<Element>()
  const look = (parent: Element) => {
    const children = parent.children
    let first = 0
    let end = children.length
    const ordered = end > 8 && parent.matches(STACKS)
    if (ordered) {
      // Variable row heights, including open menus. Find the first possible
      // overlap without forcing layout reads for the rest of a long feed.
      while (first < end) {
        const middle = (first + end) >>> 1
        if (children[middle].getBoundingClientRect().bottom <= bar.top) first = middle + 1
        else end = middle
      }
    }
    for (let i = first; i < children.length; i++) {
      const item = children[i]
      const rect = item.getBoundingClientRect()
      if (ordered && rect.top >= bar.bottom) break
      if (rect.bottom <= bar.top || rect.top >= bar.bottom || rect.width === 0) continue
      if (item.matches(UNFILTERED)) continue
      if (item.childElementCount > 0 && (rect.height > TALLEST_PX || item.querySelector(UNFILTERED))) look(item)
      else targets.add(item)
    }
  }
  look(screen)
  return targets
}

/**
 * Where the bar is over the document. While iOS bounces the page past an end,
 * the page and the fixed bar can report different origins, so then the bar is
 * placed from the foot of the window, where it is fixed.
 */
function measure(bar: HTMLElement) {
  const rect = bar.getBoundingClientRect()
  const root = document.documentElement
  const origin = root.getBoundingClientRect()
  const furthest = Math.max(0, root.scrollHeight - window.innerHeight)
  let scroll = -origin.top
  if (scroll === 0 && window.scrollY < 0) scroll = window.scrollY
  if (scroll === furthest && window.scrollY > furthest) scroll = window.scrollY

  const dock = scroll < 0 || scroll > furthest ? bar.closest('.bottom-bars') : null
  const top = dock
    ? window.innerHeight - (parseFloat(getComputedStyle(dock).bottom) || 0) - (dock.getBoundingClientRect().bottom - rect.top)
    : rect.top
  const y = top + scroll
  return { over: new DOMRect(rect.left, y + origin.top, rect.width, rect.height), x: rect.left - origin.left, y }
}

/**
 * Bends the screen at the bar's edge, as glass does, by filtering the parts of
 * it that are under the bar. WebKit ignores a displacement filter given to
 * `backdrop-filter`, so the screen itself is filtered, with the `map` kept
 * under the bar. The map is placed as WebKit has it, from the page's corner, so
 * other browsers show no bend, or one out of place. Returns what stops it.
 */
export function followScreen(bar: HTMLElement, map: SVGFEImageElement): () => void {
  const shell = bar.closest('.app-shell')
  if (!shell) return () => {}
  let bent = new Set<Element>()
  const bend = (next: Set<Element>) => {
    for (const element of bent) if (!next.has(element)) element.removeAttribute('data-glass-rim')
    for (const element of next) if (!bent.has(element)) element.setAttribute('data-glass-rim', '')
    bent = next
  }

  let frame = 0
  let dirty = true
  const update = () => {
    frame = 0
    if (document.visibilityState === 'hidden') return
    const stage = shell.querySelector('.screen-stage')
    const screen = stage?.querySelector('main')
    const { over, x, y } = measure(bar)
    // A screen sliding in, or swiped from the edge, is off its place, and a drag moves rows by itself.
    const moving = stage?.getAnimations?.().length || stage?.hasAttribute('data-edge-swipe') || screen?.classList.contains('dragging')
    if (!screen || moving || over.width === 0) return bend(new Set())
    const movedX = map.getAttribute('x') !== String(x)
    const movedY = map.getAttribute('y') !== String(y)
    if (movedX) map.setAttribute('x', String(x))
    if (movedY) {
      map.setAttribute('y', String(y))
      // Check the scroll offset once more for iOS momentum. If the offset
      // settled and nothing changed, the previous row measurements still hold.
      frame = requestAnimationFrame(update)
    }
    if (dirty || movedX || movedY) bend(rimTargets(screen, over))
    dirty = false
  }
  const schedule = () => {
    dirty = true
    if (!frame) frame = requestAnimationFrame(update)
  }

  const sizes = new ResizeObserver(schedule)
  sizes.observe(shell)
  sizes.observe(bar)
  const changes = new MutationObserver(schedule)
  for (const part of Array.from(shell.children)) {
    if (!part.contains(bar)) {
      changes.observe(part, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'data-edge-swipe'] })
    }
  }
  const listeners = new AbortController()
  const options = { signal: listeners.signal, passive: true }
  for (const event of ['scroll', 'resize', 'pageshow', 'touchmove', 'touchend', 'touchcancel']) {
    window.addEventListener(event, schedule, options)
  }
  for (const event of ['scroll', 'resize']) window.visualViewport?.addEventListener(event, schedule, options)
  for (const event of ['animationend', 'animationcancel', 'transitionend']) shell.addEventListener(event, schedule, options)
  document.addEventListener('visibilitychange', schedule, options)
  schedule()

  return () => {
    listeners.abort()
    changes.disconnect()
    sizes.disconnect()
    cancelAnimationFrame(frame)
    bend(new Set())
  }
}
