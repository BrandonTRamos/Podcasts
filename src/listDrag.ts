import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Point } from './finger'
import { animates } from './motion'
import { usePressToDrag } from './pressToDrag'

/** Something being dragged through a list. `Target` says where it would land, in the list's own terms. */
export interface ListDrag<Item, Target> {
  item: Item
  /** The row it was picked up from: its `data-flip` key. */
  row: string
  /** Where it was picked up from. */
  origin: Target
  /** Where on the row it was held, from its left and top. */
  grab: Point
  left: number
  width: number
  height: number
  target: Target
  /** Let go: it is gliding into its place. */
  settling: boolean
}

/** A place to drop, measured where the page lays it out (in page coordinates, unmoved by animation). */
export interface Zone {
  /** The `data-` attributes of the element it is. */
  data: DOMStringMap
  left: number
  right: number
  top: number
  bottom: number
}

/** How close to the edges of what can be seen a drag scrolls the page. */
const EDGE_PX = 72
const SLIDE = { duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }

/**
 * Press something in a list and drag it to another place. Places to drop
 * carry `data-drop`, with whatever else `targetAt` needs to tell them apart;
 * the gap the dragged row would fill has `data-drop="gap"`. Whatever should
 * slide when the gap moves carries `data-flip` (a key unique in the list), one
 * inside another alike. A row is bound by its own `data-flip` key, on itself
 * or on a handle in it.
 *
 * The lifted row follows the finger, up and down only unless the list is a grid
 * (`across`), without React rendering; the list renders
 * only when where it would land changes, and everything that moves then slides
 * there. Let go, it glides into its place. Near the top or the bottom, the
 * page scrolls.
 *
 * The row pressed must stay in the page, if out of sight, for as long as
 * `drag` is set: its touch is no longer heard once it has left.
 */
export function useListDrag<Item, Target>({
  container,
  press,
  covered,
  pickUp,
  targetAt,
  same,
  landsOn,
  onDrop,
  dropOnRelease = false,
  across = false,
}: {
  container: RefObject<HTMLElement | null>
  press?: Parameters<typeof usePressToDrag>[1]
  /** How much of the screen's top and bottom is hidden under bars, in pixels. */
  covered: () => { top: number; bottom: number }
  /** What is in the row with this key, and where that is. */
  pickUp: (row: string, element: HTMLElement) => { item: Item; origin: Target } | undefined
  /** Where it would land with the finger at `at` (in page coordinates), or null if nowhere new. */
  targetAt: (zones: Zone[], at: Point, drag: ListDrag<Item, Target>) => Target | null
  same: (a: Target, b: Target) => boolean
  /** What it shrinks into when it lands where there is no gap to fill. */
  landsOn?: (root: HTMLElement, target: Target) => HTMLElement | undefined
  /** Not called for a drop where it was picked up. */
  onDrop: (item: Item, target: Target, origin: Target) => void
  /** Whether to drop as the finger lifts, rather than once the row has glided into place. */
  dropOnRelease?: boolean
  /** Whether what is lifted follows the finger across too, as through a grid. */
  across?: boolean
}) {
  type Drag = ListDrag<Item, Target>
  const [drag, setDrag] = useState<Drag | null>(null)
  const current = useRef<Drag | null>(null)
  const point = useRef<Point>({ x: 0, y: 0 })
  const ghost = useRef<HTMLDivElement>(null)
  const zones = useRef<Zone[]>([])
  /** Where everything that slides showed before the render about to happen, to slide from. */
  const before = useRef<Map<string, Point> | null>(null)
  /** Whether the lifted card is gliding into place, let go. */
  const gliding = useRef(false)
  const latest = useRef({ covered, onDrop, retarget: () => {} })

  function set(next: Drag | null) {
    current.current = next
    setDrag(next)
  }

  /** Where the lifted card shows from the left, under the finger or in its list. */
  const leftOf = (now: Drag) => (across ? point.current.x - now.grab.x : now.left)

  function placeGhost() {
    const now = current.current
    if (ghost.current && now && !now.settling) {
      ghost.current.style.transform = `translate3d(${leftOf(now)}px, ${point.current.y - now.grab.y}px, 0)`
    }
  }

  function retarget() {
    const now = current.current
    if (!now || now.settling) return
    const target = targetAt(zones.current, { x: point.current.x + window.scrollX, y: point.current.y + window.scrollY }, now)
    if (target === null || same(target, now.target)) return
    before.current = positions(container.current)
    set({ ...now, target })
  }

  function drop({ item, origin, target }: Drag) {
    if (!same(origin, target)) latest.current.onDrop(item, target, origin)
  }

  /** The row shows in its place, sliding from where the lifted card left it. */
  function finish() {
    const now = current.current
    if (!now) return
    gliding.current = false
    before.current = positions(container.current, { [now.row]: 'gap' })
    set(null)
    if (!dropOnRelease) drop(now)
  }

  useEffect(() => {
    latest.current = { covered, onDrop, retarget }
  })

  const bind = usePressToDrag({
    start(row, element, at) {
      const lifted = element.closest<HTMLElement>('[data-flip]') ?? element
      const found = current.current ? undefined : pickUp(row, lifted)
      if (!found) return
      const rect = lifted.getBoundingClientRect()
      point.current = at
      set({
        ...found,
        row,
        grab: { x: at.x - rect.left, y: at.y - rect.top },
        left: rect.left,
        width: rect.width,
        height: rect.height,
        target: found.origin,
        settling: false,
      })
    },
    move(at) {
      point.current = at
      placeGhost()
      retarget()
    },
    end(dropped) {
      const now = current.current
      if (!now || now.settling) return
      before.current = positions(container.current)
      if (dropped && dropOnRelease) drop(now)
      set({ ...now, target: dropped ? now.target : now.origin, settling: true })
    },
  }, press)

  // After each render while dragging: slide what moved, measure where to drop, and when let go, glide into place.
  useLayoutEffect(() => {
    const root = container.current
    const first = before.current
    before.current = null
    const now = current.current
    if (!root || (!first && !now)) return
    const last = layout(root)
    if (first && animates()) {
      const places = new Map(last.flips)
      for (const [element, to] of last.flips) {
        const from = first.get(element.dataset.flip!)
        if (from === undefined) continue
        // What it sits in (a row in its section) carries it as that slides: it slides only the rest of its way.
        const holder = element.parentElement?.closest<HTMLElement>('[data-flip]')
        const holderFrom = holder ? first.get(holder.dataset.flip!) : undefined
        const holderTo = holder ? places.get(holder) : undefined
        const carried = holderFrom && holderTo ? { x: holderFrom.x - holderTo.x, y: holderFrom.y - holderTo.y } : { x: 0, y: 0 }
        const x = from.x - to.x - carried.x
        const y = from.y - to.y - carried.y
        if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue
        element.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], SLIDE)
      }
    }
    if (!now) return
    zones.current = last.zones
    placeGhost()
    if (now.settling && !gliding.current) {
      gliding.current = true
      settle(root, now, ghost.current, landsOn?.(root, now.target), leftOf(now), finish)
    }
  })

  const dragging = drag !== null && !drag.settling

  // Near the edges of what can be seen, the page scrolls, and what is under the finger changes with it.
  useEffect(() => {
    if (!dragging) return
    const hidden = latest.current.covered()
    const top = hidden.top + EDGE_PX
    let frame = requestAnimationFrame(function scroll() {
      const { y } = point.current
      const bottom = window.innerHeight - hidden.bottom - EDGE_PX
      const by = y < top ? y - top : y > bottom ? y - bottom : 0
      if (by !== 0) {
        window.scrollBy(0, Math.max(-14, Math.min(14, by / 5)))
        latest.current.retarget()
      }
      frame = requestAnimationFrame(scroll)
    })
    return () => cancelAnimationFrame(frame)
  }, [dragging])

  return { drag, bind, ghost }
}

