import { expect, it } from 'vitest'
import { excerpt } from './read.ts'

it('selects a nested TypeScript declaration including its contract', async () => {
  const method = '/** Shared rule */\nfunction inside() {\n  return 42\n}'
  const text = 'export function outside() {\n' + method + '\n}'
  expect(await excerpt('rules.ts', text, 4)).toBe('rules.ts:2-5\n' + method)
})

it('reads one JSX test including the assertion, ignoring braces in strings', async () => {
  const test = "  it('works }', () => {\n    function mount() { render(<Card />) }\n    mount()\n    expect(view()).toBe(true)\n  })"
  const text = "describe('cards', () => {\n" + test + "\n  it('next', () => {})\n})"
  expect(await excerpt('card.test.tsx', text, 3)).toBe('card.test.tsx:2-6\n' + test)
})

it('recognizes multiline Swift methods with nested blocks', async () => {
  const method = '    /// Rule\n    private func check(\n        value: Bool) {\n        if value {\n            done()\n        }\n    }'
  expect(await excerpt('Rules.swift', 'class Rules {\n' + method + '\n}', 6)).toBe('Rules.swift:2-8\n' + method)
})

it('includes the Swift test attribute and assertions around a nested helper', async () => {
  const method = '    @MainActor\n    func testResult() {\n        func value() -> Int { 2 }\n        XCTAssertEqual(value(), 2)\n    }'
  const file = 'class Tests {\n' + method + '\n}'
  for (const line of [2, 4]) expect(await excerpt('Tests.swift', file, line)).toBe('Tests.swift:2-6\n' + method)
})

it('follows a heading link or a matching line, excluding the next section', async () => {
  const text = '# Notes\n## Start here!\n```\n# inside code\n```\n## Start here!\nAgain\n## End'
  expect(await excerpt('notes.md', text, 'start-here')).toBe(await excerpt('notes.md', text, 4))
  expect(await excerpt('notes.md', text, 'start-here-1')).toBe('notes.md:6-7\n## Start here!\nAgain')
  await expect(excerpt('notes.md', text, 'start')).rejects.toThrow('Unknown location')
  await expect(excerpt('notes.md', text, 0)).rejects.toThrow('Unknown location')
  await expect(excerpt('notes.md', text, 9)).rejects.toThrow('Unknown location')
})

it('labels partial context and keeps the requested line even with very long neighbors', async () => {
  const long = 'x'.repeat(5000)
  const text = '# Notes\n' + long + '\nTarget\n' + long
  expect(await excerpt('large.md', text, 3)).toBe('large.md:3-3 (part of 1-4)\nTarget')
  const window = await excerpt('unknown.txt', long, 1)
  expect(window).toContain('(window)')
  expect(window).toContain('[line clipped]')
  expect(window.length).toBeLessThan(long.length)
})
