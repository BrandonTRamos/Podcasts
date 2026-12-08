import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, type Rollup } from 'vite'

/**
 * Builds the client, from the real config, in the app's mode or the given one
 * (`simulator` is the simulator's build), and gives back
 * what `read` makes of the folder it is in, which is then removed, and of the
 * path of every module the build's scripts were made from.
 */
export async function readBuild<T>(read: (outDir: string, modules: string[]) => T, { mode }: { mode?: 'simulator' } = {}): Promise<T> {
  const outDir = mkdtempSync(join(tmpdir(), 'tincan-client-'))
  try {
    const built = [await build({ mode, logLevel: 'error', build: { outDir, emptyOutDir: true } })].flat() as Rollup.RollupOutput[]
    const modules = built.flatMap(({ output }) => output.flatMap((file) => (file.type === 'chunk' ? file.moduleIds : [])))
    return read(outDir, modules)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}
