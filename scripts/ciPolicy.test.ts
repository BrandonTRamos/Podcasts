import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { parse } from 'yaml'

it('keeps every CI job behind the status required for merging', () => {
  type Job = { name: string; needs?: string[]; if?: string }
  const { jobs }: { jobs: Record<string, Job> } = parse(readFileSync('.github/workflows/ci.yml', 'utf8'))
  const required = Object.values(jobs).find(job => job.name === 'Lint, typecheck, test')
  expect(required?.if).toBe('always()')
  const suites = Object.keys(jobs).filter(id => jobs[id] !== required)
  expect(suites.length).toBeGreaterThan(0)
  expect(required?.needs?.toSorted()).toEqual(suites.sort())
})

// Exercise the installed lint engine. A rule renamed, disabled by an override
// or no longer visited after an upgrade must not silently reopen these gaps.
it('rejects drifting clocks, incomplete runs and unawaited assertions', ({ onTestFinished }) => {
  const cwd = mkdtempSync(join(tmpdir(), 'tincan-lint-'))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  for (const dir of ['scripts', 'src']) mkdirSync(join(cwd, dir))
  for (const file of ['.oxlintrc.json', 'scripts/testRules.mjs']) copyFileSync(file, join(cwd, file))

  const file = 'src/example.test.ts'
  writeFileSync(join(cwd, file), `
    import { expect, it, vi } from 'vitest'
    it.only('uses a deadline', () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      expect(Promise.resolve(1)).resolves.toBe(1)
    })
    it.skip('another deadline', () => {})
  `)
  const result = spawnSync(resolve('node_modules/.bin/oxlint'), ['--format=json', file], { cwd, encoding: 'utf8' })
  expect(result.status, result.stderr).toBe(1)
  const report: { diagnostics: { code: string }[] } = JSON.parse(result.stdout)
  expect(report.diagnostics.map(d => d.code)).toEqual(expect.arrayContaining([
    'tincan(manual-test-clock)', 'vitest(no-focused-tests)', 'vitest(no-disabled-tests)', 'vitest(valid-expect)',
  ]))
}, 30_000)
