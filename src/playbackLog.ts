/** How many lines the log keeps: a few hours of listening. */
export const LOG_LINES = 300

/** Where a log keeps its text between launches. */
export interface TextStore {
  read(): string | null
  /** May throw, when there is no room or no storage. */
  write(text: string): void
}

/** A text kept in memory alone: gone when the app closes. */
export function memoryText(): TextStore {
  let kept: string | null = null
  return { read: () => kept, write: (text) => void (kept = text) }
}

/**
 * A text in `localStorage` under its own key, apart from the device's
 * records, which are swept of keys their owners don't know.
 */
export function localStorageText(key: string): TextStore {
  return {
    read() {
      try {
        return localStorage.getItem(key)
      } catch {
        return null
      }
    },
    write: (text) => localStorage.setItem(key, text),
  }
}

/** A line's stamp: month, day and time (UTC) to the millisecond. */
export const stamp = (date: Date) => date.toISOString().slice(5, 23)
