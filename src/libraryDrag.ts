import { type RefObject, useEffect, useRef } from 'react'
import { type ListDrag, useListDrag, type Zone } from './listDrag'
import type { Podcast } from './services'

/** Where a dragged podcast would land: a section of the library, and its place in that section's list. */
export interface DropTarget {
  section: string
  /** Counted in the section's list with the dragged podcast left out. */
  index: number
}

/**
 * A podcast being dragged through the library. Its row's key is one of its
 * own for each row, for a podcast shown twice (as a favorite).
 */
export type LibraryDrag = ListDrag<Podcast, DropTarget>

/** How long a podcast held over a closed section's heading takes to open it. */
const OPEN_AFTER_MS = 700
const TAB_BAR_PX = 96

/**
 * Press and hold a podcast in the library to drag it to another place in its
 * list, or into another section, as `useListDrag` does. Rows mark themselves
 * as places to drop with `data-drop="row"` (with `data-section` and
 * `data-index`), and headings with `data-drop="heading"`, which put it first
 * in that section. A section's tray slides, as the rows in it do.
 *
 * Held over a closed section's heading a moment, the section opens. A podcast
 * drops only in the sections `accepts` allows for the one it came from. The
 * move is made once the podcast has glided into its place.
 */
export function useLibraryDrag({
  container,
  podcastOf,
  accepts = () => true,
  isOpen,
  onOpenSection,
  onDrop,
}: {
  container: RefObject<HTMLElement | null>
  /** The podcast in the row with this key, and its section's key. */
  podcastOf: (row: string) => { podcast: Podcast; section: string } | undefined
  /** Whether a podcast from section `from` may drop in section `to`. */
  accepts?: (from: string, to: string) => boolean
  isOpen: (section: string) => boolean
  onOpenSection: (section: string) => void
  onDrop: (podcast: Podcast, from: string, target: DropTarget) => void
}) {
  const { drag, bind, ghost } = useListDrag<Podcast, DropTarget>({
    container,
    covered: () => ({ top: 0, bottom: TAB_BAR_PX }),
    pickUp(row, element) {
      const found = podcastOf(row)
      return found && { item: found.podcast, origin: { section: found.section, index: Number(element.dataset.index ?? 0) } }
    },
    targetAt: (zones, y, { origin }) => targetAt(zones.filter(({ data }) => accepts(origin.section, data.section ?? '')), y),
    same: (a, b) => a.section === b.section && a.index === b.index,
    landsOn: (root, target) =>
      Array.from(root.querySelectorAll<HTMLElement>('[data-drop="heading"]')).find(
        (element) => element.dataset.section === target.section,
      ),
    onDrop: (podcast, target, origin) => onDrop(podcast, origin.section, target),
  })
  const latest = useRef({ onOpenSection })
  useEffect(() => {
    latest.current = { onOpenSection }
  })

  // Held over a closed section's heading, the section opens, to place it among the section's podcasts.
  const over =
    drag !== null &&
    !drag.settling &&
    drag.target.index === 0 &&
    drag.target.section !== drag.origin.section &&
    !isOpen(drag.target.section)
      ? drag.target.section
      : null
  useEffect(() => {
    if (over === null) return
    const timer = window.setTimeout(() => latest.current.onOpenSection(over), OPEN_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [over])

  return { drag, bind, ghost }
}

/** Where it would be dropped with the finger at `y` (in page coordinates), or null if nowhere new. */
function targetAt(zones: Zone[], y: number): DropTarget | null {
  const zone = zones.find((z) => y >= z.top && y < z.bottom)
  if (!zone) return null
  const { drop, section = '', index = '0' } = zone.data
  if (drop === 'heading') return { section, index: 0 }
  if (drop === 'row') return { section, index: Number(index) + (y < (zone.top + zone.bottom) / 2 ? 0 : 1) }
  return null
}
