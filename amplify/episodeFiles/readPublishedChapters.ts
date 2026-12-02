/** A chapter as a chapters file gives it, once read. */
export interface PublishedChapter {
  /** Seconds from the start of the episode. */
  start: number
  /** The file's, or "Chapter N" by its place when it gives none. */
  title: string
  /** An absolute http or https address, or null. The publisher's public content, shown to the listener. */
  picture: string | null
  /** An absolute http or https address, or null. */
  link: string | null
}

/**
 * The chapters in a Podcasting 2.0 chapters file
 * (https://github.com/Podcastindex-org/podcast-namespace/blob/main/docs/examples/chapters/jsonChapters.md).
 * A chapter is kept if its start is a number of seconds, zero or more, and it
 * isn't flagged as out of the table of contents. They are put in order of start;
 * of two with one start, the first in the file is kept. A picture or link that
 * isn't an absolute http or https address is dropped, and its chapter kept.
 * End times, locations and everything else are ignored. Fewer than two
 * chapters, or a file that isn't the format, gives none.
 */
export function readPublishedChapters(text: string): PublishedChapter[] {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return []
  }
  const listed = isObject(file) && Array.isArray(file.chapters) ? (file.chapters as unknown[]) : []

  const kept = listed
    .filter(isObject)
    .filter(({ startTime, toc }) => typeof startTime === 'number' && Number.isFinite(startTime) && startTime >= 0 && toc !== false)
    // A stable sort: of two with one start, the first in the file comes first.
    .sort((a, b) => (a.startTime as number) - (b.startTime as number))
    .filter((chapter, i, sorted) => i === 0 || chapter.startTime !== sorted[i - 1].startTime)
  if (kept.length < 2) return []

  return kept.map(({ startTime, title, img, url }, i) => ({
    start: startTime as number,
    title: (typeof title === 'string' && title.trim()) || `Chapter ${i + 1}`,
    picture: httpAddress(img),
    link: httpAddress(url),
  }))
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The value as an absolute http or https address, or null if it isn't one. */
function httpAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}
