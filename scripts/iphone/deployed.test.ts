import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build } from 'esbuild'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BACKEND_INPUTS, outputsOfThisCommit } from './deployed.ts'

// Whether what the live web app serves shows that production is this commit.
// The history is a real one, in a repository of its own, and the marker is
// written by the command in amplify.yml. Only the network and the build of the
// web app are stood in for.

let repo: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tincan-deployed-'))
  git('init', '-q')
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))

function git(...args: string[]): string {
  const settings = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false']
  return execFileSync('git', [...settings, ...args], { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim()
}

function write(path: string, text: string) {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}

/** Commits these files, and gives back the commit. */
function commit(files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) write(path, text)
  git('add', '-A')
  git('commit', '-qm', Object.keys(files).join(' '))
  return git('rev-parse', 'HEAD')
}

/** What the web app built with this configuration serves. The page names its script by what the script holds. */
function webApp(url: string) {
  const script = `/assets/index-${url.length}${url.replace(/\W/g, '')}.js`
  return {
    '/': `<html><script type="module" crossorigin src="${script}"></script></html>`,
    [script]: `const o={auth:{user_pool_id:"pool"},data:{url:"${url}",model_introspection:{}}};start(o)`,
  }
}

const markerCommand = /^ +- (.*deployed-commit\.txt.*)$/m.exec(readFileSync('amplify.yml', 'utf8'))![1]

/** Deploys what is checked out, as Amplify Hosting does: its backend first, then the web app and its marker. */
function deploy(url: string): Record<string, string> {
  const files = webApp(url)
  write('dist/index.html', files['/'])
  execFileSync('bash', ['-ec', markerCommand], { cwd: repo })
  const marker = readFileSync(join(repo, 'dist/deployed-commit.txt'), 'utf8')
  rmSync(join(repo, 'dist'), { recursive: true })
  return { ...files, '/deployed-commit.txt': marker }
}

/** Checks what is served against what is checked out, whose web app has not changed unless `page` says so. */
function check(served: Record<string, string>, page = (url: string) => webApp(url)['/']) {
  return outputsOfThisCommit({
    repo,
    get: async (path) => {
      if (path in served) return served[path]
      throw new Error(`${path}: HTTP 404`)
    },
    pageBuiltWith: async (outputs) => page(outputs.data.url),
  })
}

const before = 'https://before.example.com'
const after = 'https://after.example.com'

describe('production is this commit', () => {
  it('once it is deployed, giving the configuration deployed with it', async () => {
    commit({ 'amplify/backend.ts': '1', 'src/main.tsx': '1' })
    const old = deploy(before)
    commit({ 'amplify/backend.ts': '2' })

    // The web app has not changed, so its old page still matches.
    await expect(check(old)).rejects.toThrow(/backend/)
    expect((await check(deploy(after))).data.url).toBe(after)
  })

  it('when nothing since has changed the client or the backend, so a [skip-cd] push still builds', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    commit({ 'README.md': '1', '.scratch/ticket.md': '1' })
    commit({ 'docs/adr/1.md': '1' })

    expect((await check(live)).data.url).toBe(before)
  })

  it('when a branch from before its backend, which changes only documents, has been merged', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const main = git('rev-parse', '--abbrev-ref', 'HEAD')
    git('checkout', '-qb', 'docs')
    commit({ 'README.md': '1' })
    git('checkout', '-q', main)
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(before)
    git('checkout', '-q', 'docs')
    git('merge', '-q', '--no-edit', main)
    git('checkout', '-q', main)
    git('merge', '-q', '--no-ff', '--no-edit', 'docs')

    expect((await check(live)).data.url).toBe(before)
  })
})

