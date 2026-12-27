// Node 24. Graphify supplies relationships. The working tree supplies current
// paths and lines, including JSX labels, CSS and tests reached through fakes.
import { execFileSync, spawnSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'

type Kind = 'code' | 'test' | 'docs'
const limits = { code: 5, test: 3, docs: 2 }

export function kind(path: string): Kind | undefined {
  if (path.startsWith('.scratch/') || path.endsWith('-history.md') || path === 'docs/architecture.html') return
  if (path.endsWith('.md')) return 'docs'
  if (/\.(?:spec|test)\.(?:[cm]?[jt]sx?|sh)$|_test\.py$|\/AppTests\/.*\.swift$|\/test\/local\.py$/.test(path)) return 'test'
  if (/\.(?:[cm]?[jt]sx?|swift|css|sh|py|yml|html|service|timer)$/.test(path)) return 'code'
  if (/(?:^|\/)(?:package|tsconfig[^/]*|capacitor\.config|\.oxlintrc)\.json$/.test(path)) return 'code'
}

function words(text: string) {
  return text.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase().replace(/\b([a-z]{2,}[a-rt-z])s\b/g, '$1').match(/[a-z0-9]+/g) ?? []
}

function graphFiles(graph: string) {
  const ranks = new Map<string, number>()
  // Regular nodes and the file list for an ambiguous symbol. A format change
  // only loses the ranking hint. No displayed lines come from the index.
  for (const [, source, candidate] of graph.matchAll(/\[src=(.*?) loc=|^  (\S+\/\S+)$/gm)) {
    const path = source ?? candidate
    if (!ranks.has(path)) ranks.set(path, 1 / (1 + ranks.size / 3))
  }
  return ranks
}

function scan(path: string, group: Kind, text: string, terms: Set<string>) {
  const name = words(path.replace(/(\.(?:spec|test))?\.[^.]+$/, '')).filter(w => terms.has(w))
  const counts = new Map<string, number>()
  const lines = []
  let heading = ''
  for (const [index, line] of text.split('\n').entries()) {
    if (group === 'docs' && /^#+ /.test(line)) heading = line.replace(/^#+ /, '')
    const found = [...new Set(words(line).filter(w => terms.has(w)))]
    if (!found.length) continue
    for (const w of found) counts.set(w, (counts.get(w) ?? 0) + 1)
    lines.push({ number: index + 1, text: line.trim(), found, heading })
  }
  const covered = new Set([...name, ...counts.keys()])
  if (covered.size) return { path, group, name, counts, lines, covered }
}

function excerpt(text: string, literal: string) {
  if (text.length <= 60) return text
  const start = Math.max(0, text.toLowerCase().indexOf(literal) - 18)
  return (start ? '…' : '') + text.slice(start, start + 58) + (start + 58 < text.length ? '…' : '')
}

type Match = NonNullable<ReturnType<typeof scan>>

// Prefer a name, phrase or test title to repeated mentions in a large file.
function rank(match: Match, literal: string, weight: (word: string) => number) {
  const { path, group, name, counts, lines, covered } = match
  let score = 0
  for (const word of covered) {
    const count = counts.get(word) ?? 0
    score += weight(word) * ((name.includes(word) ? 3 : 0) + Math.min(2, Math.log2(1 + count)))
  }
  let best = 0
  let location = path
  let snippet = ''
  for (const { number, text, found, heading } of lines) {
    const title = /^(?:#|export |(?:it|test|describe)\b|func test|(?:class|struct|enum|function) )/.test(text)
    const priority = title ? 1.5 : /^import /.test(text) ? 0.5 : 1
    const exact = text.toLowerCase().includes(literal)
    const relevance = found.reduce((sum, w) => sum + weight(w), 0) * (priority + (exact ? 1.5 : 0))
    if (relevance > best) {
      best = relevance
      location = path + ':' + number
      snippet = excerpt(heading || text, literal)
    }
  }
  score += best * 2
  if (group === 'code' && /\/test\/|\.fake\./.test(path)) score *= 0.65
  return { path, group, location, snippet, score }
}

function stem(path: string) {
  return path.replace(/(\.(?:spec|test))?\.(?:tsx?|sh)$/, '').replace('/AppTests/', '/App/').replace(/(Tests)?\.swift$/, '')
}

type Options = { more?: boolean; locationsOnly?: boolean; graphQuery?: string; read?: (path: string) => string }

export function locate(query: string, files: string[], graph: string, options: Options = {}) {
  const terms = new Set(words(query).filter(w => !/^(a|an|and|the|on|of|with|to|for|when|that|this|is|it|s)$/.test(w)))
  if (!terms.size) return []
  const frequency = new Map<string, number>()
  const matches = []
  for (const path of files) {
    const group = kind(path)
    if (!group) continue
    const match = scan(path, group, options.read?.(path) ?? readFileSync(path, 'utf8'), terms)
    if (!match || (terms.size > 2 && match.covered.size < 2)) continue
    for (const w of match.covered) frequency.set(w, (frequency.get(w) ?? 0) + 1)
    matches.push(match)
  }

  // Inverse document frequency gives rare words more influence than common ones.
  const weight = (w: string) => 1 + Math.log((files.length + 1) / (1 + (frequency.get(w) ?? 0)))
  const ranks = graphFiles(graph)
  const ranked = matches.map(match => {
    const hit = rank(match, query.toLowerCase(), weight)
    hit.score += (ranks.get(hit.path) ?? 0) * 8
    return hit
  })
  const ordered = (group: Kind) => ranked.filter(hit => hit.group === group)
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
  const code = ordered('code')
  const related = new Set(code.slice(0, limits.code).map(hit => stem(hit.path)))
  for (const hit of ranked) {
    if (hit.group === 'test' && related.has(stem(hit.path))) hit.score *= 1.4
  }
  // Keep the first answer small. A second pass offers only new locations.
  function show(hits: typeof ranked, limit: number) {
    if (options.more) return hits.slice(limit, 3 * limit).map(hit => hit.location)
    if (options.locationsOnly) return hits.slice(0, limit).map(hit => hit.location)
    return hits.slice(0, limit).map(hit => (hit.location + ' ' + hit.snippet).trimEnd())
  }
  return [...show(code, limits.code), ...show(ordered('test'), limits.test), ...show(ordered('docs'), limits.docs)]
}

export function workspaceFiles() {
  const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  return paths.split('\0').filter(path => kind(path) && lstatSync(path, { throwIfNoEntry: false })?.isFile())
}

export function searchWorkspace(query: string, files: string[], options: Options = {}) {
  const graph = spawnSync('graphify', ['query', options.graphQuery ?? query, '--budget', '600'], { encoding: 'utf8', timeout: 5000 })
  // Graphify returns 3 with ambiguous definitions, 4 for no hits.
  const textOnly = ![0, 3, 4].includes(graph.status ?? -1)
  return { textOnly, results: locate(query, files, graph.stdout || '', options) }
}

if (import.meta.main) {
  const more = process.argv[2] === '--more'
  const query = process.argv.slice(more ? 3 : 2).join(' ').trim()
  if (!query || query.startsWith('-')) {
    console.error('Usage: node scripts/nav.ts [--more] "feature, UI text or symbol"')
    process.exitCode = 2
  } else {
    const { results, textOnly } = searchWorkspace(query, workspaceFiles(), { more })
    if (textOnly) console.error('Graphify unavailable. Searching files only. See docs/agents/navigation.md.')
    console.log(results.join('\n') || 'No match. Try fewer words or rg with a named path.')
  }
}
