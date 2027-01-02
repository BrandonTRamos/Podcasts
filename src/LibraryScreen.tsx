import { type ChangeEvent, type FormEvent, Fragment, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import { Audiobooks, type BookFilter, BooksInProgress } from './Audiobooks'
import { BookConnectionMenu, BookCount } from './BookConnection'
import type { BookActions } from './BookRow'
import { EmptyState } from './EmptyState'
import { Loading } from './Loading'
import type { Books } from './useBooks'
import { Dialog, DialogActions } from './Dialog'
import { Artwork } from './ScreenHeader'
import { CategoryDialog } from './CategoryDialog'
import type { EpisodeActions } from './EpisodeRow'
import { InProgressEpisodes } from './InProgressEpisodes'
import { favoritesOf, FAVORITES, inListOrder, type LibrarySection, librarySections, OTHER, type Placement, placementsFor } from './categories'
import { ChevronDownIcon, PlusIcon } from './Icons'
import { type LibraryDrag, useLibraryDrag } from './libraryDrag'
import { MoreActions } from './MoreActions'
import { AnimatedOverlay, Collapsible, DirectionalView, ViewTabs } from './MotionViews'
import { useRetainedPresence } from './motion'
import { useNewEpisodeCounts } from './newEpisodes'
import type { ImportState } from './opmlImport'
import type { Category, DataApi, Podcast } from './services'
import type { LoadState } from './lists'
import { failureMessage, type SubscribeFailure, useSubscribe } from './subscribing'

/** What the library's sections are open: each category's ID, `OTHER_SECTION` for Other and `FAVORITES_SECTION` for Favorites. */
export type OpenSections = ReadonlySet<string>

/** What the library shows below its title: podcasts, audiobooks or unfinished episodes. */
export type LibraryView = 'podcasts' | 'audiobooks' | 'inProgress'

const views: { view: LibraryView; label: string }[] = [
  { view: 'podcasts', label: 'Podcasts' },
  { view: 'audiobooks', label: 'Audiobooks' },
  { view: 'inProgress', label: 'In Progress' },
]

const LIBRARY_VIEW_ORDER = views.map(({ view }) => view)

const NO_CATEGORIES: Category[] = []
export const OTHER_SECTION = 'other'
export const FAVORITES_SECTION = 'favorites'

/** A row's key in the library (its drag and `data-flip` key): a favorite's copy in Favorites has its own. */
const rowKey = (section: string, podcastId: string) => (section === FAVORITES_SECTION ? `${FAVORITES_SECTION}:${podcastId}` : podcastId)

export function LibraryScreen({
  shelf,
  bookActions,
  bookFilter,
  onSelectBookFilter,
  view,
  onSelectView,
  podcasts,
  categories,
  openSections,
  onToggleSection,
  data,
  episodeActions,
  onOpenPodcast,
  opmlImport,
  onImportOpml,
}: {
  shelf: Books
  bookActions: BookActions
  bookFilter: BookFilter
  onSelectBookFilter: (filter: BookFilter) => void
  view: LibraryView
  onSelectView: (view: LibraryView) => void
  podcasts: LoadState<Podcast>
  categories: LoadState<Category>
  /** Every section starts closed, but Favorites. */
  openSections: OpenSections
  onToggleSection: (section: string) => void
  data: DataApi
  /** What can be done with an episode in progress. */
  episodeActions: EpisodeActions
  opmlImport: ImportState
  onImportOpml: (file: File) => void
  onOpenPodcast: (podcastId: string) => void
}) {
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<{ action: 'create' } | { action: 'rename'; category: Category } | null>(null)
  const [deleting, setDeleting] = useState<Category | null>(null)
  const addPresence = useRetainedPresence(adding ? true : null, 220)
  const editPresence = useRetainedPresence(editing, 220)
  const deletePresence = useRetainedPresence(deleting, 240)
  // Without its categories the library shows as one list, as it is when there are none.
  const categoryList = categories.status === 'loaded' ? categories.items : NO_CATEGORIES
  const opmlFile = useRef<HTMLInputElement>(null)
  const count = podcasts.status === 'loaded' ? podcasts.items.length : 0
  const importing = opmlImport.status === 'reading' || opmlImport.status === 'importing'
  const { moved, moveFailed, move } = useMoves(podcasts, data)
  const sections = useMemo(() => shownSections(moved, categoryList), [moved, categoryList])
  const newCounts = useNewEpisodeCounts(data, episodeActions)

  const main = useRef<HTMLElement>(null)
  const { drag, bind, ghost, room } = useLibraryDrag({
    container: main,
    podcastOf(row) {
      for (const section of sections) {
        const podcast = section.podcasts.find((p) => rowKey(section.key, p.id) === row)
        if (podcast) return { podcast, section: section.key }
      }
    },
    // Favorites are reordered among themselves; a podcast changes category elsewhere.
    accepts: (from, to) => (from === FAVORITES_SECTION) === (to === FAVORITES_SECTION),
    isOpen: (section) => openSections.has(section),
    onOpenSection: (section) => {
      if (!openSections.has(section)) onToggleSection(section)
    },
    onDrop(podcast, _from, target) {
      const section = sections.find((s) => s.key === target.section)
      if (!section) return
      if (section.key === FAVORITES_SECTION) {
        move(
          placementsFor(section.podcasts, podcast.id, target.index, (p) => p.favoriteOrder).map(({ podcastId, libraryOrder }) => ({
            podcastId,
            favoriteOrder: libraryOrder,
          })),
        )
        return
      }
      move(
        placementsFor(section.podcasts, podcast.id, target.index).map((placement) => ({
          ...placement,
          categoryId: section.category?.id ?? null,
        })),
      )
    },
  })

  const rows = { newCounts, drag, room, bind, onOpen: onOpenPodcast }
  return (
    <main ref={main} className={drag ? 'library dragging' : 'library'}>
      <div className="tray">
        <header>
          <div className="library-title">
            <h1>Library</h1>
            {view === 'podcasts' && count > 0 && <p className="library-count">{count === 1 ? '1 podcast' : `${count} podcasts`}</p>}
            {view === 'audiobooks' && <BookCount shelf={shelf} />}
          </div>
          {view === 'podcasts' && (
            <>
              <button type="button" className="icon-button" onClick={() => setAdding(true)} aria-label="Add podcast">
                <PlusIcon size={22} />
              </button>
              <MoreActions>
                <button type="button" onClick={() => setEditing({ action: 'create' })} disabled={categories.status !== 'loaded'}>
                  New category
                </button>
                <button type="button" onClick={() => opmlFile.current?.click()} disabled={importing}>
                  Import OPML file
                </button>
              </MoreActions>
            </>
          )}
          {view === 'audiobooks' && <BookConnectionMenu shelf={shelf} />}
        </header>
        <ViewTabs label="Library view" views={views} value={view} onSelect={onSelectView} />
      </div>
      {addPresence && (
        <AnimatedOverlay phase={addPresence.phase} className="modal-overlay">
          <AddPodcastDialog
            data={data}
            titleOf={(id) => episodeActions.podcastOf(id)?.title}
            onSubscribed={onOpenPodcast}
            onClose={() => setAdding(false)}
          />
        </AnimatedOverlay>
      )}
      {editPresence && (
        <AnimatedOverlay phase={editPresence.phase} className="modal-overlay">
          <CategoryDialog
            title={editPresence.value.action === 'create' ? 'New category' : `Rename ${editPresence.value.category.name}`}
            action={editPresence.value.action === 'create' ? 'Create' : 'Rename'}
            initialName={editPresence.value.action === 'rename' ? editPresence.value.category.name : ''}
            categories={categoryList}
            renaming={editPresence.value.action === 'rename' ? editPresence.value.category.id : undefined}
            onSave={async (name) => {
              if (editPresence.value.action === 'rename') return data.renameCategory(editPresence.value.category.id, name)
              const created = await data.createCategory(name)
              // Open, as there is nothing else to see of it.
              if (!openSections.has(created.id)) onToggleSection(created.id)
            }}
            onClose={() => setEditing(null)}
          />
        </AnimatedOverlay>
      )}
      {deletePresence && (
        <AnimatedOverlay phase={deletePresence.phase} className="sheet-overlay">
          <DeleteCategory
            category={deletePresence.value}
            onDelete={() => data.deleteCategory(deletePresence.value.id)}
            onClose={() => setDeleting(null)}
          />
        </AnimatedOverlay>
      )}
      {view === 'podcasts' && <OpmlImport state={opmlImport} onImport={onImportOpml} input={opmlFile} busy={importing} />}
      <DirectionalView value={view} order={LIBRARY_VIEW_ORDER}>
        {view === 'audiobooks' ? (
          <Audiobooks shelf={shelf} actions={bookActions} filter={bookFilter} onSelectFilter={onSelectBookFilter} />
        ) : view === 'inProgress' ? (
          <>
            {shelf.unfinished.length > 0 && <BooksInProgress shelf={shelf} actions={bookActions} />}
            <InProgressEpisodes actions={episodeActions} hasBooks={shelf.unfinished.length > 0} />
          </>
        ) : (
          <>
            {moveFailed && <p role="alert">Couldn’t move the podcast. Check your connection and try again.</p>}
            {(podcasts.status === 'loading' || categories.status === 'loading') && <Loading shape="grid" />}
            {podcasts.status === 'failed' && <p role="alert">Couldn’t load your library.</p>}
            {podcasts.status === 'loaded' && categories.status !== 'loading' && (
              <>
                {podcasts.items.length === 0 && <EmptyState action={{ label: 'Find a podcast', to: 'search' }}>No podcasts yet.</EmptyState>}
                {(categoryList.length > 0 || podcasts.items.length > 0) &&
                  sections.map((section) =>
                    // With no categories, every podcast shows as one list, under no heading.
                    categoryList.length === 0 && section.key !== FAVORITES_SECTION ? (
                      <div key={section.key} className="tray">
                        <PodcastList label="Podcasts" section={section} {...rows} />
                      </div>
                    ) : (
                      <CategorySection
                        key={section.key}
                        section={section}
                        open={openSections.has(section.key)}
                        {...rows}
                        onToggle={() => onToggleSection(section.key)}
                        onRename={(category) => setEditing({ action: 'rename', category })}
                        onDelete={setDeleting}
                      />
                    ),
                  )}
              </>
            )}
          </>
        )}
      </DirectionalView>
      {drag && <DraggedPodcast drag={drag} card={ghost} newCount={newCounts.get(drag.item.id) ?? 0} />}
    </main>
  )
}

/** A section of the library as shown, keyed by its category's ID, `OTHER_SECTION` or `FAVORITES_SECTION`. */
interface ShownSection extends LibrarySection {
  key: string
}

const sectionName = (section: ShownSection) =>
  section.key === FAVORITES_SECTION ? FAVORITES : (section.category?.name ?? OTHER)

/**
 * The library's sections, or with no categories, one holding every podcast.
 * Favorites, when there are any, come first, each a copy of one shown below too.
 */
function shownSections(podcasts: LoadState<Podcast>, categories: Category[]): ShownSection[] {
  if (podcasts.status !== 'loaded') return []
  const favorites = favoritesOf(podcasts.items)
  const pinned: ShownSection[] = favorites.length > 0 ? [{ key: FAVORITES_SECTION, category: null, podcasts: favorites }] : []
  if (categories.length === 0) return [...pinned, { key: OTHER_SECTION, category: null, podcasts: inListOrder(podcasts.items) }]
  return [
    ...pinned,
    ...librarySections(podcasts.items, categories).map((section) => ({
      ...section,
      key: section.category?.id ?? OTHER_SECTION,
    })),
  ]
}

/** A podcast's place as a move left it, until the library shows it there: in a category's list, or among favorites. */
type Move = (Placement & { categoryId: string | null }) | { podcastId: string; favoriteOrder: number | null }

/** A move's key among those pending: a podcast can be moving in its category and among favorites at once. */
const moveKey = (move: Move) => ('favoriteOrder' in move ? `${FAVORITES_SECTION}:${move.podcastId}` : move.podcastId)

/**
 * Moves podcasts, showing them moved at once. Each stays shown where it was
 * put while it is saved and a few seconds after, time for the library to bring
 * it there. A move that fails puts it back, and says so.
 */
function useMoves(podcasts: LoadState<Podcast>, data: Pick<DataApi, 'placePodcast' | 'placeFavorite'>) {
  const [moves, setMoves] = useState<ReadonlyMap<string, Move>>(() => new Map())
  const [moveFailed, setMoveFailed] = useState(false)

  const moved: LoadState<Podcast> = useMemo(
    () =>
      podcasts.status === 'loaded' && moves.size > 0
        ? {
            ...podcasts,
            items: podcasts.items.map((podcast) => {
              const placed = moves.get(podcast.id)
              const favorite = moves.get(`${FAVORITES_SECTION}:${podcast.id}`)
              return placed || favorite ? { ...podcast, ...changesOf(placed), ...changesOf(favorite) } : podcast
            }),
          }
        : podcasts,
    [podcasts, moves],
  )

  function forget(made: Move[]) {
    setMoves((pending) => {
      const left = new Map(pending)
      for (const move of made) if (left.get(moveKey(move)) === move) left.delete(moveKey(move))
      return left
    })
  }

  async function move(made: Move[]) {
    setMoveFailed(false)
    setMoves((pending) => new Map([...pending, ...made.map((m) => [moveKey(m), m] as const)]))
    try {
      await Promise.all(
        made.map((m) =>
          'favoriteOrder' in m
            ? data.placeFavorite(m.podcastId, m.favoriteOrder)
            : data.placePodcast(m.podcastId, m.categoryId, m.libraryOrder),
        ),
      )
      // By then the library has it as saved, or changed again elsewhere, which it should show.
      window.setTimeout(() => forget(made), 5000)
    } catch {
      forget(made)
      setMoveFailed(true)
    }
  }

  return { moved, moveFailed, move: (made: Move[]) => void move(made) }
}

/** What a pending move changes of its podcast. */
function changesOf(move: Move | undefined): Partial<Podcast> {
  if (!move) return {}
  if ('favoriteOrder' in move) return { favoriteOrder: move.favoriteOrder }
  return { categoryId: move.categoryId, libraryOrder: move.libraryOrder }
}

interface PodcastListProps {
  section: ShownSection
  newCounts: ReadonlyMap<string, number>
  drag: LibraryDrag | null
  /** How tall the grid a podcast is dragged from stays. */
  room: number
  bind: ReturnType<typeof useLibraryDrag>['bind']
  onOpen: (podcastId: string) => void
}

function CategorySection({ open, onToggle, onRename, onDelete, ...rows }: PodcastListProps & {
  open: boolean
  onToggle: () => void
  onRename: (category: Category) => void
  onDelete: (category: Category) => void
}) {
  const { section, drag } = rows
  const { category, podcasts, key } = section
  const name = sectionName(section)
  const targeted = drag?.target.section === key
  return (
    <section className="category tray" aria-label={name} data-flip={`section:${key}`}>
      <div
        className={targeted && !open ? 'category-heading drop-into' : 'category-heading'}
        data-drop="heading"
        data-section={key}
        data-flip={`heading:${key}`}
      >
        <h2>
          <button
            type="button"
            className="category-toggle"
            aria-expanded={open}
            aria-label={`${name}, ${podcasts.length === 1 ? '1 podcast' : `${podcasts.length} podcasts`}`}
            onClick={onToggle}
          >
            <span className="category-name">{name}</span>
            <span className="category-count">{podcasts.length}</span>
            <ChevronDownIcon size={18} />
          </button>
        </h2>
        {category && (
          <MoreActions label={`${name} actions`}>
            <button type="button" onClick={() => onRename(category)}>
              Rename
            </button>
            <button type="button" onClick={() => onDelete(category)}>
              Delete
            </button>
          </MoreActions>
        )}
      </div>
      <Collapsible open={open} immediate={drag !== null} className="category-body">
        {podcasts.length === 0 && !targeted ? (
          <p className="category-empty" data-drop="heading" data-section={key} data-flip={`empty:${key}`}>
            No podcasts here yet. Open a podcast to choose its category, or hold one to drag it here.
          </p>
        ) : (
          <PodcastList label={name} {...rows} />
        )}
      </Collapsible>
    </section>
  )
}

/**
 * A section's podcasts, as a grid of covers. While one is dragged, it leaves its place (kept, out
 * of sight, for the touch that holds it) and a gap shows where it would land.
 */
function PodcastList({ label, section, newCounts, drag, room, bind, onOpen }: PodcastListProps & { label: string }) {
  const { key, podcasts } = section
  const gapAt = drag?.target.section === key ? drag.target.index : null
  const gap = (
    <li
      key="drop-gap"
      className="drop-gap"
      data-drop="gap"
      data-section={key}
      data-flip="gap"
      aria-hidden="true"
    >
      {/* Out of sight, for the room its name takes. */}
      {drag && <PodcastCover podcast={drag.item} newCount={0} />}
    </li>
  )
  // The podcast held leaves the list it was picked up from, not a copy of it in another.
  const lifted = drag?.origin.section === key ? podcasts.findIndex((p) => p.id === drag.item.id) : -1
  const count = podcasts.length - (lifted === -1 ? 0 : 1)
  return (
    <ul
      className="podcasts"
      aria-label={label}
      data-drop="list"
      data-section={key}
      data-index={count}
      style={drag?.origin.section === key ? { minHeight: room } : undefined}
    >
      {podcasts.map((podcast, index) => {
        const row = rowKey(key, podcast.id)
        const held = drag?.row === row
        const at = index === lifted ? null : lifted >= 0 && index > lifted ? index - 1 : index
        return (
          <Fragment key={podcast.id}>
            {at !== null && at === gapAt && gap}
            <li
              hidden={held}
              data-drop={held ? undefined : 'row'}
              data-section={key}
              data-index={at ?? undefined}
              data-flip={row}
              {...bind(row)}
            >
              <PodcastCover podcast={podcast} newCount={newCounts.get(podcast.id) ?? 0} onOpen={onOpen} />
            </li>
          </Fragment>
        )
      })}
      {gapAt !== null && gapAt >= count && gap}
    </ul>
  )
}

/** A podcast in the library: its cover, with how many new episodes it has in the corner, over its name. Its author is only spoken. */
function PodcastCover({
  podcast,
  newCount,
  onOpen,
}: {
  podcast: Podcast
  newCount: number
  onOpen?: (podcastId: string) => void
}) {
  return (
    <button type="button" className="plain" onClick={onOpen && (() => onOpen(podcast.id))} tabIndex={onOpen ? undefined : -1}>
      <span className="podcast-artwork">
        <Artwork url={podcast.artworkUrl} />
        {newCount > 0 && (
          <span className="new-count" aria-hidden="true">
            {newCount}
          </span>
        )}
      </span>
      <span className="podcast-title">{podcast.title}</span>
      <span className="visually-hidden">
        {podcast.author && `, ${podcast.author}`}
        {newCount > 0 && (newCount === 1 ? ', 1 new episode' : `, ${newCount} new episodes`)}
      </span>
    </button>
  )
}

/**
 * The podcast being dragged, lifted, under the finger. It is placed by the
 * drag, outside rendering, through `card`.
 */
function DraggedPodcast({
  drag,
  card,
  newCount,
}: {
  drag: LibraryDrag
  card: RefObject<HTMLDivElement | null>
  newCount: number
}) {
  return (
    <div ref={card} className="dragged-podcast" aria-hidden="true" style={{ width: drag.width }}>
      <div className={drag.settling ? 'podcasts dragged-card settling' : 'podcasts dragged-card'}>
        <PodcastCover podcast={drag.item} newCount={newCount} />
      </div>
    </div>
  )
}

/** Asks before deleting a category, saying its podcasts stay, in Other. */
function DeleteCategory({
  category,
  onDelete,
  onClose,
}: {
  category: Category
  /** Rejects if deleting failed. */
  onDelete: () => Promise<void>
  onClose: () => void
}) {
  const [step, setStep] = useState<'confirming' | 'sending' | 'failed'>('confirming')

  async function handleConfirm() {
    setStep('sending')
    try {
      await onDelete()
      onClose()
    } catch {
      setStep('failed')
    }
  }

  return (
    <section
      className="confirm-sheet"
      role="alertdialog"
      aria-labelledby="delete-category-title"
      aria-describedby="delete-category-detail"
    >
      <h2 id="delete-category-title">Delete {category.name}?</h2>
      <p id="delete-category-detail">Its podcasts stay in your library, in {OTHER}.</p>
      <button type="button" className="primary" onClick={() => void handleConfirm()} disabled={step === 'sending'}>
        Delete
      </button>
      <button type="button" onClick={onClose} disabled={step === 'sending'}>
        Cancel
      </button>
      {step === 'failed' && <p role="alert">Couldn’t delete the category. Check your connection and try again.</p>}
    </section>
  )
}

const errorMessages: Record<SubscribeFailure, string> = {
  invalidUrl: 'Enter a feed URL that starts with http:// or https://.',
  unreachable: 'Couldn’t reach that feed. Check the URL and try again.',
  notAFeed: 'That URL isn’t a podcast feed.',
  failed: 'Couldn’t subscribe. Try again.',
  offline: 'Couldn’t subscribe. Check your connection and try again.',
  lost: 'Couldn’t check on the subscription. Reload to see if it was added.',
}

/**
 * Asks for a feed URL to subscribe to, over the library. It stays while the
 * feed is checked, saying how that goes, and gives way to the podcast once
 * it is added. Cancel, Escape and a tap outside it close it.
 */
function AddPodcastDialog({
  data,
  titleOf,
  onSubscribed,
  onClose,
}: {
  data: Pick<DataApi, 'subscribeToFeed' | 'observeSubscribeRequest'>
  titleOf: (podcastId: string) => string | undefined
  onSubscribed: (podcastId: string) => void
  onClose: () => void
}) {
  const [feedUrl, setFeedUrl] = useState('')
  const { state, busy, subscribe } = useSubscribe(data)
  const error = failureMessage(state, errorMessages)

  useEffect(() => {
    if (state?.status === 'subscribed') onSubscribed(state.podcastId)
  }, [state, onSubscribed])

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void subscribe(feedUrl)
  }

  return (
    <Dialog id="add-podcast-title" title="Add podcast" onClose={onClose}>
      <form className="add-podcast" onSubmit={handleSubmit} noValidate>
        <label>
          Feed URL
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            autoFocus
            placeholder="https://"
            value={feedUrl}
            onChange={(e) => setFeedUrl(e.target.value)}
          />
        </label>
        {state?.status === 'pending' && <p role="status">Checking the feed…</p>}
        {state?.status === 'alreadySubscribed' && (
          <p role="status">
            {titleOf(state.podcastId)
              ? `You’re already subscribed to ${titleOf(state.podcastId)}.`
              : 'You’re already subscribed to that podcast.'}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <DialogActions onClose={onClose} submit="Subscribe" busy={busy} />
      </form>
    </Dialog>
  )
}

/**
 * Brings in every subscription from another podcast app, from the OPML file
 * it exports. The file picker is opened from the library's "More actions";
 * this holds its input, out of sight, and says how the import goes.
 */
function OpmlImport({
  state,
  onImport,
  input,
  busy,
}: {
  state: ImportState
  onImport: (file: File) => void
  input: RefObject<HTMLInputElement | null>
  busy: boolean
}) {
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    // Cleared, so choosing the same file again imports it again.
    event.target.value = ''
    if (file) onImport(file)
  }

  return (
    <section className="opml-import">
      <input
        ref={input}
        type="file"
        className="visually-hidden"
        aria-label="Import OPML file"
        tabIndex={-1}
        accept=".opml,.xml,text/x-opml,text/xml,application/xml"
        onChange={handleChange}
        disabled={busy}
      />
      {state.status === 'tooLarge' && <p role="alert">That file is too big for an OPML file (over 5 MB).</p>}
      {state.status === 'invalid' && <p role="alert">That file isn’t a valid OPML file.</p>}
      {state.status === 'empty' && <p role="alert">That OPML file lists no podcast feeds.</p>}
      {(state.status === 'importing' || state.status === 'finished') && <ImportSummary state={state} />}
    </section>
  )
}

function ImportSummary({ state }: { state: Extract<ImportState, { status: 'importing' | 'finished' }> }) {
  return (
    <div role="status" aria-label="OPML import">
      {state.status === 'importing' ? (
        <p>
          Importing podcasts: {state.done} of {state.total} done…
        </p>
      ) : (
        <>
          <p>
            Import finished: {state.added} added, {state.skipped} already in your library, {state.failed.length} failed.
          </p>
          {state.failed.length > 0 && (
            <>
              <p>Couldn’t add these. Check their feed URLs in the other app and subscribe to them by URL:</p>
              <ul aria-label="Feeds not added">
                {state.failed.map((feed) => (
                  <li key={feed.feedUrl}>{feed.title ?? feedHost(feed.feedUrl)}</li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  )
}

/** Names a feed with no title by its host alone: the rest of a feed URL can hold a private feed's access token. */
function feedHost(feedUrl: string): string {
  try {
    return new URL(feedUrl).host || 'A feed with no name'
  } catch {
    return 'A feed with no name'
  }
}
