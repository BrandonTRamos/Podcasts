import { spawnSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// Run the real upload command. Only the macOS tools and Apple are stand-ins.
const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()

function release(inputs: NodeJS.ProcessEnv = {}) {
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
    const { status, stdout, stderr } = spawnSync('scripts/iphone/release.sh', ['upload'], {
      encoding: 'utf8',
      env: {
        HOME: dir, RUNNER_TEMP: dir, PATH: dir + ':' + process.env.PATH,
        NODE_OPTIONS: '--import ./scripts/iphone/testFlight.fake.ts',
        API_KEY: key, API_KEY_ID: 'fake-key', API_ISSUER_ID: 'fake-issuer',
        GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'push',
        GITHUB_RUN_NUMBER: '52', GITHUB_RUN_ATTEMPT: '2',
        LISTENER_FIRST_RUN: '52', LISTENER_GROUP_ID: 'listeners',
        ...inputs,
      },
    })
    const events = join(dir, 'events')
    return { status, log: stdout + stderr, events: existsSync(events) ? readFileSync(events, 'utf8').trim().split('\n') : [] }
  } finally {
    rmSync(dir, { recursive: true })
  }
}

it('uploads for the administrator and adds only this processed main build to the listeners', () => {
  const result = release()
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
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

it.each(['FAILED,VALID', 'INVALID,VALID', 'missing', 'PROCESSING', 'expired', 'ambiguous', 'wrong', 'PROCESSING,replacement'])(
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

it('confirms the exact assignment after a lost response without adding a second time', () => {
  const result = release({ ASSIGN: 'lost' })
  expect(result.status, result.log).toBe(0)
  expect(result.events).toEqual(['upload', 'add build-52-2 to listeners'])
  expect(result.log).not.toContain('fake-issuer')
})

it.each(['missing', 'other'])('fails without retrying when a lost response leaves the assignment unconfirmed (%s)', (MATCH) => {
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
