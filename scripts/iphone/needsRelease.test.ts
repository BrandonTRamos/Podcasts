import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git } from '../testGit.ts'
import { needsRelease } from './needsRelease.ts'

let repo: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tincan-release-inputs-'))
  git(repo, 'init', '-q')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

function commit(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), text)
  }
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', 'inputs')
  return git(repo, 'rev-parse', 'HEAD')
}

const script = 'scripts/iphone/release.sh'
const workflow = '.github/workflows/iphone-release.yml'
const archive = 'archive() {\n  xcodebuild archive\n}\n'
const sync = '    uses: ./.github/workflows/iphone-web.yml\n    with:\n      production: true\n'

it('skips upload logging, its tests, the trigger filter and accompanying docs', () => {
  const before = commit({ [script]: archive + 'upload() {\n  xcrun altool\n}\n', [workflow]: 'jobs:\n' + sync })
  const after = commit({
    [script]: archive + 'cancel_upload() {\n  stop\n}\n\nupload() {\n  python3 upload.py\n} 2>/dev/null\n',
    [workflow]: 'jobs:\n  changes:\n' + sync,
    'scripts/iphone/needsRelease.ts': 'filter',
    'scripts/iphone/needsRelease.test.ts': 'test',
    'scripts/iphone/upload.py': 'diagnostics',
    'scripts/iphone/upload.test.ts': 'tests',
    'README.md': 'notes',
    'docs/iphone/builds-and-signing.md': 'notes',
  })
  expect(needsRelease(repo, before, after)).toBe(false)
})

it('skips the Macs for changes confined to PR checks, upload tests and docs', () => {
  const base = commit({ 'README.md': 'base' })
  commit({ '.github/workflows/iphone.yml': 'gate', '.github/workflows/ci.yml': 'lint', '.ignore': '.scratch/' })
  const after = commit({ 'scripts/iphone/upload.test.ts': 'test', 'docs/iphone/README.md': 'notes' })
  expect(needsRelease(repo, base, after)).toBe(false)
})

it.each(['ios/App/AppTests/BookPlaybackTests.swift',
  'ios/App/App.xcodeproj/xcshareddata/xcschemes/AppTests.xcscheme',
  '.claude/settings.json', 'AGENTS.md', '.oxlintrc.json', '.graphifyignore', 'scripts/setup-graphify.sh', 'scripts/setup-graphify.test.ts',
  'scripts/sourceSize.ts', 'scripts/sourceSize.test.ts', 'scripts/sourceCeilings.ts',
  'scripts/nav.ts', 'scripts/nav.test.ts', 'scripts/read.ts', 'scripts/read.test.ts', 'scripts/docs.test.ts',
  'tests/phone/layout.spec.ts', 'tests/phone/playwright.config.ts', 'scripts/iphone/setup.test.sh',
  'scripts/nativeProject.test.ts', 'scripts/testRules.mjs', 'scripts/ciPolicy.test.ts', 'vitest.config.ts', 'src/test/phone.tsx',
  '.agents/hooks.json', 'scripts/discovery/discovery.test.ts', 'scripts/discovery/hook.ts',
  'scripts/discovery/install.ts', 'scripts/discovery/lookup.ts',
  'src/Queue.test.tsx', 'src/latestLog.test.ts', 'src/native/capacitorBridge.test.ts',
  'src/test/fakes.ts', 'src/test/fixtures/hostile-show-notes.html'])('skips the Macs for a change to %s alone', path => {
  const before = commit({ [path]: 'before' })
  const after = commit({ [path]: 'after' })
  expect(needsRelease(repo, before, after)).toBe(false)
})

it('keeps the navigation exceptions narrow across a mixed push', () => {
  const base = commit({ 'README.md': 'base' })
  const tools = commit({ 'scripts/nav.ts': 'lookup', 'scripts/read.ts': 'reader', 'scripts/discovery/hook.ts': 'hook' })
  expect(needsRelease(repo, base, tools, true)).toBe(false)
  const unknown = commit({ 'scripts/other.ts': 'unknown' })
  expect(needsRelease(repo, base, unknown)).toBe(true)
  const native = commit({ 'ios/App/App/Example.swift': 'app' })
  expect(needsRelease(repo, base, native, true)).toBe(true)
})

