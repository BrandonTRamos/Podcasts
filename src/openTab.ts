import { createContext } from 'react'
import type { Tab } from './TabBar'

/** Opens one of the app's sections, as choosing its tab does. */
export const OpenTab = createContext<((tab: Tab) => void) | null>(null)
