import { useEffect, useMemo, useState } from 'react'
import { parseChapters } from './chapters'
import { type Chapter, type DataApi, NO_CHAPTERS } from './services'

/** Where an episode's chapters can come from. */
export type ChapterSource = 'published' | 'embedded' | 'showNotes'

/**
 * The sources, best first. The first that has two or more chapters inside the
 * file's length is used. A new source goes in its place here, and in what
 * `useChapters` gives `chaptersInUse`.
 */
const BEST_FIRST: readonly ChapterSource[] = ['published', 'embedded', 'showNotes']

/** What each source has given so far: missing while it hasn't answered. A source that failed gave none. */
export type FoundChapters = Partial<Record<ChapterSource, Chapter[]>>

/**
 * The chapters to use: the best source's, of those that have answered, with
 * two or more chapters starting inside the file's length. Those starting at or
 * past it are left out first, as a list can run past the file's end. None when
 * no source has two.
 */
export function chaptersInUse(found: FoundChapters, duration: number | null): Chapter[] {
  for (const source of BEST_FIRST) {
    const chapters = found[source] ?? NO_CHAPTERS
    const playable =
      duration === null || chapters.every((chapter) => chapter.start < duration)
        ? chapters
        : chapters.filter((chapter) => chapter.start < duration)
    if (playable.length >= 2) return playable
  }
  return NO_CHAPTERS
}

/**
 * The chapters to use for this episode (see `chaptersInUse`). Each source is
 * asked for by itself, and none waits for another: whatever has answered is
 * used, and a better source takes over when it arrives. None while nothing
 * has, or if nothing can be had (offline, say); `finding` says whether any has
 * still to answer. The embedded chapters are the player's, which has them once
 * it has read them from the file.
 */
export function useChapters(
  data: Pick<DataApi, 'getShowNotes' | 'getPublishedChapters'>,
  episodeId: string | undefined,
  duration: number | null,
  embedded: Chapter[],
  preview?: { showNotes: string | null },
): { chapters: Chapter[]; finding: boolean } {
  const isPreview = preview !== undefined
  const previewShowNotes = preview?.showNotes ?? null
  const previewChapters = useMemo(
    () => (isPreview ? parseChapters(previewShowNotes) : undefined),
    [isPreview, previewShowNotes],
  )
  const [found, setFound] = useState<{ episodeId: string; chapters: FoundChapters } | null>(null)
  useEffect(() => {
    if (isPreview || episodeId === undefined) return
    let cancelled = false
    const sources: Record<Exclude<ChapterSource, 'embedded'>, () => Promise<Chapter[]>> = {
      published: () => data.getPublishedChapters(episodeId),
      showNotes: () => data.getShowNotes(episodeId).then(parseChapters),
    }
    for (const [source, find] of Object.entries(sources)) {
      void find()
        .catch(() => NO_CHAPTERS)
        .then((chapters) => {
          if (cancelled) return
          setFound((before) => ({
            episodeId,
            chapters: { ...(before?.episodeId === episodeId ? before.chapters : {}), [source]: chapters },
          }))
        })
    }
    return () => {
      cancelled = true
    }
  }, [data, episodeId, isPreview])
  const fetched = found && found.episodeId === episodeId ? found.chapters : undefined
  const chapters = useMemo(() => {
    const answered: FoundChapters = isPreview ? { showNotes: previewChapters } : (fetched ?? {})
    return chaptersInUse({ ...answered, embedded }, duration)
  }, [isPreview, previewChapters, fetched, embedded, duration])
  const finding = !isPreview && episodeId !== undefined && !(fetched?.published && fetched.showNotes)
  return { chapters, finding }
}
