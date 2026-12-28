import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { BookDownload, BookService, Shelf } from '../books'
import type { NativeBridge } from './bridge'
import { stopping } from './capacitorEvents'

// Capacitor's JSValueEncoder omits empty arrays, so even a successful
// BookShelf reply can be {} before the listener connects.
type ShelfMethod = 'current' | 'connect' | 'refresh' | 'disconnect'

interface BooksPlugin extends Record<ShelfMethod, () => Promise<Partial<Shelf>>> {
  join(): Promise<void>
  bindAccount: NativeBridge['books']['bindAccount']
  cover: BookService['cover']
  downloads(options?: { progressOnly: true }): Promise<{
    downloads?: BookDownload[]
    progress?: Awaited<ReturnType<BookService['downloadProgress']>>
  }>
  download: BookService['download']
  removeDownload: BookService['removeDownload']
  addListener(event: 'expired', listener: () => void): Promise<PluginListenerHandle>
  addListener(event: 'downloadsChanged', listener: (event: { progressOnly?: boolean }) => void): Promise<PluginListenerHandle>
}

export function capacitorBooks(): NativeBridge['books'] {
  const plugin = registerPlugin<BooksPlugin>('Books')
  const joined = plugin.join()
  async function readShelf(method: ShelfMethod): Promise<Shelf> {
    await joined
    const shelf = await plugin[method]()
    return { ...shelf, books: shelf.books ?? [] }
  }
  return {
    bindAccount: (options) => joined.then(() => plugin.bindAccount(options)),
    current: () => readShelf('current'),
    connect: () => readShelf('connect'),
    refresh: () => readShelf('refresh'),
    disconnect: () => readShelf('disconnect'),
    cover: (options) => joined.then(() => plugin.cover(options)),
    downloads: async () => {
      await joined
      return (await plugin.downloads()).downloads ?? []
    },
    downloadProgress: async () => {
      await joined
      return (await plugin.downloads({ progressOnly: true })).progress ?? []
    },
    download: (options) => joined.then(() => plugin.download(options)),
    removeDownload: (options) => joined.then(() => plugin.removeDownload(options)),
    onDownloadsChanged: (listener) => stopping(plugin.addListener('downloadsChanged', event => listener(event.progressOnly))),
    onExpiry: (listener) => stopping(plugin.addListener('expired', listener)),
  }
}
