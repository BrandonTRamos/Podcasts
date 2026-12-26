import { useSyncExternalStore } from 'react'
import { timestamp } from '../amplify/data/latestEpisodes'
import type { Episode } from './services'

const subscribeToForeground = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}
const startOfToday = () => new Date().setHours(0, 0, 0, 0)

/** When today began, in the listener's time zone. Looked at again when the app returns to the foreground, as midnight may have passed. */
export const useStartOfToday = () => useSyncExternalStore(subscribeToForeground, startOfToday)

/** The day groups that have episodes. Each keeps its episodes in the order given. */
export function groupByDay(episodes: Episode[], today: number) {
  // By the calendar, as a day the clocks change on isn't 24 hours.
  const daysAgo = (days: number) => {
    const date = new Date(today)
    return date.setDate(date.getDate() - days)
  }
  const days: { name: string; since: number; episodes: Episode[] }[] = [
    { name: 'Today', since: today, episodes: [] },
    { name: 'Yesterday', since: daysAgo(1), episodes: [] },
    { name: 'This week', since: daysAgo(6), episodes: [] },
    { name: 'Earlier', since: -Infinity, episodes: [] },
  ]
  for (const episode of episodes) {
    const at = timestamp(episode.publishedAt)
    days.find(({ since }) => at >= since)?.episodes.push(episode)
  }
  return days.filter(({ episodes }) => episodes.length > 0)
}
