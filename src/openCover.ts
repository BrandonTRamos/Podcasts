import { createContext } from 'react'

type CoverAction = (podcastId: string, title: string, url: string | null) => (() => void) | undefined

export const OpenCover = createContext<CoverAction | null>(null)