it('skips a worker-only push including the release filter change itself', () => {
  const before = commit({ 'README.md': 'base' })
  commit({ 'scripts/iphone/needsRelease.ts': 'filter', 'scripts/iphone/needsRelease.test.ts': 'tests' })
  const worker = commit({
    'scripts/adSkipping/clipWorkers.ts': 'pool',
    'scripts/adSkipping/test/schedule.ts': 'integration',
    'scripts/adSkipping/candidates.test.ts': 'test',
    'scripts/adSkipping/README.md': 'settings',
  })
  expect(needsRelease(repo, before, worker)).toBe(false)
  expect(needsRelease(repo, before, commit({ 'src/useAdSkipping.ts': 'app' }))).toBe(true)
})

it.each(['spots-edited.json', 'review.mp3'])('runs native tests without releasing when pilot fixture %s moves into worker tests', name => {
  const base = commit({ 'README.md': 'base' })
  const path = 'scripts/adSkipping/test/pilot/' + name
  const added = commit({ [path]: 'shared fixture' })
  renameSync(join(repo, path), join(repo, 'scripts/adSkipping/test/' + name))
  const moved = commit({})
  for (const [before, after] of [[base, added], [added, moved]]) {
    expect(needsRelease(repo, before, after)).toBe(false)
    expect(needsRelease(repo, before, after, true)).toBe(true)
  }
})

it('builds when an app file is renamed to a client test', () => {
  const before = commit({ 'src/Queue.tsx': 'app' })
  renameSync(join(repo, 'src/Queue.tsx'), join(repo, 'src/Queue.test.tsx'))
  expect(needsRelease(repo, before, commit({}))).toBe(true)
})

it.each(['src/App.tsx', 'src/playback/log.ts', 'ios/App/App/Player.swift', 'amplify/backend.ts',
  'ios/App/App.xcodeproj/project.pbxproj',
  '.github/workflows/iphone-web.yml', 'scripts/iphone/check-app.sh',
  'src/modelFields.ts', 'tests/phone.ts', 'src/latest.ts', 'src/testing.ts', 'src/Queue.test.css', 'amplify/test/fakes.ts', 'tsconfig.app.json',
  'package.json', 'package-lock.json', 'capacitor.config.json', 'unknown\nfile'])('builds a mixed change including %s', path => {
  const before = commit({ 'README.md': 'base' })
  commit({ [path]: 'app' })
  const after = commit({ 'scripts/iphone/upload.py': 'logs', 'src/Queue.test.tsx': 'test' })
  expect(needsRelease(repo, before, after)).toBe(true)
})

it('builds when the archive or web build changes inside release tooling', () => {
  const before = commit({ [script]: archive, [workflow]: sync })
  const changed = commit({ [script]: archive.replace('archive\n', 'archive -quiet\n') })
  const after = commit({ [workflow]: sync.replace('true', 'false') })
  expect(needsRelease(repo, before, changed)).toBe(true)
  expect(needsRelease(repo, changed, after)).toBe(true)
})

it('sees the deleted input in a rename, and defaults to building for missing history', () => {
  const before = commit({ 'src/text.md': 'text' })
  renameSync(join(repo, 'src/text.md'), join(repo, 'README.md'))
  const after = commit({})
  expect(needsRelease(repo, before, after)).toBe(true)
  expect(needsRelease(repo, '0'.repeat(40), after)).toBe(true)
  expect(needsRelease(repo, '', after)).toBe(true)
})

it('keeps web releases while skipping Apple PR compute for web changes and notes', () => {
  const base = commit({ 'README.md': 'first' })
  const web = commit({ 'src/App.tsx': 'change', 'docs/iphone/build.md': 'note' })
  expect(needsRelease(repo, base, web, true)).toBe(false)
  expect(needsRelease(repo, base, web)).toBe(true)
  const changed = commit({ 'ios/App/App/Player.swift': 'native' })
  expect(needsRelease(repo, base, changed, true)).toBe(true)
  renameSync(join(repo, 'ios/App/App/Player.swift'), join(repo, 'README.md'))
  expect(needsRelease(repo, changed, commit({}), true)).toBe(true)
})

it.each(['ios/App/AppTests/Tests.swift', 'package.json', 'package-lock.json', 'capacitor.config.json',
  'scripts/iphone/check-app.sh', '.github/workflows/iphone.yml', '.nvmrc', 'vite.config.ts', 'tsconfig.app.json',
  'scripts/adSkipping/test/pilot/spots.json', 'ios/App/ci_scripts/ci_post_clone.sh', 'scripts/repair-lockfile.cjs', 'index.html'])('checks native input %s', path => {
  const before = commit({ 'README.md': 'base' })
  expect(needsRelease(repo, before, commit({ [path]: 'change' }), true)).toBe(true)
})
