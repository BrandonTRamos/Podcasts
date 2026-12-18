import { useEffect, useRef, useState } from 'react'
import type { Book, BookDownload, BookService, Shelf } from './books'
import { refusal } from './native/calls'
import type { Player } from './services'

/** Events carry no private data. Always ask for the currently bound shelf,
 * including on foreground return when iOS might have finished a transfer. */
export function useBookDownloads(service: BookService | undefined, catalog: Shelf | undefined, online: boolean, player: Player) {
  const [files, setFiles] = useState(new Map<string, BookDownload>())
  const [problem, setProblem] = useState<string>()
  const changes = useRef<(book: Book, remove: boolean) => void>(() => {})
  const [forShelf, setForShelf] = useState(catalog)
  if (forShelf !== catalog) {
    setForShelf(catalog)
    setFiles(new Map())
    setProblem(undefined)
  }
  useEffect(() => {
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
        setFiles(next)
        if (resume && online) {
          for (const file of downloads) {
            if (file.current && file.status === 'interrupted') void change(file.book, false)
          }
        }
      } catch {
        if (active && request === latest) setProblem('Couldn’t read audiobook downloads.')
      }
    }
    async function change(book: Book, remove: boolean) {
      if (!service || !active) return
      const id = book.id
      setProblem(undefined)
      if (remove) {
        pending.delete(id)
        try {
          await service.removeDownload({ id })
        } catch {
          if (active) setProblem('Couldn’t remove this audiobook download. Try again.')
        }
      } else {
        if (pending.has(id)) return
        const file: BookDownload = { book, current: true, status: 'downloading', bytes: 0, total: null }
        pending.set(id, file)
        setFiles((before) => new Map(before).set(id, file))
        try {
          await service.download({ id })
          if (pending.get(id) === file) pending.delete(id)
        } catch (error) {
          if (!active || pending.get(id) !== file) return
          pending.delete(id)
          setProblem(refusal(error) === 'NO_SPACE' ? 'Not enough space to download this audiobook.' : 'Couldn’t start the audiobook download. Try again.')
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
  }, [catalog, online, service])
  return {
    files,
    downloadProblem: problem,
    download: (book: Book) => changes.current(book, false),
    removeDownload: (book: Book) => {
      if (files.get(book.id)?.status === 'downloaded' && player.getState().book?.id === book.id) player.stop()
      changes.current(book, true)
    },
  }
}
