import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import type { BookService } from '../books'
import { stopping } from './capacitorEvents'

interface BooksPlugin extends Omit<BookService, 'onExpiry'> {
  join(): Promise<void>
  addListener(event: 'expired', listener: () => void): Promise<PluginListenerHandle>
}

export function capacitorBooks(): BookService {
  const plugin = registerPlugin<BooksPlugin>('Books')
  const joined = plugin.join()
  return {
    current: () => joined.then(() => plugin.current()),
    connect: () => joined.then(() => plugin.connect()),
    refresh: () => joined.then(() => plugin.refresh()),
    disconnect: () => joined.then(() => plugin.disconnect()),
    cover: (options) => joined.then(() => plugin.cover(options)),
    onExpiry: (listener) => stopping(plugin.addListener('expired', listener)),
  }
}
