import { render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { App } from './App'
import { book, bookRow, button, connectShelf, launch as launchBooks } from './test/books'
import { fakeAuth, fakeDataApi, fakeIphoneServices, FakeNativeBridge } from './test/fakes'
import { loadLength, playTo } from './test/nativePlayback'
import { episodeRow, miniPlayer, openExampleShow, plays } from './test/ui'
import { first, owner, second, show } from './test/shows'

/** Starts the first of the show's episodes, with the app on the show's page. */
async function playFirst(durationSeconds: number | null) {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [{ ...first, durationSeconds }, second])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  render(<App services={fakeIphoneServices({ auth, data, native })} />)
  const user = userEvent.setup()
  await openExampleShow(user)
  await user.click(within(episodeRow(first.title)).getByRole('button', { name: plays(first.title) }))
  return { native, user }
}

/** The line of the share heard, which assistive technology skips. */
const heardLine = () => within(miniPlayer()).queryByRole('progressbar', { hidden: true }) as HTMLProgressElement | null

it('shows how much of an episode is heard, and moves as it plays', async () => {
  const app = await playFirst(2700)
  await playTo(app.native, 675, 2700)
  expect(heardLine()!.position).toBe(0.25)

  await playTo(app.native, 1350)
  expect(heardLine()!.position).toBe(0.5)
  expect(within(miniPlayer()).queryByRole('progressbar')).not.toBeInTheDocument()

  await app.user.click(within(episodeRow(second.title)).getByRole('button', { name: plays(second.title) }))
  expect(heardLine()!.position).toBe(0)
})

it('shows no line until the length is known', async () => {
  const app = await playFirst(null)
  await playTo(app.native, 30)
  expect(miniPlayer()).toHaveTextContent(first.title)
  expect(heardLine()).toBeNull()

  await loadLength(app.native, 120)
  expect(heardLine()!.position).toBe(0.25)
})

it('shows how much of an audiobook is heard, and none for one of unknown length', async () => {
  const app = await launchBooks()
  await connectShelf(app, [{ ...book, duration: 0 }])
  await app.user.click(within(bookRow(book.title)).getByRole('button', { name: /^Windward/ }))
  await app.user.click(await button('Play'))
  await app.user.click(await button('Close now playing'))
  expect(heardLine()).toBeNull()

  await playTo(app.native, 900, 3600)
  expect(heardLine()!.position).toBe(0.25)
  await playTo(app.native, 1800)
  expect(heardLine()!.position).toBe(0.5)
})
