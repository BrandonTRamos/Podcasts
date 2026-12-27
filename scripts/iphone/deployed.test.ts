import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build } from 'esbuild'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { modelFields } from '../../src/modelFields.ts'
import { runFrontendPhase } from '../amplifyFrontend.ts'
import { git } from '../testGit.ts'
import { BACKEND_INPUTS, outputsOfThisCommit, productionOutputs } from './deployed.ts'

// Whether what the live site publishes shows that production is this commit,
// and its configuration. The history is a real one, in a repository of its
// own, and what is published is made by the commands in amplify.yml. Only the
// network and the backend deploy are stood in for.

let repo: string
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'tincan-deployed-'))
  git(repo, 'init', '-q')
  mkdirSync(join(repo, 'site'))
  copyFileSync('site/index.html', join(repo, 'site/index.html'))
})
afterEach(() => rmSync(repo, { recursive: true, force: true }))


function write(path: string, text: string) {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}

/** Commits these files, and gives back the commit. */
function commit(files: Record<string, string>): string {
  for (const [path, text] of Object.entries(files)) write(path, text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-qm', Object.keys(files).join(' '))
  return git(repo, 'rev-parse', 'HEAD')
}

/** amplify_outputs.json for a backend at this address, as a backend deploy writes it. */
function outputsFor(url: string, missing?: string) {
  const models = Object.fromEntries(Object.entries(modelFields).map(([model, names]) => {
    const fields = Object.fromEntries(names.filter(name => `${model}.${name}` !== missing).map(name => [name, { name }]))
    return [model, { fields }]
  }))
  return JSON.stringify({ auth: { user_pool_id: 'pool' }, data: { url, model_introspection: { models } }, version: '1.5' }, null, 2)
}

/** Deploys what is checked out, as Amplify Hosting does: its backend, then what it publishes. */
function deploy(url: string): Record<string, string> {
  write('amplify_outputs.json', outputsFor(url))
  const published = runFrontendPhase(repo)
  rmSync(join(repo, 'amplify_outputs.json'))
  rmSync(join(repo, 'published'), { recursive: true })
  return Object.fromEntries(Object.entries(published).map(([path, text]) => [`/${path}`, text]))
}

/** The live site serving these files, and 404 for any other. */
const site = (served: Record<string, string>) => async (path: string) => {
  if (path in served) return served[path]
  throw new Error(`${path}: HTTP 404`)
}

/** Checks what is served against what is checked out. */
const check = (served: Record<string, string>) => outputsOfThisCommit({ repo, get: site(served) })

const before = 'https://before.example.com'
const after = 'https://after.example.com'

describe('production is this commit', () => {
  it('once it is deployed, giving the configuration deployed with it', async () => {
    commit({ 'amplify/backend.ts': '1', 'src/main.tsx': '1' })
    const old = deploy(before)
    commit({ 'amplify/backend.ts': '2' })

    await expect(check(old)).rejects.toThrow(/backend/)
    // As the backend deploy wrote it, byte for byte.
    expect(await check(deploy(after))).toBe(outputsFor(after))
  })

  it('when nothing since has changed the client or the backend, so a [skip-cd] push still builds', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    commit({ 'README.md': '1', '.scratch/ticket.md': '1' })
    commit({ 'docs/adr/1.md': '1' })

    expect(await check(live)).toBe(outputsFor(before))
  })

  it('when a branch from before its backend, which changes only documents, has been merged', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const main = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')
    git(repo, 'checkout', '-qb', 'docs')
    commit({ 'README.md': '1' })
    git(repo, 'checkout', '-q', main)
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(before)
    git(repo, 'checkout', '-q', 'docs')
    git(repo, 'merge', '-q', '--no-edit', main)
    git(repo, 'checkout', '-q', main)
    git(repo, 'merge', '-q', '--no-ff', '--no-edit', 'docs')

    expect(await check(live)).toBe(outputsFor(before))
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

  // The deploy between may have changed the backend and not yet, or never, published its configuration.
  it('when the backend has changed and changed back since', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    commit({ 'amplify/backend.ts': '2' })
    commit({ 'amplify/backend.ts': '1' })

    await expect(check(live)).rejects.toThrow(/backend/)
  })

  it('when a merge has undone its backend change', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const main = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')
    git(repo, 'checkout', '-qb', 'other')
    commit({ 'README.md': '1' })
    git(repo, 'checkout', '-q', main)
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(before)
    git(repo, 'merge', '-q', '--no-commit', '--no-ff', 'other')
    write('amplify/backend.ts', '1')
    git(repo, 'add', '-A')
    git(repo, 'commit', '-qm', 'merge')

    await expect(check(live)).rejects.toThrow(/backend/)
  })

  it('when it has a later backend than this commit', async () => {
    const here = commit({ 'amplify/backend.ts': '1' })
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(before)
    git(repo, 'checkout', '-q', here)

    await expect(check(live)).rejects.toThrow(/backend/)
  })

  it('when it is neither before nor after this commit', async () => {
    const start = commit({ 'amplify/backend.ts': '1' })
    commit({ 'README.md': '1' })
    const live = deploy(before)
    git(repo, 'checkout', '-q', start)
    commit({ 'README.md': '2' })

    await expect(check(live)).rejects.toThrow(/neither before nor after/)
  })

  it('when it is a commit this checkout does not have', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    const marker = live['/deployed-commit.txt'].replace(/^\w{40}/, 'a'.repeat(40))

    await expect(check({ ...live, '/deployed-commit.txt': marker })).rejects.toThrow(/aaaa.*not in this checkout/)
  })

  // A cache may give files from different deploys.
  it('when the configuration is from before its marker, or after it', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const old = deploy(before)
    commit({ 'amplify/backend.ts': '2' })
    const live = deploy(after)

    await expect(check({ ...old, '/deployed-commit.txt': live['/deployed-commit.txt'] })).rejects.toThrow(
      /amplify_outputs\.json is not the one deployed/,
    )
    await expect(check({ ...live, '/deployed-commit.txt': old['/deployed-commit.txt'] })).rejects.toThrow(/backend/)
  })

  it('when the configuration is not published', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const { '/amplify_outputs.json': _, ...live } = deploy(before)

    await expect(check(live)).rejects.toThrow(/404/)
  })

  it('when there is no marker, or the page is served in its place', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const { '/deployed-commit.txt': marker, ...unmarked } = deploy(before)

    await expect(check(unmarked)).rejects.toThrow(/404/)
    for (const wrong of [unmarked['/index.html'], '', 'HEAD', marker.slice(0, 40), marker.replace(/^\w+/, ''), `${marker}${marker}`]) {
      await expect(check({ ...unmarked, '/deployed-commit.txt': wrong })).rejects.toThrow(/deployed-commit\.txt/)
    }
  })
})

