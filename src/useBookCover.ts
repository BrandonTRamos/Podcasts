import { type RefObject, useEffect, useState } from 'react'
import type { Book, BookService } from './books'

/** Bound the base64 strings kept after a row unmounts, even on a large shelf. */
const MAX_COVERS = 24
const MAX_CHARACTERS = 4 * 1024 * 1024

/** One connection to one library. Reconnecting drops the cache, including any
 * in-flight requests. Mini player, backdrop and shelf can request the same ID. */
export function bookCovers(service: Pick<BookService, 'cover'>) {
  const images = new Map<string, string>()
  const loading = new Map<string, Promise<string | undefined>>()
  let characters = 0
  const waiting = new Map<Element, () => void>()
  let observer: IntersectionObserver | undefined

  function forget(id: string) {
    characters -= images.get(id)?.length ?? 0
    images.delete(id)
  }

  function load(id: string) {
    const image = images.get(id)
    if (image) {
      images.delete(id)
      images.set(id, image)
      return Promise.resolve(image)
    }
    const existing = loading.get(id)
    if (existing) return existing
    const pending = service.cover({ id }).then(({ image }) => {
      if (image && image.length <= MAX_CHARACTERS) {
        images.set(id, image)
        characters += image.length
        while (images.size > MAX_COVERS || characters > MAX_CHARACTERS) forget(images.keys().next().value!)
      }
      return image
    }, () => undefined).finally(() => loading.delete(id))
    loading.set(id, pending)
    return pending
  }

  /** One observer for the shelf. Start a little ahead of the next screen. */
  function near(element: Element, ready: () => void) {
    observer ??= new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        const show = waiting.get(entry.target)
        waiting.delete(entry.target)
        observer?.unobserve(entry.target)
        show?.()
      }
    }, { rootMargin: '600px 0px' })
    waiting.set(element, ready)
    observer.observe(element)
    return () => {
      if (waiting.delete(element)) observer?.unobserve(element)
    }
  }

  return { load, forget, near }
}

export type BookCovers = ReturnType<typeof bookCovers>

/** Main player covers load immediately. Rows pass their placeholder so the
 * native network, disk and bridge work waits until the row is near the screen. */
export function useBookCover(book: Book, covers?: BookCovers, placeholder?: RefObject<HTMLElement | null>):
  [image: string | undefined, onFailed: () => void] {
  const [cover, setCover] = useState<{ id: string; covers: BookCovers; image?: string }>()
  useEffect(() => {
    if (!covers) return
    const { id } = book
    let current = true
    const show = () => {
      void covers.load(id).then(image => {
        if (current && image) setCover({ id, covers, image })
      })
    }
    let stop: (() => void) | undefined
    if (placeholder?.current && typeof IntersectionObserver !== 'undefined') stop = covers.near(placeholder.current, show)
    else show()
    return () => {
      current = false
      stop?.()
    }
  }, [book, covers, placeholder])
  return [cover?.id === book.id && cover.covers === covers ? cover.image : undefined, () => {
    covers?.forget(book.id)
    setCover(undefined)
  }]
}
