import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git as runGit } from '../testGit.ts'
import { lastUpload, newerCheck, plan, renewalDue, sameBundle } from './releaseInputs.ts'

let repo: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'iphone-inputs-'))
  git('init', '-q')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

function git(...args: string[]) {
  return runGit(repo, ...args)
}

function write(path: string, text: string) {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}

function commit(files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) write(path, text)
  git('add', '-A')
  git('commit', '-qm', 'change')
  return git('rev-parse', 'HEAD')
}

const run = { id: 42, run_attempt: 1, head_branch: 'main', head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'success' }

it.each(['Xcode Cloud archive and TestFlight', 'Sign and upload'])('renews 45 days after %s', name => {
  const completed_at = '2027-01-01T17:43:00Z'
  const deadline = Date.parse(completed_at) + 45 * 86_400_000
  const history = (path: string) => {
    if (path === 'workflows/iphone-release.yml/runs?branch=main&status=success&per_page=100')
      return { workflow_runs: [{ ...run, id: 43 }, run] }
    if (path === 'runs/43/jobs?filter=all&per_page=100') return { jobs: [{ name, conclusion: 'skipped' }] }
    if (path === 'runs/42/jobs?filter=all&per_page=100') return { jobs: [
      { name, conclusion: 'success', completed_at },
      { name: 'Verify and distribute to listeners', conclusion: 'success', completed_at: '2027-01-02T20:00:00Z' },
    ] }
    throw new Error(path)
  }
  expect(renewalDue(history, deadline - 1)).toBe(false)
  expect(renewalDue(history, deadline)).toBe(true)
  expect(renewalDue(history, deadline + 1)).toBe(true)
})

it('renews without a prior release but fails closed on incomplete history', () => {
  expect(renewalDue(() => ({ workflow_runs: [] }), 0)).toBe(true)
  expect(() => renewalDue(() => ({ workflow_runs: [run], jobs: [] }), 0)).toThrow('Incomplete')
  expect(() => renewalDue(() => ({ workflow_runs: [{ ...run, head_branch: 'ticket/test' }] }), 0)).toThrow('Unexpected')
})

function api(overrides = {}, result = 'success', expired = false, job = 'Xcode Cloud archive and TestFlight') {
  const responses: Record<string, unknown> = {
    'workflows/iphone-release.yml/runs?branch=main&per_page=10': { workflow_runs: [{ ...run, ...overrides }] },
    'runs/42/jobs?filter=all&per_page=100': { jobs: [{ name: job, conclusion: result }] },
    'runs/42/artifacts?name=iphone-web': { artifacts: [{ id: 17, name: 'iphone-web', expired }] },
  }
  return (path: string) => responses[path]
}

it('accepts a successful main upload from either provider, never a branch, failure or green skip', () => {
  for (const job of ['Xcode Cloud archive and TestFlight', 'Sign and upload']) {
    expect(lastUpload(api({}, 'success', false, job))).toEqual({ id: 42, sha: run.head_sha, web: 17, key: 'iphone-web-42-1' })
  }
  expect(lastUpload(api({ head_branch: 'other' }))).toBeUndefined()
  expect(lastUpload(api({ conclusion: 'failure' }))).toBeUndefined()
  expect(lastUpload(api({ head_sha: 'bad' }))).toBeUndefined()
  expect(lastUpload(api({ run_attempt: 0 }))).toBeUndefined()
  expect(lastUpload(api({}, 'skipped'))).toBeUndefined()
  expect(lastUpload(api({}, 'cancelled'))).toBeUndefined()
  expect(lastUpload(() => ({ workflow_runs: [] }))).toBeUndefined()
})

