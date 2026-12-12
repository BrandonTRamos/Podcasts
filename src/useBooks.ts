import { useEffect, useMemo, useRef, useState } from 'react'
import type { StoredBook } from './native/changes'
import type { Player } from './services'
import type { NativeBooks, Shelf } from './native/books'

export function useBooks(service: NativeBooks, online: boolean, player: Player) {
  // Settings and Library share this state. Disconnect supersedes even a refresh already returning to the page.
  const [catalog, setCatalog] = useState<Shelf>()
  const [busy, setBusy] = useState(true)
  const [places, setPlaces] = useState(new Map<string, StoredBook>())
  function bookChanged(change: StoredBook) {
    setPlaces((current) => {
      const previous = current.get(change.bookId)
      if (previous && previous.at > change.at) return current
      return new Map(current).set(change.bookId, change)
    })
  }
  const generation = useRef(0)
  async function run(action: 'refresh' | 'connect' | 'disconnect') {
    const request = ++generation.current
    setBusy(true)
    if (action === 'disconnect' && player.getState().book) player.stop()
    try {
      const result = await service[action]()
      if (generation.current === request) setCatalog(result)
      return generation.current === request ? result : undefined
    } catch {
      if (generation.current === request) setCatalog((previous) => ({ books: [], ...previous, problem: 'storage' }))
      return undefined
    } finally {
      if (generation.current === request) setBusy(false)
    }
  }
  useEffect(() => {
    const request = ++generation.current
    void service
      .current()
      .then(
        (value) => {
          if (generation.current === request) setCatalog(value)
        },
        () => {
          if (generation.current === request) setCatalog({ books: [], problem: 'storage' })
        },
      )
      .finally(() => {
        if (generation.current === request) setBusy(false)
      })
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
  const unfinished = useMemo(() => {
    return (catalog?.books ?? [])
      .filter((book) => book.supported && places.get(book.id)?.finished === false)
      .sort((a, b) => places.get(b.id)!.at - places.get(a.id)!.at)
  }, [catalog, places])
  return {
    catalog,
    unfinished,
    places,
    bookChanged,
    service,
    busy,
    online,
    refresh,
    disconnect: async () => !!(await run('disconnect')),
    connect: () => run('connect'),
  }
}

export type Books = ReturnType<typeof useBooks>
