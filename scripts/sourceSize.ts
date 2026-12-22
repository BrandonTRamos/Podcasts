import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ceilings } from './sourceCeilings.ts'

// Part of `npm run lint`: the linter doesn't read Swift or CSS.
const LIMIT = 800
const LIST = 'scripts/sourceCeilings.ts'

const source = /\.(?:[cm]?ts|tsx|css|swift)$/
// Tests, with the fakes and fixtures only they use.
const exempt = /\.(?:test|fake)\.tsx?$|(?:^|\/)(?:test|AppTests)\//

function lineCount(text: string) {
  const newlines = text.split('\n').length - 1
  return text === '' || text.endsWith('\n') ? newlines : newlines + 1
}

/** What is wrong with the size of `repo`'s source files, a message each. Empty when all is well. */
export function sourceSize(repo: string, listed: Record<string, number>): string[] {
  // Files not yet committed count too. Those git ignores, such as builds, don't.
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repo, encoding: 'utf8', maxBuffer: 2 ** 26 })
    .split('\0')
    .filter(file => source.test(file) && !exempt.test(file) && lstatSync(join(repo, file), { throwIfNoEntry: false })?.isFile())
  const sizes = new Map(files.map(file => [file, lineCount(readFileSync(join(repo, file), 'utf8'))]))

  const problems: string[] = []
  for (const [file, lines] of sizes) {
    if (file in listed) continue
    if (lines > LIMIT) problems.push(`${file} has ${lines} lines, and the limit is ${LIMIT}. Split it by responsibility.`)
  }
  for (const [file, ceiling] of Object.entries(listed)) {
    const lines = sizes.get(file)
    if (lines === undefined) {
      problems.push(`${file} is listed, and its ceiling is ${ceiling}, but no source file is there. Remove its entry from ${LIST}. If it moved, the limit of ${LIMIT} holds where it is now.`)
    } else if (lines <= LIMIT) {
      problems.push(`${file} has ${lines} lines, so it fits the limit of ${LIMIT}. Remove its entry from ${LIST}.`)
    } else if (lines > ceiling) {
      problems.push(`${file} has ${lines} lines, and its ceiling is ${ceiling}. Move code out of it: a file already over ${LIMIT} may not grow.`)
    }
  }
  return problems
}

if (import.meta.main) {
  const problems = sourceSize('.', ceilings)
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exitCode = 1
}