it('does not skip a revert if a newer failed release may already have uploaded the reverted build', () => {
  const sha = commit({ 'src/App.tsx': 'good' })
  const bad = commit({ 'src/App.tsx': 'bad' })
  commit({ 'src/App.tsx': 'good' })
  const failed = { ...run, head_sha: bad, id: 43, conclusion: 'failure' }
  const earlier = api({ head_sha: sha })
  const history = (result: string) => (path: string) => {
    if (path === 'workflows/iphone-release.yml/runs?branch=main&per_page=10')
      return { workflow_runs: [failed, { ...run, head_sha: sha }] }
    if (path === 'runs/43/jobs?filter=all&per_page=100')
      return { jobs: [{ name: 'Sign and upload', conclusion: result }] }
    return earlier(path)
  }
  // An upload can succeed before distribution fails. A timeout or cancellation can follow an upload too.
  for (const result of ['success', 'failure', 'cancelled']) {
    expect(plan(repo, lastUpload(history(result))?.sha)).toBe('release')
  }
  expect(plan(repo, lastUpload(history('skipped'))?.sha)).toBe('skip')
  const unknown = (path: string) => path.includes('/43/jobs?') ? { jobs: [] } : history('skipped')(path)
  expect(plan(repo, lastUpload(unknown)?.sha)).toBe('release')
})

it('compares the newest artifact of a rerun by ID', () => {
  const get = api()
  const artifacts = [17, 29, 21].map(id => ({ id, name: 'iphone-web', expired: false }))
  const previous = lastUpload(path => path.includes('/artifacts?') ? { artifacts } : get(path))
  expect(previous?.web).toBe(29)
})

it('defers only when a newer main push has its own eligible check', () => {
  const push = { run_number: 6, status: 'pending', conclusion: null, head_commit: { message: 'App change' } }
  const notes = { ...push, run_number: 7, head_commit: { message: 'Docs [skip-cd]\n' } }
  const check = (runs: unknown[]) => newerCheck(() => ({ workflow_runs: runs }), 5)
  // GitHub creates no run for an intervening [skip ci] tip, even if that tag is in the body.
  expect(check([])).toBe(false)
  expect(check([{ ...push, run_number: 5 }])).toBe(false)
  expect(check([{ ...push, conclusion: 'skipped' }])).toBe(false)
  expect(check([notes])).toBe(true)
  expect(check([notes, push])).toBe(true)
  expect(check([push])).toBe(true)
  expect(check([{ ...push, conclusion: 'cancelled' }])).toBe(false)
})

it('requires history and only looks up the exact upload attempt after an artifact expires', () => {
  const sha = commit({ 'src/App.tsx': 'old' })
  commit({ 'src/App.tsx': 'new' })
  expect(plan(repo, undefined)).toBe('release')
  expect(plan(repo, lastUpload(api())?.sha)).toBe('release')
  const expired = lastUpload(api({ head_sha: sha, run_attempt: 2 }, 'success', true))
  expect(expired?.web).toBeUndefined()
  expect(expired?.key).toBe('iphone-web-42-2')
  expect(plan(repo, expired?.sha)).toBe('compare')
  expect(sameBundle(join(repo, 'missing'), repo)).toBe(false)
})

it('keeps app changes from a failed release pending across later tooling pushes and sees reverts', () => {
  const sha = commit({ 'src/App.tsx': 'shipped' })
  commit({ 'src/App.tsx': 'unreleased' })
  commit({ 'docs/changes.md': 'unrelated' })
  expect(plan(repo, sha)).toBe('compare')
  commit({ 'src/App.tsx': 'shipped' })
  expect(plan(repo, sha)).toBe('skip')
})

it('keeps native tests out of releases but sees a production file moved into tests', () => {
  const app = 'ios/App/App/Bridge.swift'
  const sha = commit({ [app]: 'shipped' })
  commit({ 'ios/App/AppTests/Example.swift': 'test', 'src/lib/utils.test.ts': 'test' })
  expect(plan(repo, sha)).toBe('skip')
  renameSync(join(repo, app), join(repo, 'ios/App/AppTests/Bridge.swift'))
  commit({})
  expect(plan(repo, sha)).toBe('release')
})

it.each(['ios/App/App/Info.plist', 'ios/App/App.xcodeproj/project.pbxproj', 'ios/App/CapApp-SPM/Package.swift',
  'ios/App/App/Assets.xcassets/icon.png', 'ios/App/ci_scripts/receive.py', 'scripts/iphone/release.sh'])(
  'ships changes to %s even with identical web files', (path) => {
    const sha = commit({ [path]: 'before' })
    commit({ [path]: 'after', 'README.md': 'notes' })
    expect(plan(repo, sha)).toBe('release')
  },
)

