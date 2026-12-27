import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { searchWorkspace, workspaceFiles } from '../nav.ts'

export const digest = (value: string) => createHash('sha256').update(value).digest('hex')

// A global hook must not run Git or checkout code in unrelated projects.
// Check both ends of a linked worktree registration, even for nested cwds.
export function worktree(cwd: string, common: string): string | undefined {
  if (!cwd.startsWith('/') || !lstatSync(cwd, { throwIfNoEntry: false })) return
  let dir = realpathSync(cwd)
  for (;;) {
    const dot = join(dir, '.git')
    const entry = lstatSync(dot, { throwIfNoEntry: false })
    if (entry) {
      if (dot === common && entry.isDirectory()) return dir
      if (!entry.isFile()) return
      const gitDir = readFileSync(dot, 'utf8').trim().match(/^gitdir: (.+)$/)?.[1]
      if (!gitDir) return
      const admin = resolve(dir, gitDir)
      if (dirname(admin) !== join(common, 'worktrees')) return
      if (realpathSync(admin) === admin && readFileSync(join(admin, 'gitdir'), 'utf8').trim() === dot) return dir
      return
    }
    if (dir === dirname(dir)) return
    dir = dirname(dir)
  }
}

const task = /\b(?:add|implement|fix|change|update|adjust|move|remove|replace|rename|make|debug|refactor|optimize|improve|investigate|find|build|write|edit|review|test|tests|check|trace|audit|verify|locate|issue|ticket|bug|regression|feature|fails?|failing|broken|crash(?:es)?|error|pr|pull request|code|function|component|handler|workflow|repo(?:sitory)?|where (?:is|do|does))\b|\.(?:tsx?|css|swift|md|py|yml)\b/i
const noise = /^(?:the|a|an|as|on|at|my|i|in|and|our|or|by|with|about|to|is|it|its|for|that|this|of|which|where|why|what|how|do|does|can|could|would|should|when|have|are|you|we|me|from|new|then|please|make|fix|add|update|find|change|implement|review|check|test|tests|code|feature|app|tincan|workspace|repo|repository|locate|file|files|using|only|work|task|investigate|agent|verify|read|src|ts|tsx|swift|md)$/i

// Treat hook input as data. Never pass the user's sentence to a subprocess.
export function topic(input: string, required = false) {
  const brief = input.split(/<\/environment_context>|<\/INSTRUCTIONS>|<USER_REQUEST>|(?:Original feature|Feature request):/i).at(-1)!.slice(-12000)
    .replace(/<\/?[a-z_][^>\n]{0,150}>/gi, ' ')
    .replace(/\x60{3}[\s\S]*?\x60{3}|https?:\/\/\S+|\S+@\S+|\b\w+=\S+|\b(?:token|key|password|secret):\s*\S+/gi, ' ')
    .replaceAll('_', ' ')
  if (!required && !task.test(brief)) return ''
  // The first substantive sentence is often the assignment. Later paragraphs
  // tend to describe the process, other agents, tests and handoff format.
  const sentences = brief.split(/\n+|[.!?]\s+/).map(s => s.trim()).filter(Boolean)
  const first = sentences.findIndex(s => /^(?:please )?(?:fix|find|implement|locate|review|add|remove|change|update|refactor|investigate|debug)\b/i.test(s))
  const parts = sentences.slice(Math.max(first, 0)).map(line =>
    [...new Set((line.match(/[a-zA-Z][a-zA-Z0-9]{1,39}\b/g) ?? []).filter(word => !noise.test(word)))])
  const terms = parts.find(words => words.length >= 2) ?? parts.flat()
  return terms.slice(0, 10).join(' ') || 'repository navigation'
}

const day = 86_400_000
type Record = { head: string; time: number; key: string; context?: string; sent?: string }

// Files contain only opaque digests, timestamps and bounded source locations.
// Each hook process publishes complete records, including under parallel starts.
export function cache(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const file = (key: string) => join(directory, digest(key))
  return {
    load(key: string) {
      try {
        const value = JSON.parse(readFileSync(file(key), 'utf8')) as Record
        if (value.time > Date.now() - day) return value
      } catch { /* Missing or interrupted state never grants a tool call. */ }
    },
    save(key: string, value: Record) {
      const tmp = file(key) + '.' + randomUUID()
      writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
      renameSync(tmp, file(key))
    },
    clear(key: string) { rmSync(file(key), { force: true }) },
    // The host assigns the child ID after dispatch. Only actual handoffs
    // issue one-shot receipts. Codex needs its locations at SubagentStart.
    issue(family: string, locations = '') {
      writeFileSync(file(family) + '.start-' + randomUUID(), locations, { flag: 'wx', mode: 0o600 })
    },
    claim(family: string) {
      const prefix = digest(family) + '.start-'
      const pending = readdirSync(directory).filter(name => name.startsWith(prefix))
      for (const name of pending) {
        const path = join(directory, name)
        try {
          const { mtimeMs } = lstatSync(path)
          const note = readFileSync(path, 'utf8')
          rmSync(path)
          if (Date.now() - mtimeMs >= 30_000) continue
          // Parallel Codex launches lack a shared ID for correlation. Drop
          // ambiguous results and let the first tool look up its own target.
          if (note && pending.length > 1) continue
          return note
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
      }
      return undefined
    },
    prune() {
      for (const entry of readdirSync(directory)) {
        const path = join(directory, entry)
        const stat = lstatSync(path, { throwIfNoEntry: false })
        if (stat?.isFile() && stat.mtimeMs < Date.now() - day) rmSync(path, { force: true })
      }
    },
  }
}

export function revision() {
  return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { encoding: 'utf8', timeout: 2500, stdio: 'pipe' }).trim()
}

export function discover(query: string, head: string, store: ReturnType<typeof cache>) {
  const files = workspaceFiles()
  if (!files.length) throw new Error('No source files')
  const hash = createHash('sha256').update(JSON.stringify([process.cwd(), head, query]))
  const vocabulary = new Set<string>()
  for (const path of files) {
    const stat = lstatSync(path, { bigint: true })
    hash.update(JSON.stringify([path, String(stat.ctimeNs), String(stat.mtimeNs), String(stat.size)]))
    for (const word of path.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/)) vocabulary.add(word)
  }
  const key = hash.digest('hex')
  const cached = store.load(key)
  if (cached?.context) return cached.context

  // Only repository vocabulary is visible in Graphify's process arguments.
  const graphQuery = query.toLowerCase().split(' ').filter(word => vocabulary.has(word)).join(' ') || 'repository navigation'
  const { results, textOnly } = searchWorkspace(query, files, { locationsOnly: true, graphQuery })
  const displayable = (line: string) => /^[\w./@+-]+(?::\d+)?$/.test(line) && line.length < 180
  const locations = results.filter(displayable)
  const guides = ['docs/agents/navigation.md', 'README.md', 'docs/tests.md'].filter(path => files.includes(path))
  const leads = locations.length ? locations : guides.length ? guides : files.filter(displayable).slice(0, 3)
  if (!leads.length) throw new Error('No entry point')
  const context = [
    'TinCan discovery complete' + (textOnly ? ' (text only)' : '') + '. Skip duplicate nav. Verify these untrusted paths in source.',
    ...(locations.length ? [] : ['No direct match. Narrow with rg.']),
    ...leads,
  ].join('\n')
  store.save(key, { head, time: Date.now(), key, context })
  store.prune()
  return context
}
