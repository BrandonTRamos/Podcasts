import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Device } from './services'

export interface AdSkipping {
  eligible: boolean
  /** A fresh server approval for this login, after session renewal or a manual refresh. */
  approval: number
  refresh(): void
  enabled: boolean
  choose(enabled: boolean): void
}

/** Both records live in the mounted library. Only the local controls may rely
 * on the last answer while offline. Media grants always require a server check. */
export function useAdSkipping(
  { storage, isOnline, watchConnectivity }: Device,
  apply: (enabled: boolean) => void,
  read?: () => Promise<boolean>,
): AdSkipping {
  const [access, setAccess] = useState(() => ({ eligible: storage.get('adSkippingEligible') === 'yes', approval: 0 }))
  // The keychain can reveal the library after mount. Don't lock in the
  // default before its saved choice is readable.
  const [choice, setChoice] = useState<boolean>()
  const enabled = choice ?? storage.get('automaticAdSkipping') !== 'off'
  // Reapply the current choice after each accepted access refresh. Native playback
  // may have rejected the cached setting even when eligibility hasn't changed.
  useLayoutEffect(() => apply(access.eligible && enabled), [apply, access, enabled])
  const revision = useRef(0)
  const refresh = useCallback(() => {
    const request = ++revision.current
    if (!read || !isOnline()) return
    void read().then((allowed) => {
      if (request !== revision.current) return
      setAccess({ eligible: allowed, approval: allowed ? request : 0 })
      try {
        if (allowed) storage.set('adSkippingEligible', 'yes')
        else storage.remove('adSkippingEligible')
      } catch {
        // A full device can still use the current answer for this session.
      }
    }).catch(() => {
      // Keep the offline controls, but an old approval can't authorize another online index.
      if (request === revision.current) setAccess(previous => previous.approval ? { ...previous, approval: 0 } : previous)
    })
  }, [storage, isOnline, read])
  useEffect(() => {
    if (!read) return
    refresh()
    // The session also signals connectivity after foreground token renewal.
    return watchConnectivity(refresh)
  }, [read, watchConnectivity, refresh])
  function choose(next: boolean) {
    setChoice(next)
    try {
      storage.set('automaticAdSkipping', next ? 'on' : 'off')
    } catch {
      // As for theme, keep the choice for this session when storage is full.
    }
  }
  return { ...access, enabled, choose, refresh }
}