/** The corner of something on the screen, in page coordinates. */
const onPage = (rect: DOMRect): Point => ({ x: rect.left + window.scrollX, y: rect.top + window.scrollY })

/** Where each thing that slides shows now, animation included, by its `data-flip` key; `alias` takes another's place. */
function positions(root: HTMLElement | null, alias: Record<string, string> = {}): Map<string, Point> {
  const shown = new Map<string, Point>()
  if (!root) return shown
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('[data-flip]'))) {
    const rect = element.getBoundingClientRect()
    if (rect.height > 0) shown.set(element.dataset.flip!, onPage(rect))
  }
  for (const [key, as] of Object.entries(alias)) {
    const at = shown.get(as)
    if (at) shown.set(key, at)
  }
  return shown
}

/**
 * Where everything lies once laid out, with any slide still going stopped: what
 * slides, and the places to drop.
 */
function layout(root: HTMLElement): { flips: [HTMLElement, Point][]; zones: Zone[] } {
  const sliding = Array.from(root.querySelectorAll<HTMLElement>('[data-flip]'))
  for (const element of sliding) for (const animation of element.getAnimations?.() ?? []) animation.cancel()
  const flips: [HTMLElement, Point][] = []
  for (const element of sliding) flips.push([element, onPage(element.getBoundingClientRect())])
  const zones: Zone[] = []
  for (const element of Array.from(root.querySelectorAll<HTMLElement>('[data-drop]'))) {
    const rect = element.getBoundingClientRect()
    if (rect.height === 0) continue
    const { x: left, y: top } = onPage(rect)
    zones.push({ data: element.dataset, left, right: left + rect.width, top, bottom: top + rect.height })
  }
  return { flips, zones }
}

/**
 * Glides the lifted card into the gap it leaves for itself, or if there is
 * none, fades it into `otherwise` from where it is across (`left`), then
 * finishes the drag.
 */
function settle(
  root: HTMLElement,
  drag: ListDrag<unknown, unknown>,
  card: HTMLElement | null,
  otherwise: HTMLElement | undefined,
  left: number,
  finish: () => void,
) {
  const gap = root.querySelector<HTMLElement>('[data-drop="gap"]')
  const into = gap ?? otherwise
  if (!card || !into || !animates()) return finish()
  const rect = into.getBoundingClientRect()
  const lands = gap !== null
  const glide = card.animate(
    [
      { transform: card.style.transform, opacity: 1 },
      {
        transform: `translate3d(${lands ? rect.left : left}px, ${lands ? rect.top : rect.top + rect.height / 2 - drag.height / 2}px, 0) scale(${lands ? 1 : 0.85})`,
        opacity: lands ? 1 : 0,
      },
    ],
    { ...SLIDE, duration: 200, fill: 'forwards' },
  )
  card.firstElementChild?.animate([{}, { transform: 'none', boxShadow: 'none' }], { ...SLIDE, duration: 200, fill: 'forwards' })
  glide.onfinish = finish
  glide.oncancel = finish
}
