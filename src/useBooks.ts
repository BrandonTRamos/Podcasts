import { useEffect, useRef, useState } from 'react'
import type { NativeBooks, Shelf } from './native/books'

export function useBooks(service: NativeBooks, online: boolean) {
  // Settings and Library share this state. Disconnect supersedes even a refresh already returning to the page.
  const [catalog, setCatalog] = useState<Shelf>()
  const [busy, setBusy] = useState(true)
  const generation = useRef(0)
  async function run(action: 'refresh' | 'connect' | 'disconnect') {
    const request = ++generation.current
    setBusy(true)
    try {
      const result = await service[action]()
      if (generation.current === request) setCatalog(result)
      return true
    } catch {
      if (generation.current === request) setCatalog((previous) => ({ books: [], ...previous, problem: 'storage' }))
      return false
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
  const refresh = async () => {
    if (!busy && catalog?.library) await run('refresh')
  }
  return { catalog, service, busy, online, refresh, disconnect: () => run('disconnect'), connect: () => run('connect') }
}

export type Books = ReturnType<typeof useBooks>
