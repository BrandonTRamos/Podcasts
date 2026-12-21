import { createContext } from 'react'

export interface TimestampControls {
  onSeek: (seconds: number) => void
  disabled: boolean
}

/** Provides live seek handler & disabled state to timestamp buttons without re-parsing HTML show notes. */
export const TimestampControlsContext = createContext<TimestampControls | null>(null)
