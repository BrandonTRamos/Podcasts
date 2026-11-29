import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearTimestamps, readTimestamps, startTimestamps } from './timestamps'

const START = Date.parse('2026-12-01T17:00:00Z')
let stop = () => {}

beforeEach(() => void vi.useFakeTimers({ now: START }))
afterEach(() => {
  stop()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const beats = () =>
  readTimestamps()
    .split('\n')
    .filter((line) => line.includes(' beat '))
    .map((line) => Number(line.split(' ')[0]))

it('writes a timestamp every five seconds, kept across launches and in order', () => {
  startTimestamps()()
  vi.setSystemTime(START + 3_600_000)
  stop = startTimestamps()
  vi.advanceTimersByTime(10_000)

  expect(beats()).toEqual([START, START + 3_600_000, START + 3_605_000, START + 3_610_000])
  expect(readTimestamps().split('\n').filter((line) => line.includes(' launch '))).toHaveLength(2)
})

it('keeps every timestamp of a long run', () => {
  stop = startTimestamps()
  vi.advanceTimersByTime(3 * 3_600_000)

  expect(beats()).toHaveLength(3 * 720 + 1)
})

it('says when timestamps could not be written, so that they are not taken for a gap', () => {
  stop = startTimestamps()
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('full')
  })
  vi.advanceTimersByTime(10_000)

  expect(beats()).toEqual([START, START + 10_000])
  expect(readTimestamps()).toContain(`${START + 10_000} 1-not-written `)
})

it('clears only its own records', () => {
  localStorage.setItem('tincan.device.theme', 'dark')
  stop = startTimestamps()
  clearTimestamps()

  expect(readTimestamps()).toBe('')
  expect(localStorage.getItem('tincan.device.theme')).toBe('dark')
})
