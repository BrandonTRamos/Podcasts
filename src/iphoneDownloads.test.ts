import { expect, it, vi } from 'vitest'
import { createIphoneDownloads } from './iphoneDownloads'
import type { NativeDownloads, NativeDownloadsEvent, NativeDownloadsState } from './native/downloads'
import { FakeDevice } from './test/fakes'
import { first } from './test/shows'

const episode = { id: 'one', podcastId: 'show', ...first }
const initial: NativeDownloadsState = {
  binding: 'a', version: 1, settled: true, downloads: [{ episode, status: 'downloading', bytes: 10, total: 1000 }],
}
const complete: NativeDownloadsState = {
  ...initial, version: 4, downloads: [{ episode, status: 'downloaded', bytes: 1000, url: 'file:///ready', adFree: true }],
}
const progress = { binding: 'a', since: 1, version: 2, progress: [{ id: 'one', bytes: 500, total: 1000 }] }

async function open() {
  let report!: (state: NativeDownloadsEvent) => void
  const read = vi.fn().mockResolvedValue(initial)
  const native: NativeDownloads = {
    bindAccount: async () => ({ binding: 'a' }), read, clear: vi.fn(), start: vi.fn(), remove: vi.fn(),
    onState(callback) { report = callback; return () => {} },
  }
  const { storage, isOnline, watchConnectivity } = new FakeDevice()
  const api = createIphoneDownloads(native, {
    storage, isOnline, watchConnectivity, playbackLog: { record: vi.fn(), loaded: vi.fn(), lines: () => [] },
  })
  await api.bindAccount('listener')
  await api.copiesKnown()
  return { downloads: api.open(), read, report }
}

it('notifies only the affected rows and progress viewers between snapshots', async () => {
  const { downloads, report } = await open()
  const files = vi.fn()
  const list = vi.fn()
  const active = vi.fn()
  const other = vi.fn()
  downloads.subscribeFiles(files)
  downloads.subscribe(list)
  const stop = downloads.subscribe(active, 'one')
  downloads.subscribe(other, 'two')
  report(progress)
  report(progress)
  report({ ...progress, version: 3, progress: [{ id: 'one', bytes: 750, total: 1000 }] })
  expect(downloads.get('one')).toEqual({ status: 'downloading', bytes: 750, total: 1000 })
  expect(active).toHaveBeenCalledTimes(2)
  expect(list).toHaveBeenCalledTimes(2)
  expect(files).not.toHaveBeenCalled()
  expect(other).not.toHaveBeenCalled()
  stop()
  report(complete)
  report(progress)
  report({ ...progress, binding: 'previous', version: 5 })
  expect(files).toHaveBeenCalledOnce()
  expect(active).toHaveBeenCalledTimes(2)
  expect(downloads.get('one')).toEqual({ status: 'downloaded', bytes: 1000, adFree: true })
  expect(downloads.localCopy('one')).toBe('file:///ready')
})

it('recovers a missed snapshot once and rejects bytes from before a removal', async () => {
  const { read, downloads, report } = await open()
  read.mockResolvedValueOnce(complete)
  report({ ...progress, since: 2, version: 3 })
  report({ ...progress, since: 2, version: 4 })
  expect(read).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(downloads.localCopy('one')).toBe('file:///ready'))
  report({ ...complete, version: 5, downloads: [] })
  report({ ...progress, version: 4 })
  expect(downloads.list()).toEqual([])
})
