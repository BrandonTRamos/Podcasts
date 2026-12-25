import { expect, it } from 'vitest'
import { macRoute } from './macRoute.ts'

it('requires configuration and expires quota fallback at the exact renewal', () => {
  const reset = Date.parse('2027-01-06T01:02:03Z')
  const confirmed = '2027-01-06T01:02:03Z/101'
  expect(() => macRoute('', '', reset - 1)).toThrow('Missing Xcode Cloud')
  expect(() => macRoute('', confirmed, reset - 1)).toThrow('Missing Xcode Cloud')
  expect(macRoute('enabled', '', reset - 1).provider).toBe('apple')
  expect(macRoute('enabled', confirmed, reset - 1)).toEqual({ provider: 'github', prefix: '101.' })
  expect(macRoute('enabled', confirmed, reset)).toEqual({ provider: 'apple', prefix: '' })
  for (const value of [
    '401',
    '403',
    '429',
    'build failed',
    'timeout',
    '2027-02-30T00:00:00Z/1',
    '2027-03-01T00:00:00Z/1',
    '2027-01-07T01:02:03Z/0',
  ])
    expect(() => macRoute('enabled', value, reset)).toThrow()
})
