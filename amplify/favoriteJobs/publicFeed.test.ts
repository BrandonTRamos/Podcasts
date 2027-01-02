import { expect, test, vi } from 'vitest'
import { digest, publicFeed, safeEnclosure } from './publicFeed'

const feedUrl = 'https://feeds.example.org/podcast'
const show = { title: 'Ordinary Show 103', feedUrl }

test('a paid or tokenized subscription is excluded before directory requests', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  for (const suffix of ['?key=one', '#paid', '/%74oken/a', '/secret', '/member', '/patreon', '/AD-FREE', '/exclusive', '/%2570rivate']) {
    expect(await publicFeed({ ...show, feedUrl: feedUrl + suffix })).toBeNull()
  }
  expect(await publicFeed({ ...show, feedUrl: 'https://user:pass@example.org/path' })).toBeNull()
  for (const title of ['Secret Show', 'Subscriber Edition', 'A.Paid', 'Title https://private.test/', 'code 123456', '⭐️', 'a'.repeat(25)]) {
    expect(await publicFeed({ ...show, title })).toBeNull()
  }
  expect(fetch).not.toHaveBeenCalled()
})

test('search sends only ordinary title words and requires an exact address, including edition', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ results: [{ feedUrl: feedUrl + '/other' }] }))
    .mockResolvedValueOnce(Response.json({ results: [{ feedUrl }] }))
  vi.stubGlobal('fetch', request)
  expect(await publicFeed(show)).toBeNull()
  expect(await publicFeed(show)).toBe(digest(feedUrl))
  expect(new URL(request.mock.calls[0][0]).searchParams.get('term')).toBe('Ordinary Show')
  expect(String(request.mock.calls)).not.toContain('feeds.example')
})

test('directory outages are retryable and never interpreted as permission', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json({})))
  await expect(publicFeed(show)).rejects.toThrow()
  await expect(publicFeed(show)).rejects.toThrow()
})

test('do not transfer paid or private media even on a public feed', () => {
  for (const path of ['/paid/foo.mp3', '/%70remium/file.mp3', '/episode?token=x', '/ep?X-Amz-Signature=abc', '/ep?access_token=secret']) {
    expect(safeEnclosure('https://media.example' + path)).toBe(false)
  }
  expect(safeEnclosure('https://user:pass@media.example/ep')).toBe(false)
  expect(safeEnclosure('https://media.example/ep.mp3?source=rss')).toBe(true)
})

test('secret can be an episode topic without authorizing private editions or URLs', () => {
  const url = 'https://media.example/episode.mp3'
  const title = 'The Secret to Marriage [Re-Run]'
  expect(safeEnclosure(url, title)).toBe(true)
  expect(safeEnclosure(url, title + ' (Subscribers Only)')).toBe(false)
  expect(safeEnclosure(url, 'Secret Feed')).toBe(false)
  expect(safeEnclosure(url + '/%73ecret', title)).toBe(false)
  expect(safeEnclosure(url + '?secret=value', title)).toBe(false)
})
