import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Tab } from './TabBar'

/** Left-to-right order of top-level tabs, matching the tab bar, for directional wipes. */
export const TAB_ORDER: readonly Tab[] = ['library', 'latest', 'queue', 'downloads', 'search']

/** Whether to run smooth transitions: the browser supports Web Animations and the listener hasn't asked for reduced motion. */
export function animates(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Element !== 'undefined' &&
    typeof Element.prototype.animate === 'function' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

/** How an incoming screen enters when navigating from one screen to another. */
export type ScreenTransition =
  | 'none'
  | 'wipe-from-right'
  | 'wipe-from-left'
  | 'push'
  | 'pop'
  | 'sheet-up'
  | 'sheet-down'
  | 'drop-in'
  | 'fade'

/** Enough of a screen's position in the app to choose how moving to the next one should animate. */
export interface ScreenSnapshot {
  nowPlayingOpen: boolean
  screenName: Tab | 'podcast' | 'preview' | 'episode' | 'settings'
  tab: Tab | null
  /** True when the episode screen was opened directly over Now Playing. */
  fromNowPlaying?: boolean
}

/** Chooses the spatial transition between two screens so every move reflects where it leads. */
export function screenTransition(prev: ScreenSnapshot | null, next: ScreenSnapshot): ScreenTransition {
  if (!prev) return 'none'
  if (prev.nowPlayingOpen && next.nowPlayingOpen) return 'none'

  // Opening Now Playing: slides up like a sheet, or pops back when returning from its show notes.
  if (!prev.nowPlayingOpen && next.nowPlayingOpen) {
    return prev.screenName === 'episode' && prev.fromNowPlaying ? 'pop' : 'sheet-up'
  }

  // Leaving Now Playing: pushes into show notes, or settles back down to the screen underneath.
  if (prev.nowPlayingOpen && !next.nowPlayingOpen) {
    return next.screenName === 'episode' && next.fromNowPlaying ? 'push' : 'sheet-down'
  }

  // Leaving an episode screen: back pops left, another tab wipes directionally, settings drops in.
  if (prev.screenName === 'episode' && next.screenName !== 'episode') {
    if (next.screenName === 'settings') return 'drop-in'
    if (next.tab !== null && prev.tab !== null && next.tab !== prev.tab) return tabWipe(prev.tab, next.tab)
    return 'pop'
  }

  // Opening an episode screen from anywhere drills forward.
  if (next.screenName === 'episode') return 'push'

  // Settings floats from the gear at the top right.
  if (next.screenName === 'settings') return prev.screenName === 'settings' ? 'none' : 'drop-in'
  if (prev.screenName === 'settings') return 'fade'

  // Opening a podcast or preview drills forward (or wipes if jumping across tabs).
  if (next.screenName === 'podcast' || next.screenName === 'preview') {
    if (prev.screenName === 'library' || prev.screenName === 'search' || prev.screenName === 'preview') return 'push'
    return 'fade'
  }

  // Leaving a podcast or preview: back to its own tab pops left, jumping to another tab wipes directionally.
  if (prev.screenName === 'podcast' || prev.screenName === 'preview') {
    if (next.tab !== null && prev.tab !== null && next.tab !== prev.tab) return tabWipe(prev.tab, next.tab)
    return 'pop'
  }

  // Switching between top-level tabs wipes along the tab bar's left-to-right order.
  if (prev.tab !== null && next.tab !== null && prev.tab !== next.tab) {
    return tabWipe(prev.tab, next.tab)
  }

  return 'none'
}

function tabWipe(from: Tab, to: Tab): 'wipe-from-right' | 'wipe-from-left' {
  return TAB_ORDER.indexOf(to) > TAB_ORDER.indexOf(from) ? 'wipe-from-right' : 'wipe-from-left'
}

/** Where a mounted-on-demand element is in its enter / rest / exit cycle. */
export type PresencePhase = 'entering' | 'open' | 'closing'

/**
 * Keeps an element mounted briefly while it animates out when `open` turns false,
 * and steps through an initial `entering` frame when `open` turns true so CSS
 * transitions start reliably on WebKit/iOS. When animations are disabled (jsdom
 * tests or reduced motion), mounts and unmounts synchronously on the same render.
 */
export function usePresence(
  open: boolean,
  durationMs = 240,
  immediate = false,
): { present: boolean; phase: PresencePhase } {
  const canAnimate = !immediate && animates()
  const [prevOpen, setPrevOpen] = useState(open)
  const [present, setPresent] = useState(open)
  const [phase, setPhase] = useState<PresencePhase>(open ? 'open' : 'entering')

  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setPresent(true)
      setPhase(canAnimate && !present ? 'entering' : 'open')
    } else if (canAnimate) {
      setPhase('closing')
    } else {
      setPresent(false)
      setPhase('entering')
    }
  }

  useEffect(() => {
    if (!present) return
    if (phase === 'entering') {
      let frame2 = 0
      const frame1 = requestAnimationFrame(() => {
        frame2 = requestAnimationFrame(() => setPhase('open'))
      })
      return () => {
        cancelAnimationFrame(frame1)
        cancelAnimationFrame(frame2)
      }
    }
    if (phase === 'closing') {
      const timer = window.setTimeout(() => setPresent(false), durationMs)
      return () => window.clearTimeout(timer)
    }
  }, [present, phase, durationMs])

  return { present, phase }
}

