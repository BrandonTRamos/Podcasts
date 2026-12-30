import { createContext } from 'react'

export const OpenCover = createContext<((podcastId: string, title: string, url: string | null) => void) | null>(null)
