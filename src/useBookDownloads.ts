import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Book, BookDownload, BookService, Shelf } from './books'
import { refusal } from './native/calls'
import type { Player } from './services'

export interface BookDownloadsSnapshot {
  files: Map<string, BookDownload>
  downloadProblem: string | undefined
}

const EMPTY_FILES = new Map<string, BookDownload>()
const EMPTY_SNAPSHOT: BookDownloadsSnapshot = { files: EMPTY_FILES, downloadProblem: undefined }

function sameFiles(a: Map<string, BookDownload>, b: Map<string, BookDownload>): boolean {
  if (a.size !== b.size) return false
  for (const [id, left] of a) {
    const right = b.get(id)
    if (!right || left.book !== right.book || left.current !== right.current || left.status !== right.status) {
      return false
    }
    switch (left.status) {
      case 'lost':
        break
      case 'downloaded':
        if (left.bytes !== (right as typeof left).bytes) return false
        break
      case 'failed':
        if (left.reason !== (right as typeof left).reason) return false
        break
      case 'downloading':
      case 'interrupted':
        if (left.bytes !== (right as typeof left).bytes || left.total !== (right as typeof left).total) return false
        break
    }
  }
  return true
}

/**
 * Events carry no private data. Always ask for the currently bound shelf,
 * including on foreground return when iOS might have finished a transfer.
 *
 * Kept in a lightweight store so byte-progress ticks only redraw components
 * that display audiobook download state (`useBookDownloadState`), rather than
 * re-rendering the entire `SignedInApp` tree.
 */
export function useBookDownloads(service: BookService | undefined, catalog: Shelf | undefined, online: boolean, player: Player) {
  const [store] = useState(() => {
    let forCatalog: Shelf | undefined
    let snapshot: BookDownloadsSnapshot = EMPTY_SNAPSHOT
    const listeners = new Set<() => void>()
    const notify = () => listeners.forEach((listener) => listener())
    return {
      getFor: (current: Shelf | undefined) => (current === forCatalog ? snapshot : EMPTY_SNAPSHOT),
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
      bindCatalog(current: Shelf | undefined) {
        if (forCatalog === current) return
        forCatalog = current
        snapshot = EMPTY_SNAPSHOT
        notify()
      },
      setFiles(current: Shelf | undefined, files: Map<string, BookDownload>) {
        if (forCatalog !== current) return
        if (sameFiles(snapshot.files, files)) return
        snapshot = { files, downloadProblem: snapshot.downloadProblem }
        notify()
      },
      setProblem(current: Shelf | undefined, downloadProblem: string | undefined) {
        if (forCatalog !== current) return
        if (snapshot.downloadProblem === downloadProblem) return
        snapshot = { files: snapshot.files, downloadProblem }
        notify()
      },
    }
  })

  const changes = useRef<(book: Book, remove: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    store.bindCatalog(catalog)
    if (!service || !catalog?.library) return
    let active = true
    let latest = 0
    const books = new Map(catalog.books.map((book) => [book.id, book]))
    const pending = new Map<string, BookDownload>()
    const read = async (resume = false) => {
      if (!active || document.visibilityState === 'hidden') return
      const request = ++latest
      try {
        const downloads = await service.downloads()
        if (!active || request !== latest) return
        const next = new Map<string, BookDownload>()
        for (const file of downloads) {
          // Stable catalog objects keep progress updates from reloading covers.
          const book = file.current && books.get(file.book.id)
          next.set(file.book.id, book ? { ...file, book } : file)
        }
        for (const [id, file] of pending) next.set(id, file)
        store.setFiles(catalog, next)
        if (resume && online) {
          for (const file of downloads) {
            if (file.current && file.status === 'interrupted') void change(file.book, false)
          }
        }
      } catch {
        if (active && request === latest) store.setProblem(catalog, 'Couldn’t read audiobook downloads.')
      }
    }
    async function change(book: Book, remove: boolean) {
      if (!service || !active) return
      const id = book.id
      store.setProblem(catalog, undefined)
      if (remove) {
        pending.delete(id)
        try {
          await service.removeDownload({ id })
        } catch {
          if (active) store.setProblem(catalog, 'Couldn’t remove this audiobook download. Try again.')
        }
      } else {
        if (pending.has(id)) return
        const file: BookDownload = { book, current: true, status: 'downloading', bytes: 0, total: null }
        pending.set(id, file)
        store.setFiles(catalog, new Map(store.getFor(catalog).files).set(id, file))
        try {
          await service.download({ id })
          if (pending.get(id) === file) pending.delete(id)
        } catch (error) {
          if (!active || pending.get(id) !== file) return
          pending.delete(id)
          store.setProblem(catalog, refusal(error) === 'NO_SPACE' ? 'Not enough space to download this audiobook.' : 'Couldn’t start the audiobook download. Try again.')
        }
      }
      await read()
    }
    changes.current = change
    const stop = service.onDownloadsChanged(() => void read())
    const refresh = () => void read(true)
    document.addEventListener('visibilitychange', refresh)
    refresh()
    return () => {
      active = false
      stop()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [catalog, online, service, store])
  const getDownloadsSnapshot = () => store.getFor(catalog)
  return {
    subscribeDownloads: store.subscribe,
    getDownloadsSnapshot,
    download: (book: Book) => void changes.current(book, false),
    removeDownload: (book: Book) => {
      if (store.getFor(catalog).files.get(book.id)?.status === 'downloaded' && player.getState().book?.id === book.id) player.stop()
      void changes.current(book, true)
    },
  }
}

export function useBookDownloadState(shelf: {
  subscribeDownloads: (listener: () => void) => () => void
  getDownloadsSnapshot: () => BookDownloadsSnapshot
}): BookDownloadsSnapshot {
  return useSyncExternalStore(shelf.subscribeDownloads, shelf.getDownloadsSnapshot)
}
