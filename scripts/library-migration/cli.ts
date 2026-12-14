import { readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { awsStore } from './aws.ts'
import { createFixture, fixture, seed } from './fixture.ts'
import { canonical, digest, hash, inspect, migrate, requireThat, Stop, type Snapshot } from './library.ts'

function run([mode, action, path, pin, ...extra]: string[]) {
  requireThat((mode === 'fixture' || mode === '--aws') && path && !extra.length,
    'Usage: node scripts/library-migration/cli.ts fixture|--aws ACTION PRIVATE_DIRECTORY [SHA256]')
  const directory = realpathSync(path)
  const info = statSync(directory)
  requireThat(info.isDirectory() && !(info.mode & 0o077) && info.uid === process.getuid?.() &&
    !`${directory}${sep}`.startsWith(`${realpathSync('.')}${sep}`), 'Use a private directory outside the checkout')
  const backup = join(directory, 'original.json')
  const proof = join(directory, 'restore-checked')
  const live = mode === '--aws'
  if (!live && action === 'init' && pin === undefined) {
    createFixture(directory, seed())
    return { initialized: true }
  }
  const open = () => live ? awsStore(directory, action) : fixture(directory)
  if (action === 'inspect' || action === 'backup') {
    const { snapshot, summary } = inspect(open())
    if (action === 'backup') {
      requireThat(pin === summary.sha256, 'Inventory changed; inspect and review again')
      writeFileSync(backup, canonical(snapshot), { mode: 0o600, flag: 'wx', flush: true })
      requireThat(hash(readFileSync(backup, 'utf8')) === pin, 'Backup readback failed')
    }
    return summary
  }
  const raw = readFileSync(backup, 'utf8')
  const snapshot: Snapshot = JSON.parse(raw)
  requireThat(pin === hash(raw) && pin === digest(snapshot), 'Original backup checksum mismatch')
  if (!live && action === 'restore') {
    createFixture(directory, snapshot)
    return inspect(open()).summary
  }
  requireThat(action === 'apply' || action === 'verify' || action === 'rollback' || action === 'verify-original' ||
    (live && action === 'check-restore'), 'Invalid action')
  if (live && (action === 'apply' || action === 'rollback')) {
    requireThat(readFileSync(proof, 'utf8') === pin, 'Verify restored copies first')
  }
  const result = migrate(open(), snapshot, action)
  if (action === 'check-restore') writeFileSync(proof, pin, { flag: 'wx', mode: 0o600, flush: true })
  return result
}

try {
  console.log(JSON.stringify(run(process.argv.slice(2))))
} catch (error) {
  console.error(error instanceof Stop ? error.message : 'Migration stopped; check protected files and prerequisites privately')
  process.exitCode = 1
}
