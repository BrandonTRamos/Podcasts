import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Book, BookAvailability, BookDownload, BookService, Shelf } from './books'
import { refusal } from './native/calls'
import type { Player } from './services'

export interface BookDownloadsSnapshot {
  files: Map<string, BookDownload>
  availability: ReadonlyMap<string, BookAvailability>
  downloadProblem: string | undefined
}

const EMPTY_FILES = new Map<string, BookDownload>()
const EMPTY_SNAPSHOT: BookDownloadsSnapshot = { files: EMPTY_FILES, availability: EMPTY_FILES, downloadProblem: undefined }

function sameFile(a: BookDownload, b: BookDownload) {
  if (a.attempt !== b.attempt || a.book !== b.book || a.current !== b.current) return false
  switch (a.status) {
    case 'lost': return b.status === 'lost'
    case 'downloaded': return b.status === a.status && a.bytes === b.bytes
    case 'failed': return b.status === a.status && a.reason === b.reason
    case 'downloading':
    case 'interrupted':
      return b.status === a.status && a.bytes === b.bytes && a.total === b.total
  }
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
    const statusListeners = new Set<() => void>()
    const notify = (statusChanged = true) => {
      listeners.forEach(listener => listener())
      if (statusChanged) statusListeners.forEach(listener => listener())
    }
    let deferred: (() => void) | undefined
    return {
      getFor: (current: Shelf | undefined) => (current === forCatalog ? snapshot : EMPTY_SNAPSHOT),
      subscribe(listener: () => void) {
        listeners.add(listener)
        if (deferred) {
          const catchUp = deferred
          deferred = undefined
          catchUp()
        }
        return () => void listeners.delete(listener)
      },
      subscribeStatus(listener: () => void) {
        statusListeners.add(listener)
        return () => void statusListeners.delete(listener)
      },
      progress(read: () => void) {
        // No row or download screen is open. Read the latest byte counts
        // once if one opens before the next change of status.
        if (listeners.size) read()
        else deferred = read
      },
      bindCatalog(current: Shelf | undefined) {
        deferred = undefined
        if (forCatalog === current) return
        forCatalog = current
        snapshot = EMPTY_SNAPSHOT
        notify()
      },
      setFiles(current: Shelf | undefined, files: Map<string, BookDownload>) {
        if (forCatalog !== current) return
        let availabilityChanged = files.size !== snapshot.files.size
        let changed = availabilityChanged
        for (const [id, file] of files) {
          const before = snapshot.files.get(id)
          if (before && sameFile(before, file)) files.set(id, before)
          else changed = true
          if (before?.status !== file.status || before.current !== file.current) availabilityChanged = true
        }
        if (!changed) return
        snapshot = { ...snapshot, files, availability: availabilityChanged ? files : snapshot.availability }
        notify(availabilityChanged)
      },
      // Apply progress only to exactly the same set of native tasks.
      // A cancellation, retry or missed completion needs a full snapshot.
      applyProgress(current: Shelf, updates: Awaited<ReturnType<BookService['downloadProgress']>>) {
        if (current !== forCatalog) return false
        const counts = new Map(updates.map(({ attempt, bytes }) => [attempt, bytes]))
        let files: Map<string, BookDownload> | undefined
        for (const [id, file] of snapshot.files) {
          if (file.status !== 'downloading') continue
          if (!file.attempt) return false
          const bytes = counts.get(file.attempt)
          if (bytes === undefined) return false
          counts.delete(file.attempt)
          if (bytes !== file.bytes) {
            files ??= new Map(snapshot.files)
            files.set(id, { ...file, bytes })
          }
        }
        if (counts.size) return false
        if (files) {
          snapshot = { ...snapshot, files }
          notify(false)
        }
        return true
      },
      setProblem(current: Shelf | undefined, downloadProblem: string | undefined) {
        if (forCatalog !== current) return
        if (snapshot.downloadProblem === downloadProblem) return
        snapshot = { ...snapshot, downloadProblem }
        notify()
      },
    }
  })

  const changes = useRef<(book: Book, remove: boolean) => Promise<void>>(async () => {})
  useEffect(() => {
    store.bindCatalog(catalog)
    if (!service || !catalog?.library) return
    let active = true
    let reading = false
    let requested: 'progress' | 'full' | undefined
    let resumeWanted = false
    const books = new Map(catalog.books.map((book) => [book.id, book]))
    const pending = new Map<string, BookDownload>()
    // Only one bridge read at a time. An event during that read queues one
    // follow-up. Byte progress can never supersede a foreground resume.
    const fullRequested = () => requested === 'full'
    const visible = () => active && document.visibilityState !== 'hidden'
    const read = async (resume = false, progressOnly = false) => {
      if (!visible()) return
      resumeWanted ||= resume
      if (!fullRequested()) requested = progressOnly ? 'progress' : 'full'
      if (reading) return
      reading = true
      try {
        while (visible() && requested) {
          const progress = requested === 'progress'
          requested = undefined
          try {
            if (progress) {
              const counts = await service.downloadProgress()
              if (!visible() || fullRequested() || store.applyProgress(catalog, counts)) continue
            }
            const downloads = await service.downloads()
            if (!visible() || fullRequested()) continue
            const next = new Map<string, BookDownload>()
            for (const file of downloads) {
              const book = file.current && books.get(file.book.id)
              next.set(file.book.id, book ? { ...file, book } : file)
            }
            for (const [id, file] of pending) next.set(id, file)
            store.setFiles(catalog, next)
            if (resumeWanted && online) {
              for (const file of downloads) {
                if (file.current && file.status === 'interrupted') void change(file.book, false)
              }
            }
            resumeWanted = false
          } catch {
            if (active && !fullRequested()) store.setProblem(catalog, 'Couldn’t read audiobook downloads.')
          }
        }
      } finally {
        reading = false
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
    const updateProgress = () => void read(false, true)
    const stop = service.onDownloadsChanged(progressOnly => {
      if (progressOnly) store.progress(updateProgress)
      else void read()
    })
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
    subscribeDownloadStatus: store.subscribeStatus,
    getDownloadsSnapshot,
    download: (book: Book) => void changes.current(book, false),
    removeDownload: (book: Book) => {
      if (store.getFor(catalog).files.get(book.id)?.status === 'downloaded' && player.getState().book?.id === book.id) player.stop()
      void changes.current(book, true)
    },
  }
}

interface DownloadShelf {
  subscribeDownloads: (listener: () => void) => () => void
  subscribeDownloadStatus: (listener: () => void) => () => void
  getDownloadsSnapshot: () => BookDownloadsSnapshot
}

export function useBookDownloadState(shelf: DownloadShelf) {
  return useSyncExternalStore(shelf.subscribeDownloads, shelf.getDownloadsSnapshot)
}

export function useBookDownload(shelf: DownloadShelf, id: string) {
  return useSyncExternalStore(shelf.subscribeDownloads, () => shelf.getDownloadsSnapshot().files.get(id))
}

export function useBookAvailability(shelf: DownloadShelf) {
  return useSyncExternalStore(shelf.subscribeDownloadStatus, () => shelf.getDownloadsSnapshot().availability)
}

export function useBookDownloadProblem(shelf: DownloadShelf) {
  return useSyncExternalStore(shelf.subscribeDownloadStatus, () => shelf.getDownloadsSnapshot().downloadProblem)
}
