import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build, type Rollup } from 'vite'

/**
 * Builds the client in this Vite mode, from the real config, and gives back
 * what `read` makes of the folder it is in, which is then removed, and of the
 * path of every module the build's scripts were made from.
 */
export async function readBuild<T>(
  mode: 'production' | 'iphone',
  read: (outDir: string, modules: string[]) => T,
): Promise<T> {
  const outDir = mkdtempSync(join(tmpdir(), `tincan-${mode}-`))
  try {
    const built = [await build({ mode, logLevel: 'error', build: { outDir, emptyOutDir: true } })].flat() as Rollup.RollupOutput[]
    const modules = built.flatMap(({ output }) => output.flatMap((file) => (file.type === 'chunk' ? file.moduleIds : [])))
    return read(outDir, modules)
  } finally {
    rmSync(outDir, { recursive: true, force: true })
  }
}
