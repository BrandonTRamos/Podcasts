import { act, fireEvent, screen } from '@testing-library/react'
import { vi } from 'vitest'
import type { Point } from '../finger'
import { hold } from './ui'

// The library laid out as on an iPhone, three covers to a line, for dragging: jsdom has no layout.

const LEFT = 20
const TOP = 100
const HEADING = 50
const CELL = { width: 100, height: 130 }
const ACROSS = 3

/** The covers of a list the listener sees, with the gap a dragged one leaves among them. */
const visibleCells = (list: Element) => Array.from(list.querySelectorAll<HTMLElement>(':scope > li:not([hidden])'))

/** Where everything in the library is now, from the top: each section's heading, then its lines of covers. */
function layOut() {
  const places = new Map<Element, DOMRect>()
  const width = ACROSS * CELL.width
  let y = TOP
  const row = (element: Element, height: number) => {
    places.set(element, new DOMRect(LEFT, y, width, height))
    y += height
  }
  for (const element of Array.from(document.querySelectorAll('main h2, main section p, main ul'))) {
    if (element.matches('h2')) row(element.parentElement!, HEADING)
    else if (element.matches('p')) row(element, HEADING)
    else {
      const cells = visibleCells(element)
      cells.forEach((cell, index) => {
        const left = LEFT + (index % ACROSS) * CELL.width
        places.set(cell, new DOMRect(left, y + Math.floor(index / ACROSS) * CELL.height, CELL.width, CELL.height))
      })
      row(element, Math.ceil(cells.length / ACROSS) * CELL.height)
    }
  }
  return places
}

/** Measures the library as a grid until `vi.restoreAllMocks`. */
export function stubLibraryGrid() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return layOut().get(this) ?? new DOMRect()
  })
}

/** A point on a cover, in its left or its right half. */
export function on(cell: Element, half: 'left' | 'right' = 'left'): Point {
  const { left, top, width, height } = cell.getBoundingClientRect()
  return { x: left + width * (half === 'left' ? 0.2 : 0.8), y: top + height / 2 }
}

/** The empty place after a list's last cover, on the same line. */
export function pastTheEndOf(list: string): Point {
  const last = visibleCells(screen.getByRole('list', { name: list })).at(-1)!
  const { right, top } = last.getBoundingClientRect()
  return { x: right + CELL.width / 2, y: top + CELL.height / 2 }
}

const touch = ({ x, y }: Point) => ({ clientX: x, clientY: y })
export const fingerAt = (at: Point) => ({ touches: [touch(at)], changedTouches: [touch(at)] })

/** Holds a cover until it lifts, and drags it to each point in turn, without letting go. */
export async function holdAndMove(cell: HTMLElement, ...to: Point[]) {
  fireEvent.touchStart(cell, fingerAt(on(cell)))
  await hold()
  for (const point of to) fireEvent.touchMove(cell, fingerAt(point))
}

/** Lets go of the cover held, and lets what follows happen. */
export async function letGo(cell: HTMLElement, at: Point = { x: 0, y: 0 }) {
  fireEvent.touchEnd(cell, { touches: [], changedTouches: [touch(at)] })
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
}

export async function holdAndDrag(cell: HTMLElement, to: Point) {
  await holdAndMove(cell, to)
  await letGo(cell, to)
}

/** A list's covers as shown: titles, and "gap" where the dragged podcast would land. */
export const shownIn = (list: string) =>
  visibleCells(screen.getByRole('list', { name: list })).map((cell) =>
    cell.getAttribute('aria-hidden') ? 'gap' : (cell.querySelector('.podcast-title')?.textContent ?? ''),
  )
