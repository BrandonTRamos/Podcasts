import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Run the real upload and distribution commands. Only the macOS tools and Apple are stand-ins.
const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

function release(inputs: NodeJS.ProcessEnv = {}, retry?: NodeJS.ProcessEnv) {
  const dir = mkdtempSync(join(tmpdir(), 'tincan-release-'))
  try {
    mkdirSync(join(dir, 'iphone-release'))
    writeFileSync(join(dir, 'xcrun'), `#!/bin/sh
[ "$1 $2 $3 $4" = "altool --upload-app -f $RUNNER_TEMP/iphone-release/export/App.ipa" ] || exit 1
if [ "$UPLOAD_FAIL" = yes ]; then echo "$API_ISSUER_ID" >&2; exit 1; fi
echo upload >> "$RUNNER_TEMP/events"
`, { mode: 0o700 })
    writeFileSync(join(dir, 'plutil'), `#!/bin/sh
case "$2" in
  CFBundleShortVersionString) echo 2.0 ;;
  CFBundleVersion) echo "\${ARCHIVE_NUMBER:-$GITHUB_RUN_NUMBER.$GITHUB_RUN_ATTEMPT}" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 })
    const output = join(dir, 'output')
    const run = (command: string, extra: NodeJS.ProcessEnv) => spawnSync('scripts/iphone/release.sh', [command], {
      encoding: 'utf8', timeout: 5000,
      env: {
        HOME: dir, RUNNER_TEMP: dir, PATH: dir + ':' + process.env.PATH,
        NODE_OPTIONS: '--import ./scripts/iphone/testFlight.fake.ts',
        API_KEY: key, API_KEY_ID: 'fake-key', API_ISSUER_ID: 'fake-issuer',
        GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push',
        GITHUB_RUN_NUMBER: '52', GITHUB_RUN_ATTEMPT: '2',
        LISTENER_FIRST_RUN: '52', ...inputs, ...extra,
      },
    })
    const upload = run('upload', { GITHUB_OUTPUT: output })
    const jobs = [upload]
    if (upload.status === 0 && existsSync(output)) {
      const values = Object.fromEntries(readFileSync(output, 'utf8').trim().split('\n').map(line => line.split('=')))
      const distribution = {
        UPLOADED_VERSION: values.version, UPLOADED_NUMBER: values.number, LISTENER_GROUP_ID: 'listeners',
      }
      jobs.push(run('distribute', distribution))
      if (retry) jobs.push(run('distribute', { ...distribution, GITHUB_RUN_ATTEMPT: '3', ...retry }))
    }
    const events = join(dir, 'events')
    return {
      status: jobs.at(-1)!.status, first: jobs[1]?.status, signal: jobs[1]?.signal,
      log: jobs.map(job => job.stdout + job.stderr).join(''),
      events: existsSync(events) ? readFileSync(events, 'utf8').trim().split('\n') : [],
    }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

it('uploads for the administrator and adds only this processed main build to the listeners', () => {
  const result = release()
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it('grants access through the build when the group-side write would return 404, then verifies access', () => {
  const result = release({ TRACE_ACCESS: 'yes' })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'absent', 'add build-52-2 to listeners', 'confirmed'])
  expect(result.log).toContain('Confirmed listener access to TinCan 2.0 (52.2)')
})

it('identifies an assignment write failure without exposing Apple details or retrying a 404', () => {
  const result = release({ ASSIGN: 'not-found', TRACE_ACCESS: 'yes', TRACE_SLEEP: 'yes' })
  expect(result.status).toBe(1)
  expect(result.events).toEqual(['upload', 'absent'])
  expect(result.log).toContain('assignment write (HTTP 404)')
  expect(result.log).not.toContain('fake-issuer')
  expect(result.log).not.toContain('Confirmed listener access')
})

it.each(['schedule', 'workflow_dispatch'])('includes main releases by %s', (GITHUB_EVENT_NAME) => {
  const result = release({ GITHUB_EVENT_NAME })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it.each([
  { GITHUB_REF: 'refs/heads/ticket/07', GITHUB_EVENT_NAME: 'workflow_dispatch' },
  { GITHUB_REF: 'refs/tags/main' },
  { GITHUB_EVENT_NAME: 'pull_request' },
  { LISTENER_FIRST_RUN: '' },
  { LISTENER_FIRST_RUN: '53' }, // A re-run of a release before isolation.
])('keeps the upload administrator-only for %j', (inputs) => {
  const result = release(inputs)
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload'])
})

it('stops on a failed upload without printing the uploader’s account details', () => {
  const result = release({ UPLOAD_FAIL: 'yes' })
  expect(result.status).toBe(1)
  expect(result.events).toEqual([])
  expect(result.log).not.toContain('fake-issuer')
})

it('waits for the upload to appear and finish processing, without uploading again', () => {
  const result = release({ STATES: 'missing,PROCESSING,VALID' })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it('refuses an archive with a different attempt even when that build is available', () => {
  const result = release({ ARCHIVE_NUMBER: '52.1' })
  expect(result.events).toEqual(['upload'])
  expect(result.status).toBe(1)
})

it.each(['FAILED,VALID', 'INVALID,VALID', 'wrong-app', 'wrong-version', 'wrong-platform', 'expired', 'ambiguous', 'wrong', 'PROCESSING,replacement'])(
  'stops at build processing without falling back (%s)', (STATES) => {
    const result = release({ STATES })
    expect(result.events).toEqual(['upload'])
    expect(result.status).toBe(1)
    expect(result.log).toContain('Could not verify the processed build')
  },
)

it.each(['missing', 'denied', 'other', 'renamed', 'external', 'automatic'])('rejects an unsafe listener group (%s)', (GROUP) => {
  const result = release({ GROUP })
  expect(result.events).toEqual(['upload'])
  expect(result.status).toBe(1)
  expect(result.log).toContain('Could not verify the internal listener group')
  expect(result.log).not.toContain('fake-issuer')
})

it.each(['lost', 'duplicate', 'committed'])('confirms the exact assignment without a second POST (%s)', (ASSIGN) => {
  const result = release({ ASSIGN })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
  expect(result.log).not.toContain('fake-issuer')
})

it.each(['missing', 'other'])('fails without another POST when a lost response leaves the assignment unconfirmed (%s)', (MATCH) => {
  const result = release({ ASSIGN: 'lost', MATCH })
  expect(result.status).toBe(1)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
  expect(result.log).toContain('Could not confirm listener assignment')
  expect(result.log).not.toContain('fake-issuer')
})

it('reports a failed assignment if the group still lacks this exact build', () => {
  const result = release({ ASSIGN: 'denied' })
  expect(result.status).toBe(1)
  expect(result.events).toEqual(['upload'])
  expect(result.log).toContain('Could not confirm listener assignment')
  expect(result.log).not.toContain('fake-issuer')
})

it('waits over an hour through transient failures and honors Retry-After', () => {
  const result = release({ STATES: 'network,rate,unavailable,' + 'PROCESSING,'.repeat(125) + 'VALID' })
  expect(result.status, result.log).toBe(0)
  expect(result.log).toContain('3780s elapsed. Apple is processing')
  expect(result.log.match(/Apple is processing/g)).toHaveLength(13)
  expect(result.log).toContain('Confirmed listener access to TinCan 2.0 (52.2)')
  expect(result.log).not.toContain('fake-issuer')
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it.each(['missing', 'PROCESSING', 'unavailable'])('bounds the wait for %s to 90 minutes', (STATES) => {
  const result = release({ STATES })
  expect(result.status).toBe(1)
  expect(result.log).toContain('5400s elapsed')
  expect(result.log).not.toContain('5430s elapsed')
  expect(result.log).toContain('Timed out after 90 minutes')
  expect(result.events).toEqual(['upload'])
})

it.each(['FAILED', 'INVALID', 'expired', 'unauthorized'])('explains terminal %s immediately', (state) => {
  const result = release({ STATES: state + ',VALID' })
  expect(result.status).toBe(1)
  expect(result.log).toContain(state === 'unauthorized' ? 'HTTP 401' : state)
  expect(result.log).not.toContain('elapsed')
  expect(result.log).not.toContain('fake-issuer')
  expect(result.events).toEqual(['upload'])
})

it('retries distribution after timeout using the successful upload from an earlier attempt', () => {
  const result = release({ STATES: 'PROCESSING' }, { STATES: 'VALID' })
  expect(result.first).toBe(1)
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it('stops on cancellation and resumes the original build without another upload', () => {
  const result = release({ STATES: 'cancel' }, { STATES: 'VALID' })
  expect(result.signal).toBe('SIGTERM')
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it('requires read-back even after HTTP 204 and recognizes existing access on retry', () => {
  const result = release({ MATCH: 'missing' }, { ASSIGN: 'already', MATCH: '' })
  expect(result.first).toBe(1)
  expect(result.log).toContain('Timed out after 5 minutes')
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it('waits for a successful POST to become visible', () => {
  const result = release({ MATCH: 'delayed' })
  expect(result.status, result.log).toBe(0)
  expect(result.log).toContain('Listener access is not yet visible')
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it.each([{ LISTENER_FIRST_RUN: '53' }, { LISTENER_FIRST_RUN: '' }, { GITHUB_REF: 'refs/heads/ticket/07' }])(
  'rechecks listener eligibility on retry (%j)', (retry) => {
    const result = release({ STATES: 'FAILED' }, { ...retry, STATES: 'VALID' })
    expect(result.status, result.log).toBe(0)
    expect(result.log).toContain('Listener distribution disabled')
    expect(result.events).toEqual(['upload'])
  },
)

it.each(['51.2', '52.4', '52.0', ''])('rejects invalid upload output %s on retry', (UPLOADED_NUMBER) => {
  const result = release({ STATES: 'FAILED' }, { UPLOADED_NUMBER, STATES: 'VALID' })
  expect(result.status).toBe(1)
  expect(result.log).toMatch(/Unexpected uploaded build|UPLOADED_NUMBER is empty/)
  expect(result.events).toEqual(['upload'])
})

it('accepts a build that becomes valid at the 90-minute deadline', () => {
  const result = release({ STATES: 'PROCESSING,'.repeat(180) + 'VALID' })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
})

it('stops immediately when Apple requires a delay beyond the deadline', () => {
  const result = release({ STATES: 'rate,VALID', RETRY_AFTER: '5401', TRACE_SLEEP: 'yes' })
  expect(result.status).toBe(1)
  expect(result.log).toContain('Retry-After')
  expect(result.events).toEqual(['upload'])
})

it('honors an HTTP-date and retries incomplete responses, HTTP 408 and temporary lookup failures', () => {
  const result = release({ STATES: 'rate,malformed,408,VALID', RETRY_AFTER: 'date', LOOKUP_RETRY: 'yes', TRACE_SLEEP: 'yes' })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'wait 30000', 'wait 90000', 'wait 30000', 'wait 30000', 'wait 30000', 'add build-52-2 to listeners'])
  expect(result.log).not.toContain('fake-issuer')
})

it.each(['400', '404', '422'])('stops without retrying HTTP %s', (status) => {
  const result = release({ STATES: status + ',VALID', TRACE_SLEEP: 'yes' })
  expect(result.status).toBe(1)
  expect(result.log).toContain('HTTP ' + status)
  expect(result.log).not.toContain('fake-issuer')
  expect(result.events).toEqual(['upload'])
})

it('retries a throttled assignment only after the wait and another confirmed miss', () => {
  const result = release({ ASSIGN: 'throttled', TRACE_SLEEP: 'yes' })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'absent', 'throttled', 'wait 60000', 'absent', 'add build-52-2 to listeners', 'confirmed'])
})

it('caps assignment writes even if Apple keeps returning 503', () => {
  const result = release({ ASSIGN: 'unavailable' })
  expect(result.status).toBe(1)
  expect(result.events).toEqual(['upload', 'unavailable', 'unavailable'])
  expect(result.log).not.toContain('Confirmed listener access')
})

it.each([{ UPLOADED_VERSION: '2.invalid' }, { LISTENER_FIRST_RUN: '0' }, { LISTENER_FIRST_RUN: '52abc' }])(
  'fails closed on invalid retry inputs (%j)', (retry) => {
    const result = release({ STATES: 'FAILED' }, { ...retry, STATES: 'VALID' })
    expect(result.status).toBe(1)
    expect(result.log).toMatch(/Unexpected uploaded build|Invalid listener release threshold/)
    expect(result.events).toEqual(['upload'])
  },
)

it('reports an unresolved assignment conflict immediately after checking access', () => {
  const result = release({ ASSIGN: 'duplicate', MATCH: 'missing', TRACE_SLEEP: 'yes' })
  expect(result.status).toBe(1)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
  expect(result.log).toContain('HTTP 409')
  expect(result.log).not.toContain('Confirmed listener access')
})

it.each(['0', '52abc'])('rejects an invalid threshold at upload (%s)', (LISTENER_FIRST_RUN) => {
  const result = release({ LISTENER_FIRST_RUN })
  expect(result.status).toBe(1)
  expect(result.log).toContain('Invalid listener release threshold')
  expect(result.events).toEqual(['upload'])
})

it('rejects missing API credentials before a standalone listener check', () => {
  const result = spawnSync(process.execPath, [
    '--import', './scripts/iphone/testFlight.fake.ts', 'scripts/iphone/distribute.ts', 'com.brandontramos.tincan', '2.0', '52.2',
  ], { encoding: 'utf8', env: { LISTENER_GROUP_ID: 'listeners' } })
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Missing App Store Connect credentials')
  expect(result.stdout).toBe('')
})

it('preserves the listener floor and attempt for a quota fallback upload', () => {
  const fallback = { BUILD_PREFIX: '101.', ARCHIVE_NUMBER: '101.52.2', EXPECTED_NUMBER: '101.52.2' }
  const result = release(fallback)
  expect(result.status, result.log).toBe(0)
  expect(result.log).toContain('Confirmed listener access to TinCan 2.0 (101.52.2)')
  expect(release({ ...fallback, LISTENER_FIRST_RUN: '53' }).events).toEqual(['upload'])
  expect(release({ ...fallback, ARCHIVE_NUMBER: '102.52.2' }).status).toBe(1)
})

it('checks the authorizing GitHub run for Apple uploads, including listener-only retries', () => {
  const retry = { CLOUD_SOURCE: '52.2', UPLOADED_NUMBER: '101', EXPECTED_NUMBER: '101', STATES: 'VALID' }
  const result = release({ STATES: 'FAILED' }, retry)
  expect(result.status, result.log).toBe(0)
  expect(result.log).toContain('Confirmed listener access to TinCan 2.0 (101)')
  for (const source of ['51.2', '52.4', '52.2.1']) {
    expect(release({ STATES: 'FAILED' }, { ...retry, CLOUD_SOURCE: source }).status).toBe(1)
  }
})