/**
 * Like `usePresence`, but retains the last truthy value while closing so a
 * dialog or sheet keeps its heading and details intact while it fades out.
 */
export function useRetainedPresence<T>(
  value: T | null | undefined | false,
  durationMs = 220,
): { value: T; phase: PresencePhase } | null {
  const open = value !== null && value !== undefined && value !== false
  const { present, phase } = usePresence(open, durationMs)
  const [retained, setRetained] = useState<T | null>(open ? value : null)
  if (open && value !== retained) {
    setRetained(value)
  }
  if (!present || retained === null) return null
  return { value: open ? value : retained, phase }
}

/**
 * Measures the active item inside a horizontal pill bar (tab bar or segmented
 * control) and drives `--pill-x` and `--pill-w` on the container so its
 * indicator pill glides smoothly between items. No-ops cleanly when layout
 * sizes are 0 (e.g. jsdom), leaving the static CSS active background as the
 * fallback.
 */
export function useSlidingPill<T extends HTMLElement>(
  activeSelector: string,
  activeKey: string | number | null,
): RefObject<T | null> {
  const container = useRef<T>(null)
  const selectorRef = useRef(activeSelector)
  const frameRef = useRef(0)
  const lastGeometryRef = useRef<{ left: number; width: number } | null>(null)

  const sync = useRef((allowAnimate: boolean) => {
    const el = container.current
    if (!el) return
    const active = el.querySelector<HTMLElement>(selectorRef.current)
    if (!active) {
      el.dataset.pillHidden = 'true'
      return
    }
    const width = active.offsetWidth
    if (width <= 0) return
    const left = active.offsetLeft
    const wasReady = el.dataset.pill === 'ready'
    const last = lastGeometryRef.current
    if (wasReady && !allowAnimate && !el.dataset.pillHidden && last?.left === left && last?.width === width) {
      return
    }
    lastGeometryRef.current = { left, width }
    if (!allowAnimate) {
      delete el.dataset.pillAnimate
    }
    el.style.setProperty('--pill-x', `${left}px`)
    el.style.setProperty('--pill-w', `${width}px`)
    delete el.dataset.pillHidden
    if (!wasReady) {
      el.dataset.pill = 'ready'
    }
    if ((!wasReady || !allowAnimate) && animates()) {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = requestAnimationFrame(() => {
        el.dataset.pillAnimate = 'true'
      })
    }
  })

  useLayoutEffect(() => {
    selectorRef.current = activeSelector
    sync.current(true)
  }, [activeSelector, activeKey])

  useLayoutEffect(() => {
    const el = container.current
    if (!el || typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(frameRef.current)
    }
    const observer = new ResizeObserver(() => {
      sync.current(false)
    })
    observer.observe(el)
    return () => {
      cancelAnimationFrame(frameRef.current)
      observer.disconnect()
    }
  }, [])

  return container
}
