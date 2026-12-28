import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BookCover } from './BookCover'
import { book } from './test/books'
import { bookCovers } from './useBookCover'

afterEach(() => vi.unstubAllGlobals())

it('loads only nearby rows and shares that image with other views of the same catalog', async () => {
  let intersect!: (items: { target: Element; isIntersecting: boolean }[]) => void
  const unobserve = vi.fn()
  const start = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof intersect) {
      start()
      intersect = callback
    }
    observe() {}
    unobserve = unobserve
  })
  const cover = vi.fn().mockResolvedValue({ image: book.cover })
  const covers = bookCovers({ cover })
  const view = render(<>
    <BookCover lazy book={book} covers={covers} />
    <BookCover lazy book={{ ...book, id: 'second', title: 'Other' }} covers={covers} />
  </>)
  const [first, second] = Array.from(view.container.querySelectorAll('span'))
  expect(start).toHaveBeenCalledOnce()
  expect(cover).not.toHaveBeenCalled()
  await act(async () => intersect([{ target: first, isIntersecting: true }, { target: second, isIntersecting: false }]))
  expect(cover).toHaveBeenCalledExactlyOnceWith({ id: book.id })
  expect(screen.getByRole('img', { name: 'Windward cover' })).toHaveAttribute('src', book.cover)
  view.unmount()
  expect(unobserve).toHaveBeenCalledWith(second)
  await act(async () => intersect([{ target: second, isIntersecting: true }]))
  const hero = render(<BookCover book={{ ...book }} size="hero" covers={covers} />)
  expect(await screen.findByRole('img')).toHaveAttribute('src', book.cover)
  expect(cover).toHaveBeenCalledOnce()
  hero.rerender(<BookCover book={book} size="hero" covers={bookCovers({ cover })} />)
  expect(await screen.findByRole('img')).toHaveAttribute('src', book.cover)
  expect(cover).toHaveBeenCalledTimes(2)
})

it('shares in-flight reads, retries failures, and evicts a picture the browser cannot decode', async () => {
  const cover = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ image: book.cover })
  const covers = bookCovers({ cover })
  await expect(Promise.all([covers.load('one'), covers.load('one')])).resolves.toEqual([undefined, undefined])
  const view = render(<BookCover book={book} covers={covers} />)
  fireEvent.error(await screen.findByRole('img'))
  expect(screen.queryByRole('img')).toBeNull()
  view.unmount()
  await expect(covers.load('one')).resolves.toBe(book.cover)
  expect(cover).toHaveBeenCalledTimes(3)
})

it('retries a mounted row after a shelf refresh if the earlier request failed offline', async () => {
  const cover = vi.fn().mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ image: book.cover })
  const covers = bookCovers({ cover })
  const view = render(<BookCover book={book} covers={covers} />)
  await act(async () => {})
  expect(screen.queryByRole('img')).toBeNull()
  view.rerender(<BookCover book={{ ...book }} covers={covers} />)
  expect(await screen.findByRole('img')).toHaveAttribute('src', book.cover)
  expect(cover).toHaveBeenCalledTimes(2)
})

it('bounds retained images by count and size', async () => {
  const cover = vi.fn().mockResolvedValue({ image: book.cover })
  const covers = bookCovers({ cover })
  for (let i = 0; i <= 24; i++) await covers.load(String(i))
  await covers.load('24')
  expect(cover).toHaveBeenCalledTimes(25)
  await covers.load('0')
  expect(cover).toHaveBeenCalledTimes(26)
  cover.mockResolvedValue({ image: 'x'.repeat(1_100_000) })
  for (let i = 0; i < 4; i++) await covers.load('large' + i)
  await covers.load('large0')
  expect(cover).toHaveBeenCalledTimes(31)
})
