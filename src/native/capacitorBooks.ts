import type { PluginListenerHandle } from '@capacitor/core'
import { scopedPlugin } from './scopedPlugin'
import type { BookService, Shelf } from '../books'
import { stopping } from './capacitorEvents'

// Capacitor's JSValueEncoder omits empty arrays, so even a successful
// BookShelf reply can be {} before the listener connects.
type ShelfMethod = 'current' | 'connect' | 'refresh' | 'disconnect'

interface BooksPlugin extends Record<ShelfMethod, () => Promise<Partial<Shelf>>> {
  join(): Promise<void>
  cover: BookService['cover']
  addListener(event: 'expired', listener: () => void): Promise<PluginListenerHandle>
}

export function capacitorBooks(generation: string, original: boolean): BookService {
  const plugin = scopedPlugin<BooksPlugin>('Books', generation)
  // Inactive accounts must not even join the shelf actor.
  if (!original) {
    const unavailable = async (): Promise<never> => { throw new Error('Books unavailable') }
    return {
      current: unavailable, connect: unavailable, refresh: unavailable, disconnect: unavailable, cover: unavailable,
      onExpiry: () => () => {},
    }
  }
  const joined = plugin.join()
  async function readShelf(method: ShelfMethod): Promise<Shelf> {
    await joined
    const shelf = await plugin[method]()
    return { ...shelf, books: shelf.books ?? [] }
  }
  return {
    current: () => readShelf('current'),
    connect: () => readShelf('connect'),
    refresh: () => readShelf('refresh'),
    disconnect: () => readShelf('disconnect'),
    cover: (options) => joined.then(() => plugin.cover(options)),
    onExpiry: (listener) => stopping(plugin.addListener('expired', listener)),
  }
}
