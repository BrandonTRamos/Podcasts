import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git } from './testGit.ts'

// The real setup script, hooks and git. Only `graphify` and `npm` are stand-ins.
let dir: string
let clone: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'tincan-hooks-')))
  clone = join(dir, 'clone')
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin/graphify'), '#!/bin/sh\nexit "${GRAPHIFY_STATUS:-0}"\n', { mode: 0o700 })
  writeFileSync(join(dir, 'bin/npm'), `#!/bin/sh
echo "$PWD: $*" >> "${dir}/checks"
if [ "$*" = "run $FAIL" ]; then echo "$FAIL found a mistake"; exit 1; fi
`, { mode: 0o700 })
  git(dir, 'init', '-q', '--bare', 'remote')
  git(dir, 'init', '-q', '-b', 'main', 'clone')
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'Start')
  git(clone, 'remote', 'add', 'origin', join(dir, 'remote'))
  installPackages(clone)
})

afterEach(() => rmSync(dir, { recursive: true }))

function run(cwd: string, command: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(command, args, {
    cwd, encoding: 'utf8', timeout: 10_000,
    env: { HOME: dir, PATH: join(dir, 'bin') + ':' + process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...extra },
  })
  return { status: result.status, log: result.stdout + result.stderr }
}

const setup = (cwd = clone, extra?: NodeJS.ProcessEnv) => run(cwd, 'bash', [join(process.cwd(), 'scripts/setup-graphify.sh')], extra)
const push = (cwd: string, args: string[], extra?: NodeJS.ProcessEnv) => run(cwd, 'git', ['push', 'origin', ...args], extra)
const hook = (name: string) => join(clone, '.git/hooks', name)

/** What npm leaves once an install has finished. */
function installPackages(checkout: string) {
  mkdirSync(join(checkout, 'node_modules'))
  writeFileSync(join(checkout, 'node_modules/.package-lock.json'), '{}')
}

function checks(): string[] {
  try {
    return readFileSync(join(dir, 'checks'), 'utf8').trim().split('\n')
  } catch {
    return []
  }
}

it('runs lint and the typecheck before a push, and not the tests', () => {
  const installed = setup()
  expect(installed.status, installed.log).toBe(0)
  const pushed = push(clone, ['main'])
  expect(pushed.status, pushed.log).toBe(0)
  expect(checks()).toEqual([`${clone}: run lint`, `${clone}: run typecheck`])
  expect(git(clone, 'ls-remote', 'origin', 'main')).not.toBe('')
})

it.each(['lint', 'typecheck'])('stops the push and shows the error when %s fails', (FAIL) => {
  setup()
  const pushed = push(clone, ['main'], { FAIL })
  expect(pushed.status).not.toBe(0)
  expect(pushed.log).toContain(`${FAIL} found a mistake`)
  expect(git(clone, 'ls-remote', 'origin', 'main')).toBe('')
})

it('warns and lets the push go when no packages are installed', () => {
  setup()
  // The compiler's cache can be there without them.
  rmSync(join(clone, 'node_modules/.package-lock.json'))
  const pushed = push(clone, ['main'], { FAIL: 'lint' })
  expect(pushed.status, pushed.log).toBe(0)
  expect(pushed.log).toContain('Run npm ci')
  expect(checks()).toEqual([])
  expect(git(clone, 'ls-remote', 'origin', 'main')).not.toBe('')
})

it('runs nothing for a push that only deletes branches, and checks one that does more', () => {
  git(clone, 'push', '-q', 'origin', 'main:one', 'main:two', 'main:three')
  setup()
  const deleted = push(clone, ['--delete', 'one', 'two'], { FAIL: 'lint' })
  expect(deleted.status, deleted.log).toBe(0)
  expect(checks()).toEqual([])
  expect(push(clone, ['main', ':three'], { FAIL: 'lint' }).status).not.toBe(0)
  expect(checks()).toEqual([`${clone}: run lint`])
})

it('checks the linked worktree pushed from, when set up from another', () => {
  const [first, second] = ['first', 'second'].map((name) => {
    const linked = join(dir, name)
    git(clone, 'worktree', 'add', '-q', '-b', name, linked)
    return linked
  })
  const installed = setup(first)
  expect(installed.status, installed.log).toBe(0)
  installPackages(second)
  expect(push(second, ['second'], { FAIL: 'typecheck' }).status).not.toBe(0)
  expect(checks()).toEqual([`${second}: run lint`, `${second}: run typecheck`])
  // The main checkout has packages, but this one has none.
  expect(push(first, ['first']).log).toContain('Run npm ci')
})

/** The refresh hook of clones set up before the check was added. Changing it would strand them. */
const OLD_REFRESH = `#!/bin/sh
# Graphify worktree refresh
# Git runs these hooks at the root of the affected working tree.
export PATH="$PATH:$HOME/.local/bin"
if ! graphify update . </dev/null >/dev/null; then
  echo "Graphify refresh failed. Run graphify update . before querying." >&2
fi
exit 0
`

const refresh = ['post-checkout', 'post-commit', 'post-merge', 'post-rewrite']
const installed = () => readdirSync(join(clone, '.git/hooks')).filter(name => !name.endsWith('.sample')).toSorted()
const contents = () => installed().map(name => readFileSync(hook(name), 'utf8'))

it('changes nothing when run again', () => {
  setup()
  const before = contents()
  const again = setup()
  expect(again.status, again.log).toBe(0)
  expect(installed()).toEqual([...refresh, 'pre-push'])
  expect(contents()).toEqual(before)
})

it('adds the check to a clone that has only the refresh hooks', () => {
  mkdirSync(join(clone, '.git/hooks'), { recursive: true })
  for (const name of refresh) writeFileSync(hook(name), OLD_REFRESH, { mode: 0o755 })
  const result = setup()
  expect(result.status, result.log).toBe(0)
  expect(installed()).toEqual([...refresh, 'pre-push'])
  expect(push(clone, ['main'], { FAIL: 'lint' }).status).not.toBe(0)
})

it.each(['pre-push', 'post-merge'])('leaves a %s hook that differs alone, reports it, and installs nothing', (name) => {
  mkdirSync(join(clone, '.git/hooks'), { recursive: true })
  writeFileSync(hook(name), '#!/bin/sh\necho mine\n')
  const result = setup()
  expect(result.status).not.toBe(0)
  expect(result.log).toContain(`left untouched, and nothing installed: .git/hooks/${name}`)
  expect(installed()).toEqual([name])
  expect(readFileSync(hook(name), 'utf8')).toBe('#!/bin/sh\necho mine\n')
})

it('installs nothing when the graph cannot be made', () => {
  expect(setup(clone, { GRAPHIFY_STATUS: '1' }).status).not.toBe(0)
  expect(installed()).toEqual([])
})
