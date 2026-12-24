import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../App'
import type { Book } from '../books'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './fakes'
import { owner } from './shows'
import { openLibrary, setIphoneVisibility } from './ui'

/**
 * Opens the signed-in iPhone app. Tests that use `replacePage` or `relaunch`
 * must delete `document.visibilityState` afterwards.
 */
export async function launch(data = fakeDataApi()) {
  const device = new FakeDevice()
  const auth = fakeAuth(owner, { device })
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const open = (bridge: FakeNativeBridge) =>
    render(<App services={fakeIphoneServices({ auth, device, data, native: bridge })} />)
  const app = open(native)
  const user = userEvent.setup()
  return {
    user,
    native,
    device,
    auth,
    data,
    async replacePage() {
      native.endPage()
      app.unmount()
      await setIphoneVisibility({ native }, 'visible')
      open(native)
    },
    async relaunch() {
      await setIphoneVisibility({ native }, 'hidden')
      const next = native.endApp()
      app.unmount()
      await setIphoneVisibility({ native: next }, 'visible')
      open(next)
      return next
    },
  }
}

export const book = {
  id: 'one',
  title: 'Windward',
  author: 'Alex Lake',
  duration: 3660,
  format: 'M4B',
  supported: true,
  edition: 'Read by Robin Green · 2025',
  cover: 'data:image/jpeg;base64,AA==',
}

export const booksTab = () => screen.getByRole('tab', { name: 'Audiobooks' })

export const button = (name: string | RegExp) => screen.findByRole('button', { name })

/** Opens Audiobooks and connects it to a server with these recordings. */
export async function connectShelf({ user, native }: Pick<Awaited<ReturnType<typeof launch>>, 'user' | 'native'>, books: Book[]) {
  native.books.pages = [books]
  await openLibrary(user)
  await user.click(booksTab())
  await user.click(await button('Connect Audiobookshelf'))
  await screen.findByRole('list', { name: 'Audiobooks' })
}

/** The one row of a list whose book has this title, as the row shows it. */
export function bookRow(title: string, list = 'Audiobooks') {
  const rows = Array.from(screen.getByRole('list', { name: list }).children as HTMLCollectionOf<HTMLElement>)
  const found = rows.filter((row) => row.querySelector('strong')?.textContent === title)
  if (found.length !== 1) throw new Error(`${found.length} rows are titled ${title}`)
  return found[0]
}

/** The titles in a list of books, from the top. */
export const bookTitles = (list = 'Audiobooks') =>
  Array.from(screen.getByRole('list', { name: list }).children).map((row) => row.querySelector('strong')?.textContent)
