import { act, renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { book } from './test/books'
import { FakeNativeBridge, fakeAuth, fakeDataApi, fakeIphoneServices } from './test/fakes'
import { owner } from './test/shows'
import { useBookAvailability, useBookDownload, useBookDownloadProblem, useBookDownloads } from './useBookDownloads'
import type { BookDownload } from './books'

async function setup() {
  const native = new FakeNativeBridge()
  const service = native.openPage().books
  const player = fakeIphoneServices({ auth: fakeAuth(owner), data: fakeDataApi() }).player
  const catalog = { library: 'Books', books: [book] }
  await service.bindAccount({ owner: 'person' })
  const report = (bytes: number) => native.books.report({ book, current: true, status: 'downloading', bytes, total: 1000 })
  const open = () => renderHook(() => {
    const shelf = useBookDownloads(service, catalog, true, player)
    return { shelf, availability: useBookAvailability(shelf), error: useBookDownloadProblem(shelf) }
  })
  return { native, service, report, open }
}

it('defers progress with no byte display and reads only active attempts while a row is on screen', async () => {
  const { native, open, report } = await setup()
  report(0)
  const { result } = open()
  await act(async () => {})
  const before = result.current.availability
  expect(before.get(book.id)?.status).toBe('downloading')
  await act(async () => {
    for (let n = 1; n <= 40; n++) report(n)
  })
  expect(native.books.snapshotReads).toBe(1)
  expect(native.books.progressReads).toBe(0)
  const row = renderHook(() => useBookDownload(result.current.shelf, book.id))
  await act(async () => {})
  expect(row.result.current).toMatchObject({ bytes: 40 })
  expect(native.books.progressReads).toBe(1)
  for (let i = 1; i <= 10; i++) await act(async () => report(40 + i))
  expect(row.result.current).toMatchObject({ bytes: 50 })
  expect(native.books.progressReads).toBe(11)
  expect(native.books.snapshotReads).toBe(1)
  expect(result.current.availability).toBe(before)
  await act(async () => native.books.report({ book, current: true, status: 'downloaded', bytes: 1000 }))
  expect(row.result.current).toMatchObject({ status: 'downloaded', bytes: 1000 })
  expect(native.books.snapshotReads).toBe(2)
})

it('coalesces progress and status during the opening read and still resumes an interrupted transfer once', async () => {
  const { service, report, open, native } = await setup()
  let release!: (files: BookDownload[]) => void
  const held = new Promise<BookDownload[]>(resolve => { release = resolve })
  const read = vi.spyOn(service, 'downloads').mockReturnValueOnce(held)
  const download = vi.spyOn(service, 'download').mockResolvedValue(undefined)
  open()
  await act(async () => {
    report(0)
    for (let n = 1; n < 20; n++) report(n)
    native.books.report({ book, current: true, status: 'interrupted', bytes: 20, total: 100 })
  })
  expect(read).toHaveBeenCalledOnce()
  expect(download).not.toHaveBeenCalled()
  await act(async () => release([]))
  expect(download).toHaveBeenCalledExactlyOnceWith({ id: book.id })
  // The latest full snapshot, then the command's confirmation.
  expect(read).toHaveBeenCalledTimes(3)
})

it('a transfer identity mismatch requires a snapshot and never advances the wrong attempt', async () => {
  const { service, report, open, native } = await setup()
  report(10)
  const { result } = open()
  await act(async () => {})
  const row = renderHook(() => useBookDownload(result.current.shelf, book.id))
  vi.spyOn(service, 'downloadProgress').mockResolvedValueOnce([{ attempt: 'retired', bytes: 800 }])
  await act(async () => report(20))
  expect(native.books.snapshotReads).toBe(2)
  expect(row.result.current).toMatchObject({ bytes: 20 })
})
