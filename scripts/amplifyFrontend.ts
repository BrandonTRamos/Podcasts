import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * The frontend phase of amplify.yml, which Amplify Hosting runs once the
 * backend is deployed: its build commands, and the folder it publishes.
 */
export function frontendPhase() {
  const yml = readFileSync('amplify.yml', 'utf8')
  const frontend = /^frontend:\n((?: .*\n|\n)+)/m.exec(yml)?.[1] ?? ''
  const build = /^ {4}build:\n {6}commands:\n((?: {8}(?:- |#).*\n)+)/m.exec(frontend)?.[1] ?? ''
  const commands = [...build.matchAll(/^ {8}- (.*)$/gm)].map(([, command]) => command)
  const baseDirectory = /^ {4}baseDirectory: (\S+)$/m.exec(frontend)?.[1]
  if (!commands.length || !baseDirectory) throw new Error("amplify.yml's frontend phase was not found")
  return { commands, baseDirectory }
}

/**
 * Runs the frontend phase's build commands in `dir`, as Amplify Hosting does,
 * and gives back every file it would publish, by its path on the site.
 */
export function runFrontendPhase(dir: string, env = process.env): Record<string, string> {
  const { commands, baseDirectory } = frontendPhase()
  execFileSync('bash', ['-ec', commands.join('\n')], { cwd: dir, env, stdio: 'pipe' })
  const published = join(dir, baseDirectory)
  return Object.fromEntries(
    readdirSync(published, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name)
        return [relative(published, path), readFileSync(path, 'utf8')]
      }),
  )
}
