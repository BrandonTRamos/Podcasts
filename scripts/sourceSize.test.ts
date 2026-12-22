import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { sourceSize } from './sourceSize.ts'
import { git } from './testGit.ts'

let repo: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tincan-source-size-'))
  git(repo, 'init', '-q')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

function write(path: string, lines: number) {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), 'x\n'.repeat(lines))
}

const sources = ['src/Queue.tsx', 'amplify/feeds/feed.ts', 'src/index.css', 'ios/App/App/QueuePlayer.swift']

it.each(sources)('passes %s at 800 lines, and fails it at 801', path => {
  write(path, 800)
  expect(sourceSize(repo, {})).toEqual([])
  write(path, 801)
  expect(sourceSize(repo, {})).toEqual([expect.stringMatching(/801 lines.*limit is 800.*Split it/)])
  expect(sourceSize(repo, {})[0]).toContain(path)
})

it.each(sources)('passes %s at its ceiling, and fails it over', path => {
  write(path, 900)
  expect(sourceSize(repo, { [path]: 900 })).toEqual([])
  write(path, 901)
  expect(sourceSize(repo, { [path]: 900 })).toEqual([expect.stringMatching(/901 lines.*ceiling is 900.*Move code out/)])
  expect(sourceSize(repo, { [path]: 900 })[0]).toContain(path)
})

it('leaves a ceiling alone when its file shrinks but is still over the limit', () => {
  write('src/index.css', 801)
  expect(sourceSize(repo, { 'src/index.css': 900 })).toEqual([])
})

it('fails a listed file that now fits, or is gone', () => {
  write('src/index.css', 800)
  expect(sourceSize(repo, { 'src/index.css': 900, 'src/gone.ts': 950 })).toEqual([
    expect.stringMatching(/src\/index\.css.*800 lines.*limit of 800.*Remove its entry/),
    expect.stringMatching(/src\/gone\.ts.*ceiling is 950.*no source file.*Remove its entry/),
  ])
})

it('counts a deleted file as gone before the deletion is committed', () => {
  write('src/gone.ts', 900)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'source')
  rmSync(join(repo, 'src/gone.ts'))
  expect(sourceSize(repo, {})).toEqual([])
  expect(sourceSize(repo, { 'src/gone.ts': 900 })).toHaveLength(1)
})

it('counts a last line that has no newline', () => {
  write('src/Queue.tsx', 800)
  writeFileSync(join(repo, 'src/Queue.tsx'), 'x\n'.repeat(800) + 'x')
  expect(sourceSize(repo, {})).toHaveLength(1)
})

it.each(['src/Queue.test.tsx', 'amplify/feeds/feed.test.ts', 'src/test/fakes.ts', 'amplify/test/fakes.ts',
  'src/test/look.css', 'scripts/iphone/testFlight.fake.ts', 'ios/App/AppTests/QueuePlayerTests.swift',
  'ios/App/AppTests/SyntheticAudioFixtures.swift'])('exempts %s', path => {
  write(path, 801)
  expect(sourceSize(repo, {})).toEqual([])
})

it.each(['src/testing.ts', 'src/latest.ts', 'ios/App/App/SpeedTests.swift'])('holds %s, which only sounds like a test', path => {
  write(path, 801)
  expect(sourceSize(repo, {})).toHaveLength(1)
})

it('looks only at sources, and not at what git ignores', () => {
  write('docs/long.md', 801)
  write('dist/built.css', 801)
  writeFileSync(join(repo, '.gitignore'), 'dist\n')
  expect(sourceSize(repo, {})).toEqual([])
})
