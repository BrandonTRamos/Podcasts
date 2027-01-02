import { type ReactNode, useContext } from 'react'
import { OpenTab } from './openTab'
import type { Tab } from './TabBar'

/** The one way onward from an empty screen: to one of the app's sections, or something done where it is. */
type WayOn = { label: string } & ({ to: Tab } | { onClick: () => void })

/** What shows in place of a list with nothing in it: words saying so, and at most one button that leads on. */
export function EmptyState({ children, action, role }: { children: ReactNode; action?: WayOn; role?: 'status' }) {
  const openTab = useContext(OpenTab)
  const go = action && ('to' in action ? openTab && (() => openTab(action.to)) : action.onClick)
  return (
    <div className="empty-state">
      <p role={role}>{children}</p>
      {go && <button type="button" onClick={go}>{action?.label}</button>}
    </div>
  )
}
