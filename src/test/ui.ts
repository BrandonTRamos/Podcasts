import { act, fireEvent, screen, within } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { HOLD_MS } from '../pressToDrag'
import type { DataApi, EpisodeStateChange } from '../services'
import type { FakeNativeBridge } from './fakeNativeBridge'

type User = ReturnType<typeof userEvent.setup>

/** Opens the Library tab in the app under test. */
export async function openLibrary(user: User, ui: Pick<typeof screen, 'findByRole'> = screen) {
  const tabs = await ui.findByRole('navigation', { name: 'Sections' })
  await user.click(within(tabs).getByRole('button', { name: 'Library' }))
}

/** Opens the common test show's episode list from the Library tab. */
export async function openExampleShow(user: User) {
  await openLibrary(user)
  // The mini player names the show too.
  const podcasts = await screen.findByRole('list', { name: 'Podcasts' })
  await user.click(within(podcasts).getByRole('button', { name: /The Example Show/ }))
  await screen.findByRole('list', { name: 'Episodes' })
}

/** Opens the "More actions" of the one episode in `row` (an episode's list item, or a list of one). Gives the menu. */
export async function openActions(user: User, row: HTMLElement) {
  await user.click(within(row).getByRole('button', { name: /^More actions/ }))
  return actionsMenu(row)
}

/** Chooses an action from the episode’s More actions menu. */
export async function chooseAction(user: User, row: HTMLElement, name: string) {
  const menu = await openActions(user, row)
  await user.click(within(menu).getByRole('button', { name }))
}

/** Opens the show notes of the one episode in `row`: by the "i" beside it where there is one, or else by its title. */
export async function openShowNotes(user: User, row: HTMLElement) {
  const info = within(row).queryByRole('button', { name: /^Show notes for / })
  await user.click(info ?? within(within(row).getByRole('heading')).getByRole('button'))
}

/** Names the button that plays the episode titled `title`, in a list: "Play", the title, then its length or the time left, if known. */
export const plays = (title: string) => (name: string) => name === `Play ${title}` || name.startsWith(`Play ${title}, `)

/** As `plays`, for the button that pauses it while it plays. */
export const pauses = (title: string) => (name: string) => name === `Pause ${title}` || name.startsWith(`Pause ${title}, `)

/** How much of the ring round a play button is drawn as heard, in whole percent. Null if its arc is empty. */
export function heardShare(playButton: HTMLElement) {
  const drawn = playButton.querySelector('circle[stroke-dasharray]')?.getAttribute('stroke-dasharray')
  return drawn ? Math.round(parseFloat(drawn)) : null
}

/** Chooses one of the library's own actions (New category, Import OPML file) from its "More actions". */
export async function chooseLibraryAction(user: User, name: string) {
  await user.click(await screen.findByRole('button', { name: 'More actions' }))
  await user.click(screen.getByRole('button', { name }))
}

/** Refreshes the audiobooks, from "More actions" in Audiobooks. */
export const refreshBooks = (user: User) => chooseLibraryAction(user, 'Refresh books')

/** Disconnects Audiobookshelf, from Settings where it is open and else from "More actions" in Audiobooks, and confirms it. */
export async function disconnectBooks(user: User) {
  const name = 'Disconnect Audiobookshelf'
  if (screen.queryByRole('heading', { name: 'Settings', level: 1 })) await user.click(await screen.findByRole('button', { name }))
  else await chooseLibraryAction(user, name)
  const question = screen.getByRole('alertdialog', { name: `${name}?` })
  await user.click(within(question).getByRole('button', { name: 'Disconnect' }))
}

/** Signs out from Settings, opened from wherever the app is but now playing. */
export async function signOutFromSettings(user: User) {
  await openSettings(user)
  await user.click(await screen.findByRole('button', { name: 'Sign out' }))
}

/**
 * The iPhone app goes to the background, where JavaScript is stopped, or
 * comes back. Native code is told first, as it is on the phone. Delete
 * `document.visibilityState` after each test that uses this.
 */
export async function setIphoneVisibility({ native }: { native: FakeNativeBridge }, state: 'hidden' | 'visible') {
  native.background(state === 'hidden')
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
}

/**
 * A change to an episode, saved now on another device, whose view of the fake
 * backend is `device`. The app under test hears of it as it would.
 */
export async function saveOn(device: Pick<DataApi, 'saveEpisodeState'>, episodeId: string, podcastId: string, change: EpisodeStateChange) {
  await act(async () => void (await device.saveEpisodeState(episodeId, podcastId, change, new Date().toISOString())))
}

/** The phone asks for less motion, or doesn't. Undo it with `vi.unstubAllGlobals`. */
export function stubReducedMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduced-motion'),
    addEventListener() {},
    removeEventListener() {},
  }))
}