describe('a marker the deploy could not complete', () => {
  it('is refused', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    // Not a git repository.
    rmSync(join(repo, '.git'), { recursive: true })
    write('amplify_outputs.json', outputsFor(before))
    const { 'deployed-commit.txt': marker } = runFrontendPhase(repo, { ...process.env, GIT_CEILING_DIRECTORIES: tmpdir() })

    await expect(check({ ...live, '/deployed-commit.txt': marker })).rejects.toThrow(/deployed-commit\.txt/)
  })
})

describe("production's configuration, for a build that does not wait for its own commit", () => {
  it('is the published file, as the backend deploy wrote it', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)
    commit({ 'amplify/backend.ts': '2' })

    expect(await productionOutputs(site(live))).toBe(outputsFor(before))
  })

  it.each(['Episode.transcriptKind', 'Podcast.sourceRequestId', 'EpisodeState.updatedAt'])(
    'stops a ticket build before signing if production lacks %s', async missing => {
      const stale = outputsFor(before, missing)
      await expect(productionOutputs(site({ '/amplify_outputs.json': stale }))).rejects.toThrow(missing)
    },
  )

  it('is not there when nothing is published in its place, or a page is', async () => {
    commit({ 'amplify/backend.ts': '1' })
    const live = deploy(before)

    await expect(productionOutputs(site({}))).rejects.toThrow(/404/)
    await expect(productionOutputs(site({ '/amplify_outputs.json': live['/index.html'] }))).rejects.toThrow(/not a backend configuration/)
    await expect(productionOutputs(site({ '/amplify_outputs.json': '{"auth":{}}' }))).rejects.toThrow(/not a backend configuration/)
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
