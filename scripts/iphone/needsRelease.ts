import { execFileSync } from 'node:child_process'

// For signed releases, only exclude files known to
// be outside the app, native tests and their build inputs.
const tooling = new Set([
  '.claude/settings.json',
  '.github/workflows/ci.yml',
  '.github/workflows/iphone.yml',
  '.graphifyignore',
  '.ignore',
  '.oxlintrc.json',
  'AGENTS.md',
  'CLAUDE.md',
  'CONTEXT.md',
  'README.md',
  'scripts/iphone/needsRelease.ts',
  'scripts/iphone/needsRelease.test.ts',
  'scripts/iphone/upload.py',
  'scripts/iphone/upload.test.ts',
  'scripts/iphone/release.test.ts',
  'scripts/iphone/distribute.ts',
  'scripts/iphone/testFlight.fake.ts',
  'scripts/setup-graphify.sh',
  'scripts/setup-graphify.test.ts',
  'scripts/sourceCeilings.ts',
  'scripts/sourceSize.test.ts',
  'scripts/sourceSize.ts',
])

// Client tests, their fakes and fixtures. The Mac jobs run none of them, and
// clientBuilds.test.ts checks that nothing in src/test/ is in the app.
const clientTest = /^src\/(?:test\/|.*\.test\.tsx?$)/s

// release.sh also builds the archive. Ignore only its upload functions.
function withoutUpload(source: string) {
  return source.replace(/^(?:cancel_upload|upload)\(\) \{\n.*?^\}[^\n]*\n+/gms, '')
}

// Keep the Apple PR start condition in sync. Normal screen changes still
// ship on main and still run the full Linux build, sync and client tests.
export function nativeInput(path: string) {
  if (path.startsWith('ios/') || path.startsWith('scripts/iphone/') || path.startsWith('scripts/adSkipping/test/pilot/')) return true
  return [
    'scripts/repair-lockfile.cjs', '.github/workflows/iphone.yml', '.github/workflows/iphone-web.yml',
    '.github/workflows/iphone-release.yml', 'package.json', 'package-lock.json', 'capacitor.config.json',
    'vite.config.ts', 'index.html', 'tsconfig.json', 'tsconfig.node.json', 'tsconfig.app.json', '.nvmrc', '.npmrc',
  ].includes(path)
}

export function needsRelease(repo: string, before: string, after: string, nativeOnly = false): boolean {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: 'pipe' })
  if (![before, after].every(sha => /^[0-9a-f]{40}$/.test(sha))) return true
  try {
    // Compare the entire PR or push. Treat renames as deletion + addition so moving
    // an app file into an ignored directory cannot hide the deletion.
    const files = git('diff', '--no-renames', '--name-only', '-z', before, after, '--').split('\0').filter(Boolean)
    if (nativeOnly) return files.some(nativeInput)
    return files.some(file => {
      if (tooling.has(file) || file.startsWith('docs/') || file.startsWith('.scratch/') || clientTest.test(file)) return false
      // Xcode bundles the pilot directory from the otherwise local Linux worker.
      if (file.startsWith('scripts/adSkipping/')) return nativeInput(file)
      const read = (sha: string) => git('show', sha + ':' + file)
      if (file === 'scripts/iphone/release.sh') return withoutUpload(read(before)) !== withoutUpload(read(after))
      if (file === '.github/workflows/iphone-release.yml') {
        // The trigger and filter can change independently of the build jobs.
        const jobs = (sha: string) => read(sha).match(/^    uses: \.\/\.github\/workflows\/iphone-web\.yml\n.*/ms)?.[0]
        const previous = jobs(before)
        return !previous || previous !== jobs(after)
      }
      return true
    })
  } catch {
    // Missing history, an initial push or an unreadable diff is never proof of a safe skip.
    return true
  }
}

if (import.meta.main) {
  const build = needsRelease('.', process.env.BEFORE ?? '', process.env.GITHUB_SHA ?? '', process.argv.includes('--native'))
  console.log('build=' + build)
}
