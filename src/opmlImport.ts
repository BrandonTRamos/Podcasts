import { SUBSCRIBE_DEADLINE_MS } from '../amplify/data/subscribeDeadline'
import { useCallback, useEffect, useRef, useState } from 'react'
import { type OpmlFeed, parseOpml } from './opml'
import type { DataApi } from './services'
import { subscribeAndSettle } from './subscribing'

/** Feeds being subscribed to at once. The backend ingests a few at a time, so more would only wait. */
const IMPORT_CONCURRENCY = 4

/**
 * How long one feed may take to check before it counts as failed, so a
 * request the backend never settles cannot keep the import from finishing.
 * Well past the ingest function's own time limit.
 */
export const FEED_DEADLINE_MS = SUBSCRIBE_DEADLINE_MS

/** Larger files are refused unread. A real export of hundreds of podcasts is well under 1 MB. */
export const MAX_OPML_BYTES = 5 * 1024 * 1024

export type ImportState =
  | { status: 'idle' | 'reading' | 'tooLarge' | 'invalid' | 'empty' }
  | { status: 'importing'; done: number; total: number }
  | { status: 'finished'; added: number; skipped: number; failed: OpmlFeed[] }

/**
 * Imports an OPML file: subscribes to every feed in it, a few at a time, so a
 * long file neither holds up the app nor floods the backend. Podcasts join the
 * library as each is added, through the usual data subscriptions. One import
 * at a time; it runs for as long as the calling component is mounted.
 */
export function useOpmlImport(data: Pick<DataApi, 'subscribeToFeed' | 'observeSubscribeRequest'>) {
  const [state, setState] = useState<ImportState>({ status: 'idle' })
  const running = useRef(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    controller.current = new AbortController()
    return () => {
      controller.current?.abort()
    }
  }, [])

  const importFile = useCallback(
    async (file: File) => {
      const signal = controller.current?.signal
      if (!signal || signal.aborted || running.current) return
      running.current = true
      try {
        if (file.size > MAX_OPML_BYTES) return setState({ status: 'tooLarge' })
        setState({ status: 'reading' })
        let feeds: OpmlFeed[] | null
        try {
          feeds = parseOpml(await file.text())
        } catch {
          feeds = null
        }
        if (signal.aborted) return
        if (!feeds) return setState({ status: 'invalid' })
        if (feeds.length === 0) return setState({ status: 'empty' })

        // Only progress counts change during the import. Keep the failures
        // in file order even when the parallel subscriptions finish out of order.
        const total = feeds.length
        const pending = feeds.values()
        const failed = new Set<OpmlFeed>()
        let added = 0
        let skipped = 0
        setState({ status: 'importing', done: 0, total })
        async function worker() {
          for (const feed of pending) {
            if (signal?.aborted) return
            const { status } = await subscribeAndSettle(data, feed.feedUrl, { deadlineMs: FEED_DEADLINE_MS, signal })
            if (signal?.aborted) return
            if (status === 'subscribed') added++
            else if (status === 'alreadySubscribed') skipped++
            else failed.add(feed)
            setState({ status: 'importing', done: added + skipped + failed.size, total })
          }
        }
        await Promise.all(Array.from({ length: IMPORT_CONCURRENCY }, worker))
        if (!signal.aborted) setState({ status: 'finished', added, skipped, failed: feeds.filter((feed) => failed.has(feed)) })
      } finally {
        running.current = false
      }
    },
    [data],
  )

  return { state, importFile }
}
