import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, it } from 'vitest'
import { book, button, connectShelf, launch } from './test/books'
import { fakeDataApi } from './test/fakes'
import { startDownload } from './test/nativePlayback'
import { first, second, show } from './test/shows'
import { downloadsTab, episodeRow, openExampleShow } from './test/ui'

async function openShow() {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [first, second])
  const app = await launch(data)
  await openExampleShow(app.user)
  return app
}

const tabs = () => within(screen.getByRole('navigation', { name: 'Sections' }))
const tab = () => tabs().getByRole('button', { name: downloadsTab })
const marked = () => waitFor(() => expect(tab()).toHaveAccessibleName('Downloads, downloading'))
const unmarked = () => waitFor(() => expect(tab()).toHaveAccessibleName('Downloads'))

it('marks the Downloads tab while any episode is downloading', async () => {
  const app = await openShow()
  await unmarked()

  await startDownload(app, episodeRow(first.title))
  await marked()
  await startDownload(app, episodeRow(second.title))
  await act(async () => app.native.downloads.arrive(first.title, 500, 1000))
  await act(async () => app.native.downloads.finish(first.title))
  await marked()

  await act(async () => app.native.downloads.finish(second.title))
  await unmarked()
})

it('leaves the mark off while the Downloads tab is selected', async () => {
  const app = await openShow()
  await startDownload(app, episodeRow(first.title))
  await marked()

  await app.user.click(tab())
  expect(tab()).toHaveAttribute('aria-current', 'page')
  await unmarked()

  await app.user.click(tabs().getByRole('button', { name: 'Latest' }))
  await marked()
})

it('drops the mark when a download fails, stops or is cancelled', async () => {
  const app = await openShow()
  await startDownload(app, episodeRow(first.title))
  await marked()
  await act(async () => app.native.downloads.fail(first.title, 'unavailable'))
  await unmarked()

  await startDownload(app, episodeRow(second.title))
  await marked()
  await act(async () => app.native.downloads.interrupt(second.title, 400))
  await act(async () => app.native.downloads.interrupt(second.title, 400))
  await unmarked()
  expect(app.native.downloads.running()).toEqual([])

  await app.user.click(await button('Resume download'))
  await marked()
  await app.user.click(tab())
  await app.user.click(await button(/^Cancel download/))
  await app.user.click(tabs().getByRole('button', { name: 'Latest' }))
  await unmarked()
})

it('marks the Downloads tab while an audiobook is downloading', async () => {
  const app = await launch()
  await connectShelf(app, [book])
  await unmarked()

  await app.user.click(await button('Download Windward'))
  await marked()
  await app.user.click(tabs().getByRole('button', { name: 'Latest' }))
  await act(async () => app.native.books.report({ book, current: true, status: 'downloading', bytes: 500, total: 1000 }))
  await marked()

  await act(async () => app.native.books.report({ book, current: true, status: 'downloaded', bytes: 1000 }))
  await unmarked()
})
