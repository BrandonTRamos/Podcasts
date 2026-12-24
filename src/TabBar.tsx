import type { ReactNode } from 'react'
import { DownloadIcon, LatestIcon, LibraryIcon, QueueIcon, SearchIcon } from './Icons'
import { useSlidingPill } from './motion'

/** The app's top-level sections, each a tab. */
export type Tab = 'library' | 'latest' | 'queue' | 'downloads' | 'search'

const tabs: { tab: Tab; label: string; icon: ReactNode }[] = [
  { tab: 'library', label: 'Library', icon: <LibraryIcon size={27} /> },
  { tab: 'latest', label: 'Latest', icon: <LatestIcon size={27} /> },
  { tab: 'queue', label: 'Queue', icon: <QueueIcon size={27} /> },
  { tab: 'downloads', label: 'Downloads', icon: <DownloadIcon size={27} /> },
  { tab: 'search', label: 'Search', icon: <SearchIcon size={27} /> },
]

/** Stays at the foot of every screen but now playing, and leads to each section in one tap. The tabs show only icons; their names are for VoiceOver. On a screen in no section, no tab is current. */
export function TabBar({ current, onSelect }: { current: Tab | null; onSelect: (tab: Tab) => void }) {
  const bar = useSlidingPill<HTMLElement>('button[aria-current="page"]', current)
  return (
    <nav ref={bar} className="tab-bar" aria-label="Sections">
      <span className="tab-bar-pill" aria-hidden="true" />
      {tabs.map(({ tab, label, icon }) => (
        <button key={tab} type="button" aria-current={tab === current ? 'page' : undefined} onClick={() => onSelect(tab)}>
          {icon}
          <span className="visually-hidden">{label}</span>
        </button>
      ))}
    </nav>
  )
}
