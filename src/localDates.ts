import { createContext, useMemo, useSyncExternalStore } from 'react'

const subscribeToForeground = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}
const startOfToday = () => new Date().setHours(0, 0, 0, 0)
const currentZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone
const currentYear = () => new Date().getFullYear()

export const useStartOfToday = () => useSyncExternalStore(subscribeToForeground, startOfToday)

// Intl captures a time zone when the formatter is created. Keep the same
// calendar for headings and dates, including rows React would otherwise memoize.
function localDates(timeZone: string, year: number) {
  const full = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium' })
  const short = new Intl.DateTimeFormat(undefined, { timeZone, month: 'short', day: 'numeric' })
  const time = new Intl.DateTimeFormat(undefined, { timeZone, dateStyle: 'medium', timeStyle: 'short' })
  return {
    formatDate(iso: string, inList: boolean) {
      const date = new Date(iso)
      return (inList && date.getFullYear() === year ? short : full).format(date)
    },
    formatDateTime(iso: string) {
      return time.format(new Date(iso))
    },
  }
}

export const LocalDates = createContext(localDates(currentZone(), currentYear()))

export function useLocalDates() {
  const zone = useSyncExternalStore(subscribeToForeground, currentZone)
  const year = useSyncExternalStore(subscribeToForeground, currentYear)
  return useMemo(() => localDates(zone, year), [zone, year])
}
