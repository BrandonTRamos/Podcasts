import { act, fireEvent, screen, within } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import type { FakeNativeBridge } from './fakeNativeBridge'

type User = ReturnType<typeof userEvent.setup>

/** Opens the Library tab in the app under test. */
export async function openLibrary(user: User, ui: Pick<typeof screen, 'findByRole'> = screen) {
  const tabs = await ui.findByRole('navigation', { name: 'Sections' })
  await user.click(within(tabs).getByRole('button', { name: 'Library' }))
}

/** Opens the "More actions" of the one episode in `row` (an episode's list item, or a list of one). */
export async function openActions(user: User, row: HTMLElement) {
  await user.click(within(row).getByRole('button', { name: 'More actions' }))
}

/** Chooses one of an episode's actions (Mark played, Play next, Add to queue, Download) from its "More actions". */
export async function chooseAction(user: User, row: HTMLElement, name: string) {
  await openActions(user, row)
  await user.click(within(row).getByRole('button', { name }))
}

/** Opens the show notes of the one episode in `row`, by the "i" beside it. */
export async function openShowNotes(user: User, row: HTMLElement) {
  await user.click(within(row).getByRole('button', { name: /^Show notes for / }))
}

/** Chooses one of the library's own actions (Import OPML file, Sign out) from its "More actions". */
export async function chooseLibraryAction(user: User, name: string) {
  await user.click(await screen.findByRole('button', { name: 'More actions' }))
  await user.click(screen.getByRole('button', { name }))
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

/** Drags a finger down the page from near its top by `distance`, then lets go. */
export async function pull(distance: number) {
  const at = (y: number) => ({ touches: [{ clientX: 150, clientY: y }], changedTouches: [{ clientX: 150, clientY: y }] })
  fireEvent.touchStart(window, at(100))
  for (let y = 100; y <= 100 + distance; y += 20) fireEvent.touchMove(window, at(y))
  fireEvent.touchMove(window, at(100 + distance))
  fireEvent.touchEnd(window, { touches: [], changedTouches: [{ clientX: 150, clientY: 100 + distance }] })
  await act(() => Promise.resolve())
}