/** Drags a finger down the page from near its top by `distance`, then lets go. */
export async function pull(distance: number) {
  const at = (y: number) => ({ touches: [{ clientX: 150, clientY: y }], changedTouches: [{ clientX: 150, clientY: y }] })
  fireEvent.touchStart(window, at(100))
  for (let y = 100; y <= 100 + distance; y += 20) fireEvent.touchMove(window, at(y))
  fireEvent.touchMove(window, at(100 + distance))
  fireEvent.touchEnd(window, { touches: [], changedTouches: [{ clientX: 150, clientY: 100 + distance }] })
  await act(() => Promise.resolve())
}

/** A finger at `y`, as a touch event carries it. */
export const finger = (y: number) => ({ touches: [{ clientX: 10, clientY: y }], changedTouches: [{ clientX: 10, clientY: y }] })

/** The finger at `y` lifted, as a touch's last event carries it. */
export const lifted = (y: number) => ({ touches: [], changedTouches: [{ clientX: 10, clientY: y }] })

/** Lets a press last long enough to pick up what the finger is on. */
export const hold = () => act(() => new Promise((resolve) => setTimeout(resolve, HOLD_MS + 50)))

/** Opens Search, taps the listed podcast titled `title`, and waits for its preview episodes to load. */
export async function openPreview(user: User, title: string) {
  if (!screen.queryByRole('heading', { name: 'Search' })) {
    await user.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Search' }))
    await screen.findByRole('heading', { name: 'Search' })
  }
  await screen.findByRole('list', { name: 'Top shows' })
  const card = screen
    .getAllByRole('listitem')
    .find((li) => within(li).queryByRole('heading', { name: title }) !== null)
  if (!card) throw new Error(`No search result titled ${title}`)
  await user.click(card)
  await screen.findByRole('list', { name: 'Episodes' })
}

/** The mini player region at the foot of the screen. */
export function miniPlayer() {
  return screen.getByRole('region', { name: 'Mini player' })
}

/** The list item in the Episodes list whose heading is `title`. */
export function episodeRow(title: string) {
  const list = screen.getByRole('list', { name: 'Episodes' })
  const item = within(list)
    .getAllByRole('listitem')
    .find((li) => within(li).queryByRole('heading', { name: title }) !== null)
  if (!item) throw new Error(`No episode row titled ${title}`)
  return item
}

/** The seek bar as drawn, which the slider lies over. */
const seekSegments = () => screen.getByRole('slider', { name: 'Seek' }).previousElementSibling as HTMLElement

/** How much of the seek bar is filled, as a share of it. */
export const seekFill = () => Number(seekSegments().style.getPropertyValue('--at'))

/** Where the seek bar has a gap for a chapter's start, as shares of it. */
export const seekGaps = () =>
  Array.from(seekSegments().children).slice(1).map((segment) => Number((segment as HTMLElement).style.getPropertyValue('--from')))

/** The app that `element` is in, as a test may have several open. */
function appOf(element?: HTMLElement) {
  let root = element
  while (root?.parentElement && root.parentElement !== document.body) root = root.parentElement
  return root?.isConnected ? within(root) : screen
}

/** The open sheet, named `title` if given, in the app that `near` is in. Null if none is open. */
export const findSheet = (title?: string | RegExp, near?: HTMLElement) =>
  appOf(near).queryByRole('dialog', title === undefined ? {} : { name: title })

/** The open menu of the episode in `row`: its sheet, or the panel beside the button in the Queue. */
export function actionsMenu(row: HTMLElement) {
  const label = within(row).getByRole('button', { name: /^More actions/ }).getAttribute('aria-label')!
  return within(row).queryByRole('group', { name: label }) ??
    appOf(row).getByRole('dialog', { name: label.replace(/^More actions for /, '').replace(/\s+/g, ' ').trim() })
}

/** The names of the actions in an open menu, in order, without their explanations or the sheet's Close. */
export function actionNames(menu: HTMLElement) {
  return within(menu).getAllByRole('button')
    .map((button) => {
      const labelledBy = button.getAttribute('aria-labelledby')
      return button.getAttribute('aria-label') ?? (labelledBy ? document.getElementById(labelledBy)?.textContent : button.textContent)
    })
    .filter((name) => name !== 'Close')
}

/** Closes the open sheet with its Close button. */
export async function closeSheet(user: User, near?: HTMLElement) {
  await user.click(within(appOf(near).getByRole('dialog')).getByRole('button', { name: 'Close' }))
}

/** Taps outside the open `sheet`, on the dimmed screen around it. */
export async function tapOutside(user: User, sheet: HTMLElement) {
  await user.click(sheet.parentElement!)
}

/** Opens Settings, unless it shows already. Its gear is on a tab's own screen, so a deeper screen is left for that first. */
export async function openSettings(user: User) {
  const tabs = await screen.findByRole('navigation', { name: 'Sections' })
  if (screen.queryByRole('heading', { name: 'Settings', level: 1 })) return
  if (!screen.queryByRole('button', { name: 'Settings' })) await user.click(within(tabs).getByRole('button', { current: 'page' }))
  await user.click(await screen.findByRole('button', { name: 'Settings' }))
  await screen.findByRole('heading', { name: 'Settings', level: 1 })
}
