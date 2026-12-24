import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'

test('the installed timer catches missed quarter hours and starts the worker with private configuration', { timeout: 30_000 }, ({ onTestFinished }) => {
  const HOME = mkdtempSync(join(tmpdir(), 'tincan-install-'))
  onTestFinished(() => rmSync(HOME, { recursive: true, force: true }))
  execFileSync('bash', ['scripts/adSkipping/install.sh'], { env: { PATH: process.env.PATH, HOME } })
  const unit = join(HOME, '.config/systemd/user/tincan-worker')
  const timer = readFileSync(unit + '.timer', 'utf8')
  expect(timer).toContain('OnCalendar=*-*-* *:00/15:00')
  expect(timer).toContain('Persistent=true')
  const service = readFileSync(unit + '.service', 'utf8')
  expect(service).toContain('EnvironmentFile=%h/.config/tincan/worker.env')
  const command = service.match(/^ExecStart=(.*)$/m)![1].split(' ')
  const result = spawnSync(command[0], command.slice(1), {
    cwd: join(HOME, '.local/share/tincan-worker'), encoding: 'utf8',
    env: { HOME, PATH: process.env.PATH, AD_SKIPPING_GATE_TABLE: 'fixture', APPROVED_SHOWS: 'invalid-secret',
      PREPARED_AUDIO_LISTENER_ID: '11111111-1111-1111-1111-111111111111', ACTIVATED_AT: '2026-01-01T00:00:00.000Z' },
  })
  expect(result.status).toBe(1)
  expect(result.stderr.trim()).toBe('Invalid TinCan worker configuration')
})