describe('production is not shown to be this commit', () => {
  const inputs = { 'a dependency': 'package-lock.json', 'the deploy itself': 'amplify.yml', 'the Node version': '.nvmrc' }
  for (const [what, path] of Object.entries(inputs)) {
    it(`when ${what} has changed since, outside the backend's own folder`, async () => {
      commit({ 'amplify/backend.ts': '1', [path]: '1' })
      const live = deploy(before)
      commit({ [path]: '2' })

      await expect(check(live)).rejects.toThrow(/backend/)
    })
  }

  // The deploy between may have changed the backend and not yet, or never, published its web app.
  it('when the backend has changed and changed back since', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    commit({ 'amplify/backend.ts': '2' })
    commit({ 'amplify/backend.ts': '1' })

    await expect(check(live)).rejects.toThrow(/backend/)
  })

  it('when a merge has undone its backend change', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const main = git('rev-parse', '--abbrev-ref', 'HEAD')
    git('checkout', '-qb', 'other')
    commit({ 'README.md': '1' })
    git('checkout', '-q', main)
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(before)
    git('merge', '-q', '--no-commit', '--no-ff', 'other')
    write('amplify/backend.ts', '1')
    git('add', '-A')
    git('commit', '-qm', 'merge')

    await expect(check(live)).rejects.toThrow(/backend/)
  })

  it('when it has a later backend than this commit', async () => {
    const here = commit({ 'amplify/backend.ts': '1' })
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(before)
    git('checkout', '-q', here)

    await expect(check(live)).rejects.toThrow(/backend/)
  })

  it('when it is neither before nor after this commit', async () => {
    const start = commit({ 'amplify/backend.ts': '1' })
    commit({ 'README.md': '1' })
    const live = deploy(before)
    git('checkout', '-q', start)
    commit({ 'README.md': '2' })

    await expect(check(live)).rejects.toThrow(/neither before nor after/)
  })

  it('when it is a commit this checkout does not have', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    const marker = live['/deployed-commit.txt'].replace(/^\w{40}/, 'a'.repeat(40))

    await expect(check({ ...live, '/deployed-commit.txt': marker })).rejects.toThrow(/aaaa.*not in this checkout/)
  })

  it('when building the web app from this commit gives another page', async () => {
    commit({ 'src/main.tsx': '1' })
    const live = deploy(before)
    commit({ 'src/main.tsx': '2' })

    await expect(check(live, () => 'another page')).rejects.toThrow(/page/)
  })

  // A cache may give files from different deploys.
  it('when the page is from before its marker, or after it', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const old = deploy(before)
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(after)

    await expect(check({ ...old, '/deployed-commit.txt': live['/deployed-commit.txt'] })).rejects.toThrow(/page/)
    await expect(check({ ...live, '/deployed-commit.txt': old['/deployed-commit.txt'] })).rejects.toThrow(/backend/)
  })

  it('when there is no marker, or the page is served in its place', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const { '/deployed-commit.txt': marker, ...unmarked } = deploy(before)

    await expect(check(unmarked)).rejects.toThrow(/404/)
    for (const wrong of [unmarked['/'], '', 'HEAD', marker.slice(0, 40), marker.replace(/^\w+/, ''), `${marker}${marker}`]) {
      await expect(check({ ...unmarked, '/deployed-commit.txt': wrong })).rejects.toThrow(/deployed-commit\.txt/)
    }
  })
})

describe('the deploy', () => {
  it('never fails for want of the marker, and leaves one that is refused', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    const run = (cwd: string, env = process.env) => execFileSync('bash', ['-ec', markerCommand], { cwd, env, stdio: 'pipe' })

    // Nowhere to write it.
    expect(() => run(repo)).not.toThrow()
    // Not a git repository.
    const elsewhere = mkdtempSync(join(tmpdir(), 'tincan-no-git-'))
    try {
      mkdirSync(join(elsewhere, 'dist'))
      writeFileSync(join(elsewhere, 'dist/index.html'), live['/'])
      expect(() => run(elsewhere, { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() })).not.toThrow()
      const marker = readFileSync(join(elsewhere, 'dist/deployed-commit.txt'), 'utf8')
      await expect(check({ ...live, '/deployed-commit.txt': marker })).rejects.toThrow(/deployed-commit\.txt/)
    } finally {
      rmSync(elsewhere, { recursive: true, force: true })
    }
  })
})

describe('what the backend is made from', () => {
  it('is all in the list, with every file of this repo that it bundles', async () => {
    const { metafile } = await build({
      entryPoints: ['amplify/backend.ts', ...readdirSync('amplify/functions').map((name) => `amplify/functions/${name}/handler.ts`)],
      bundle: true,
      packages: 'external',
      external: ['$amplify/*'],
      platform: 'node',
      format: 'esm',
      outdir: 'unused',
      write: false,
      metafile: true,
      logLevel: 'silent',
    })
    const files = Object.keys(metafile.inputs)

    expect(files).toContain('amplify/functions/ingest-feed/handler.ts')
    expect(files.filter((file) => !BACKEND_INPUTS.some((input) => file === input || file.startsWith(`${input}/`)))).toEqual([])
  })
})