it.each(['amplify/backend.ts', 'src/lib/shared.ts', 'amplify/data/pages.ts', 'index.html', 'package-lock.json', 'vite.config.ts',
  'capacitor.config.json', 'unknown\npath'])('compares actual output for %s', (path) => {
  const sha = commit({ 'README.md': 'base' })
  commit({ [path]: 'change' })
  expect(plan(repo, sha)).toBe('compare')
})

it('compares synced bytes and names, including generated configuration, missing files and new assets', () => {
  const old = join(repo, 'previous')
  const current = join(repo, 'current')
  const files = ['public/index.html', 'public/assets/app.js', 'capacitor.config.json', 'config.xml']
  for (const file of files) {
    write('previous/' + file, 'same')
    write('current/' + file, 'same')
  }
  write('current/Info.plist', 'not web')
  expect(sameBundle(old, current)).toBe(true)
  for (const file of files) {
    write('current/' + file, 'edit')
    expect(sameBundle(old, current)).toBe(false)
    write('current/' + file, 'same')
  }
  write('current/public/extra', 'added')
  expect(sameBundle(old, current)).toBe(false)
  rmSync(join(current, 'public/extra'))
  renameSync(join(current, 'public/assets/app.js'), join(current, 'public/assets/new.js'))
  expect(sameBundle(old, current)).toBe(false)
  rmSync(join(current, 'public/assets/new.js'))
  expect(sameBundle(old, current)).toBe(false)
})

it('does not need a bundle for a change confined to debug settings and package documentation', () => {
  const sha = commit({ 'README.md': 'base' })
  commit({ 'ios/debug.xcconfig': 'debug', 'ios/App/CapApp-SPM/README.md': 'notes', 'ios/.gitignore': 'ignored' })
  expect(plan(repo, sha)).toBe('skip')
})

it('compares the release trigger separately from the jobs that make the archive', () => {
  const file = '.github/workflows/iphone-release.yml'
  const web = '    uses: ./.github/workflows/iphone-web.yml\n'
  const archive = '  route:\n    run: choose\n  cloud:\n    run: archive\n'
  const sha = commit({ [file]: 'on: push\n' + web + archive })
  commit({ [file]: 'on: workflow_dispatch\n' + web + archive })
  expect(plan(repo, sha)).toBe('skip')
  commit({ [file]: 'on: workflow_dispatch\n' + web + archive.replace('run: archive', 'run: new-archive') })
  expect(plan(repo, sha)).toBe('release')
})

it('does not mistake upload logging for a native change in a mixed web push', () => {
  const script = 'scripts/iphone/release.sh'
  const archive = 'archive() {\n  xcodebuild archive\n}\n'
  const sha = commit({ [script]: archive + 'upload() {\n  upload-ipa\n}\n' })
  commit({ [script]: archive + 'upload() {\n  echo uploading\n  upload-ipa\n}\n', 'src/view.ts': 'edit' })
  expect(plan(repo, sha)).toBe('compare')
})

it('yields a stale production wait to the next push without building an unconfigured app', () => {
  const marker = join(repo, 'step-output')
  const newer = { workflow_runs: [{ run_number: 6, conclusion: null, head_commit: { message: 'new app' } }] }
  // One transient API error during a long deploy must not drop the check.
  write('gh', "#!/bin/sh\nif [ ! -f polled ]; then touch polled; exit 1; fi\necho '" + JSON.stringify(newer) + "'\n")
  chmodSync(join(repo, 'gh'), 0o755)
  const offline = 'data:text/javascript,' + encodeURIComponent(`
    import timers from 'node:timers/promises'
    import { syncBuiltinESMExports } from 'node:module'
    timers.setTimeout = async () => {}
    syncBuiltinESMExports()
    globalThis.fetch = async () => new Response(null, { status: 503 })
  `)
  const result = spawnSync(process.execPath, ['--import', offline, resolve('scripts/iphone/fetchProductionOutputs.ts'),
    '--this-commit', '--for-push'], {
    cwd: repo, timeout: 5000, encoding: 'utf8',
    env: { ...process.env, PATH: repo + ':' + process.env.PATH, GITHUB_RUN_NUMBER: '5', GITHUB_OUTPUT: marker },
  })
  expect(result.status, result.stderr).toBe(0)
  expect(readFileSync(marker, 'utf8')).toBe('decision=defer\n')
  expect(existsSync(join(repo, 'amplify_outputs.json'))).toBe(false)
})
