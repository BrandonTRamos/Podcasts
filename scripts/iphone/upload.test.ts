import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const start = 'Starting TestFlight upload.\n'
const check = 'Check App Store Connect before any retry.\n'
const hostile = `
echo "::error::$API_ISSUER_ID $*"
echo "::set-output name=number::wrong" >&2
echo "private.invalid/?token=fake&signature=hidden" >&2
cat "$RUNNER_TEMP/iphone-release/AuthKey_fake.p8"
printf '\\033[31msecret\\000\\377\\r::warning::injected\\n' >&2
`

function run(script: string, mode: 'main' | 'ticket' | 'clock' = 'main') {
  const slow = mode === 'clock'
  const dir = mkdtempSync(join(tmpdir(), 'upload test '))
  try {
    const work = join(dir, 'iphone-release')
    mkdirSync(work)
    writeFileSync(join(dir, 'xcrun'), `#!/bin/sh
echo $$ >> "$RUNNER_TEMP/calls"
${script}
`, { mode: 0o700 })

    // Only this test supplies a clock. Keep the child alive through the last
    // tick, then release it. No real minute waits or production timing flags.
    const clock = `
import os, runpy, sys
times = iter([0, 59] + [s for m in range(1, 12) for s in (60*m, 60*m+1)])
def now():
    t = next(times, 665)
    if t == 665:
        open(os.path.join(os.environ['RUNNER_TEMP'], 'done'), 'w').close()
    return t
sys.exit(runpy.run_path('scripts/iphone/upload.py')['upload'](['xcrun'], now))
`
    const result = spawnSync(slow ? 'python3' : 'bash', slow ? ['-I', '-B', '-S', '-c', clock] : [
      '-c', 'export RELEASE_PID=$$; exec scripts/iphone/release.sh upload',
    ], {
      encoding: 'utf8', timeout: 5000,
      env: {
        HOME: dir, RUNNER_TEMP: dir, PATH: dir + ':' + process.env.PATH,
        API_KEY: 'private key material', API_KEY_ID: 'fake', API_ISSUER_ID: 'private issuer',
        GITHUB_OUTPUT: join(dir, 'output'), GITHUB_REF: mode === 'ticket' ? 'refs/heads/ticket/01' : 'refs/heads/main',
        GITHUB_EVENT_NAME: 'push', GITHUB_RUN_NUMBER: '52', GITHUB_RUN_ATTEMPT: '2',
        LISTENER_FIRST_RUN: '52',
      },
    })
    expect(result.error).toBeUndefined()
    expect(result.stderr).toBe('')
    expect(readdirSync(work)).toEqual(slow ? [] : ['AuthKey_fake.p8'])
    const files = readdirSync(dir)
    expect(files.sort()).toEqual(['calls', 'iphone-release', 'xcrun', ...(slow ? ['done'] : []),
      ...(files.includes('helper') ? ['helper'] : [])].sort())
    const calls = readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n')
    expect(calls).toHaveLength(1)
    const pids = [Number(calls[0])]
    if (files.includes('helper')) pids.push(Number(readFileSync(join(dir, 'helper'), 'utf8')))
    return { status: result.status, log: result.stdout, pids }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

it('reports only command completion for a fast success, even with hostile diagnostics', () => {
  const result = run(hostile + 'exit 0', 'ticket')
  expect(result.status).toBe(0)
  expect(result.log).toMatch(/^Starting TestFlight upload\.\nTestFlight upload command completed after \d+s\.\n$/)
})

// Inject OS failures only in this isolated interpreter. The real supervisor
// gets neither test flags nor a new way to select its uploader.
function supervise(test: string) {
  const result = spawnSync('python3', ['-I', '-B', '-S', '-c', `
import os, runpy, signal, subprocess, sys
from unittest.mock import Mock, patch
upload = runpy.run_path('scripts/iphone/upload.py')['upload']
def now():
    return 0
${test}
sys.exit(status)
`], { encoding: 'utf8', timeout: 5000 })
  expect(result.error).toBeUndefined()
  expect(result.stderr).toBe('')
  return result
}

it.each([0, 37])('keeps exit %i and reaps the uploader when group cleanup returns EPERM', (code) => {
  const result = supervise(`
launch = subprocess.Popen
def track(*args, **kwargs):
    global child
    child = launch(*args, **kwargs)
    child.wait = Mock(wraps=child.wait)
    return child
with patch('subprocess.Popen', side_effect=track) as spawn, \\
     patch('os.killpg', side_effect=PermissionError(1, 'private detail')) as kill:
    status = upload(['sh', '-c', 'echo private >&2; exit ${code}'], now)
spawn.assert_called_once()
kill.assert_called_once_with(child.pid, signal.SIGKILL)
child.wait.assert_called()
assert child.stdout.closed and child.stderr.closed
`)
  expect(result.status).toBe(code)
  expect(result.stdout).toBe(start + (code === 0
    ? 'TestFlight upload command completed after 0s.\n'
    : '::error::TestFlight upload failed after 0s. No recognized upload error. ' + check))
})

it.each([['FileNotFoundError', 127], ['PermissionError', 126]] as const)(
  'maps %s only at launch', (error, code) => {
    const result = supervise(`
with patch('subprocess.Popen', side_effect=${error}('private detail')):
    status = upload(['xcrun'], now)
`)
    expect(result.status).toBe(code)
    expect(result.stdout).toBe(start + '::error::TestFlight upload failed after 0s. No recognized upload error. ' + check)
  },
)

it('does not launch an upload if already interrupted', () => {
  const result = supervise(`
def cancel():
    os.kill(os.getpid(), signal.SIGTERM)
    return 0
with patch('subprocess.Popen', side_effect=OSError) as spawn:
    status = upload(['xcrun'], cancel)
spawn.assert_not_called()
`)
  expect(result.status).toBe(143)
  expect(result.stdout).toBe(start + '::error::TestFlight upload interrupted after 0s. ' + check)
})

it('stops the live child directly and hides supervisor errors if group cleanup is denied', () => {
  const result = supervise(`
with patch('select.select', side_effect=ValueError('private detail')), \\
     patch('os.killpg', side_effect=PermissionError), patch('os.kill', wraps=os.kill) as kill:
    status = upload(['sleep', '3'], now)
kill.assert_called_once()
assert kill.call_args.args[1] == signal.SIGKILL
`)
  expect(result.status).toBe(1)
  expect(result.stdout).toBe(start + '::error::TestFlight upload failed after 0s. No recognized upload error. ' + check)
})

it('reports every minute, warns once at ten minutes and keeps draining both streams', () => {
  const result = run(`
while [ ! -f "$RUNNER_TEMP/done" ]; do
  printf '%8192s' private
  printf '%8192s' private >&2
done
`, 'clock')
  expect(result.status).toBe(0)
  let log = start
  for (let minute = 1; minute <= 11; minute++) {
    log += `TestFlight uploader still running after ${minute * 60}s.\n`
    if (minute === 10) log += '::warning::TestFlight upload has taken at least 10 minutes.\n'
  }
  expect(result.log).toBe(log + 'TestFlight upload command completed after 665s.\n')
})

it.each([
  ['echo \'ERROR ITMS-90161: "Invalid Provisioning Profile. private"\' >&2', 'ITMS-90161 (invalid provisioning profile).'],
  ['echo "ERROR ITMS-90035: Invalid Signature. private"', 'ITMS-90035 (invalid signature).'],
  [`echo "ERROR ITMS-900350: Invalid Signature."
echo "ERROR ITMS-90161: untrusted"
echo "ERROR ITMS-99999: private" >&2
echo "::notice::ERROR ITMS-90161: Invalid Provisioning Profile."
printf 'ERROR ITMS-900'
echo '35: Invalid Signature.' >&2`, 'No recognized upload error.'],
])('preserves failure status and prints only the fixed reason, case %#', (diagnostic, reason) => {
  const result = run(hostile + diagnostic + '\nexit 37')
  expect(result.status).toBe(37)
  expect(result.log.replace(/after \d+s/, 'after Ns')).toBe(
    start + '::error::TestFlight upload failed after Ns. ' + reason + ' ' + check,
  )
})

function processGone(pid: number) {
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return true
    throw error
  }
}

// The supervisor must reap the uploader. Only the orphaned helper can be
// waiting for another parent to reap it, still visible to signal 0 on Linux.
function helperStopped(pid: number, readStat = () => readFileSync(`/proc/${pid}/stat`, 'utf8')) {
  if (processGone(pid)) return true
  if (process.platform !== 'linux') return false
  try {
    const stat = readStat()
    // The parenthesized command can itself contain spaces and ')' characters.
    return stat.startsWith(`${pid} (`) && stat.slice(stat.lastIndexOf(')')).startsWith(') Z ')
  } catch (error) {
    // Reaping can race either opening the stat file (ENOENT) or reading it (ESRCH).
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT' || code === 'ESRCH') return processGone(pid)
    throw error
  }
}

it.runIf(process.platform === 'linux')('requires a confirmed zombie for a helper still visible to signal 0', () => {
  const pid = process.pid
  expect(helperStopped(pid)).toBe(false)
  expect(helperStopped(pid, () => `${pid} (sleep) Z 1`)).toBe(true)
  expect(helperStopped(pid, () => `${pid} (name) Z here) S 1`)).toBe(false)
  expect(helperStopped(pid, () => '')).toBe(false)
  for (const code of ['ENOENT', 'ESRCH']) {
    const missing = Object.assign(new Error(code), { code })
    expect(helperStopped(pid, () => { throw missing })).toBe(false)
  }
  const denied = Object.assign(new Error(), { code: 'EACCES' })
  expect(() => helperStopped(pid, () => { throw denied })).toThrow(denied)
})

async function expectStopped(pids: number[]) {
  expect(pids).toHaveLength(2)
  const [uploader, helper] = pids
  await expect.poll(() => processGone(uploader)).toBe(true)
  await expect.poll(() => helperStopped(helper)).toBe(true)
}

it('preserves a signal exit and stops helpers holding the pipes open', async () => {
  const result = run(`
sleep 30 &
echo $! > "$RUNNER_TEMP/helper"
kill -TERM $$
`)
  expect(result.status).toBe(143)
  expect(result.log.replace(/after \d+s/, 'after Ns')).toBe(
    start + '::error::TestFlight upload interrupted after Ns. ' + check,
  )
  await expectStopped(result.pids)
})

it.each(['TERM', 'INT', 'HUP'])('cancels the whole upload group on %s sent only to release.sh', async (signal) => {
  const result = run(hostile + `
trap '' TERM INT HUP
sleep 30 &
echo $! > "$RUNNER_TEMP/helper"
kill -${signal} "$RELEASE_PID"
wait
`)
  expect(result.status).toBe({ TERM: 143, INT: 130, HUP: 129 }[signal])
  expect(result.log.replace(/after \d+s/, 'after Ns')).toBe(
    start + '::error::TestFlight upload interrupted after Ns. ' + check,
  )
  await expectStopped(result.pids)
})
