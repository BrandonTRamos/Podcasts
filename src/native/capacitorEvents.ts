import type { PluginListenerHandle } from '@capacitor/core'

/** Returns what stops a listener that a plugin is adding, once it has been added. */
export const stopping = (added: Promise<PluginListenerHandle>) => () => void added.then((handle) => handle.remove())
