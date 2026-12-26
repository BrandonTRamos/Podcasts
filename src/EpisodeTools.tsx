import { type FormEvent, useRef } from 'react'
import { flushSync } from 'react-dom'
import { FilterChips } from './FilterChips'
import { CloseIcon, SearchIcon } from './Icons'

/** The search of a podcast's episodes: its words, and whether its field is open. */
export type EpisodeSearch = {
  formId: string
  term: string
  onTermChange: (term: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (event: FormEvent) => void
}

const chips = [
  { chip: 'all', label: 'All' },
  { chip: 'unplayed', label: 'Unplayed' },
] as const

/**
 * Over a podcast's episodes: All and Unplayed, and an icon that opens the
 * search in their place. Closing the search clears its words. The focus
 * follows, to the field and back to the icon.
 */
export function EpisodeTools({ unplayedOnly, onUnplayedOnlyChange, search }: {
  unplayedOnly: boolean
  onUnplayedOnlyChange: (unplayedOnly: boolean) => void
  /** Undefined where there is nothing to search. */
  search?: EpisodeSearch
}) {
  const field = useRef<HTMLInputElement>(null)
  const icon = useRef<HTMLButtonElement>(null)

  // iOS brings up the keyboard only for a focus made during the tap, so the field has to be there by then.
  function openSearch() {
    flushSync(() => search?.onOpenChange(true))
    field.current?.focus()
  }

  function closeSearch() {
    flushSync(() => {
      search?.onTermChange('')
      search?.onOpenChange(false)
    })
    icon.current?.focus()
  }

  if (search?.open) {
    return (
      <form id={search.formId} className="episode-tools episode-search" role="search" onSubmit={search.onSubmit}>
        <SearchIcon size={19} />
        <input
          ref={field}
          type="search"
          aria-label="Search episodes"
          placeholder="Search"
          autoComplete="off"
          enterKeyHint="search"
          value={search.term}
          onChange={(e) => search.onTermChange(e.target.value)}
        />
        <button type="button" className="icon-button" aria-label="Close search" onClick={closeSearch}>
          <CloseIcon />
        </button>
      </form>
    )
  }
  return (
    <div className="episode-tools">
      <FilterChips
        label="Filter episodes"
        chips={chips}
        value={unplayedOnly ? 'unplayed' : 'all'}
        onSelect={(chip) => onUnplayedOnlyChange(chip === 'unplayed')}
      />
      {search && (
        <button ref={icon} type="button" className="icon-button" aria-label="Search episodes" onClick={openSearch}>
          <SearchIcon size={22} />
        </button>
      )}
    </div>
  )
}
