import { bookCovers, type BookCovers } from './useBookCover'
import { useBookDownloads } from './useBookDownloads'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Player } from './services'
import type { Book, BookService, BookState, Shelf } from './books'

export function useBooks(service: BookService | undefined, online: boolean, player: Player) {
  // Settings and Library share this state. Disconnect supersedes even a refresh already returning to the page.
  const [saved, setSaved] = useState<{ service: BookService; catalog: Shelf; covers: BookCovers }>()
  const current = saved?.service === service ? saved : undefined
  const catalog = current?.catalog
  // A refresh keeps the same private connection. A new login, even to a
  // library with the same display name, must never see the previous covers.
  function accept(source: BookService, shelf: Shelf, replace = false) {
    setSaved(before => ({
      service: source, catalog: shelf,
      covers: !replace && before?.service === source ? before.covers : bookCovers(source),
    }))
  }
  const [busy, setBusy] = useState(true)
  const [places, setPlaces] = useState(() => new Map<string, BookState>())
  const bookChanged = useCallback((change: BookState) => {
    setPlaces((current) => {
      const previous = current.get(change.bookId)
      if (
        previous &&
        (previous.at > change.at ||
          (previous.at === change.at && previous.position === change.position && previous.finished === change.finished))
      ) {
        return current
      }
      return new Map(current).set(change.bookId, change)
    })
  }, [])
  const generation = useRef(0)
  const changingConnection = useRef(false)
  async function run(action: 'refresh' | 'connect' | 'disconnect'): Promise<Shelf | undefined> {
    if (!service) return action === 'disconnect' ? { books: [] } : undefined
    const request = ++generation.current
    changingConnection.current = action !== 'refresh'
    setBusy(true)
    if (action === 'disconnect' && player.getState().book) player.stop()
    try {
      const result = await service[action]()
      if (generation.current === request) accept(service, result, action !== 'refresh')
      return generation.current === request ? result : undefined
    } catch {
      if (generation.current === request) accept(service, { books: [], ...catalog, problem: 'storage' })
      return undefined
    } finally {
      if (generation.current === request) {
        changingConnection.current = false
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    const request = ++generation.current
    if (!service) return
    const invalidate = () => { generation.current++ }
    // Playback and lock-screen artwork can discover expiry independently.
    // Read the current shelf so an old notification can't expire a new login.
    const readExpiry = async () => {
      const before = generation.current
      if (changingConnection.current || document.visibilityState === 'hidden') return
      const current = await service.current().catch(() => undefined)
      if (before !== generation.current || current?.problem !== 'expired') return
      invalidate()
      accept(service, current)
      setBusy(false)
    }
    const checkExpiry = () => void readExpiry()
    const stop = service.onExpiry(checkExpiry)
    document.addEventListener('visibilitychange', checkExpiry)
    void service
      .current()
      .then(
        (value) => {
          if (generation.current === request) accept(service, value, true)
        },
        () => {
          if (generation.current === request) accept(service, { books: [], problem: 'storage' }, true)
        },
      )
      .finally(() => {
        if (generation.current === request) setBusy(false)
      })
    return () => {
      invalidate()
      stop()
      document.removeEventListener('visibilitychange', checkExpiry)
    }
  }, [service])
  useEffect(() => {
    if (!catalog?.library || !online) return
    player.refreshBookStates()
    const onVisible = () => {
      if (document.visibilityState === 'visible') player.refreshBookStates()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [catalog, online, player])
  const refresh = async () => {
    if (!busy && catalog?.library) await run('refresh')
  }
  // Started books, then those with no place, as the catalog has them, then finished ones. The latest change is first.
  const ordered = useMemo(() => {
    const group = (book: Book) => {
      const place = places.get(book.id)
      return !place ? 1 : place.finished ? 2 : 0
    }
    const changedAt = (book: Book) => places.get(book.id)?.at ?? 0
    return [...(catalog?.books ?? [])].sort((a, b) => group(a) - group(b) || changedAt(b) - changedAt(a))
  }, [catalog, places])
  const unfinished = useMemo(
    () => ordered.filter((book) => book.supported && places.get(book.id)?.finished === false),
    [ordered, places],
  )
  return {
    ...useBookDownloads(service, catalog, online, player),
    catalog,
    ordered,
    unfinished,
    places,
    bookChanged,
    covers: current?.covers,
    busy: !!service && busy,
    online,
    refresh,
    disconnect: async () => !!(await run('disconnect')),
    connect: () => run('connect'),
  }
}

export type Books = ReturnType<typeof useBooks>
