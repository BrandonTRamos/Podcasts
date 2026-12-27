// Read one result from nav.ts, Graphify or rg. Line numbers in spans are
// zero-based and inclusive until the display boundary.
import { readFileSync } from 'node:fs'
import type { Node } from 'typescript'

type Span = { start: number; end: number }

/** The ATX headings and GitHub-style fragments used by our notes. */
export function headings(lines: string[]) {
  const sections = new Map<string, Span>()
  let fence = ''
  let previous: Span | undefined
  for (const [i, line] of lines.entries()) {
    if (fence) {
      if (line.startsWith(fence)) fence = ''
      continue
    }
    fence = line.match(/^`{3,}|^~{3,}/)?.[0] ?? ''
    const title = line.match(/^#{1,6} (.+)/)?.[1]
    if (!title) continue
    const slug = title.trim().toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-')
    let id = slug
    for (let n = 1; sections.has(id); n++) id = slug + '-' + n
    if (previous) previous.end = i - 1
    previous = { start: i, end: lines.length - 1 }
    sections.set(id, previous)
  }
  return sections
}

// The compiler is already a dev dependency. Defer loading it for docs and Swift.
async function declaration(path: string, text: string, line: number) {
  const compiler = await import('typescript').catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error
    console.error('Install with npm ci for declaration boundaries. Showing a window.')
  })
  if (!compiler) return
  const ts = compiler.default
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const lineAt = (pos: number) => source.getLineAndCharacterOfPosition(pos).line
  let span: Span | undefined
  function visit(node: Node) {
    const start = lineAt(node.getStart(source, true))
    const end = lineAt(node.end)
    if (start > line || end < line) return
    // A helper declared inside a test doesn't show what the test asserts.
    if (ts.isExpressionStatement(node) && /^(?:it|test)[.(]/.test(node.getText(source))) {
      span = { start, end }
      return
    }
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isClassDeclaration(node)
      || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)
      || (ts.isVariableStatement(node) && ts.isSourceFile(node.parent))
      || (ts.isExpressionStatement(node) && /^describe[.(]/.test(node.getText(source)))) {
      span = { start, end }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return span
}

// Swift methods here end with a brace at the same indentation. If that
// convention doesn't hold, fall back to a labeled window.
function swiftMethod(lines: string[], line: number): Span | undefined {
  const annotation = /^\s*(?:\/\/\/|@\w+\s*$)/
  let candidate = line
  while (candidate + 1 < lines.length && annotation.test(lines[candidate])) candidate++
  let closest: Span | undefined
  for (let start = candidate; start >= 0; start--) {
    const method = lines[start].match(/^(\s*)(?:@?\w+ )*func (\w+)/)
    if (!method) continue
    const brace = method[1] + '}'
    for (let end = start; end < lines.length; end++) {
      if (end === start ? lines[end].endsWith('}') : lines[end] === brace) {
        if (end >= line) {
          while (start > 0 && annotation.test(lines[start - 1])) start--
          if (method[2].startsWith('test')) return { start, end }
          closest ??= { start, end }
        }
        break
      }
    }
  }
  return closest
}

export async function excerpt(path: string, text: string, at: number | string) {
  const lines = text.replace(/\r?\n$/, '').split(/\r?\n/)
  const sections = path.endsWith('.md') ? headings(lines) : new Map<string, Span>()
  const line = typeof at === 'number' ? at - 1 : sections.get(at)?.start
  if (line === undefined || line < 0 || line >= lines.length) throw new Error('Unknown location in ' + path + ' (' + at + ')')

  let span = [...sections.values()].find(s => s.start <= line && line <= s.end)
  if (/\.[cm]?[jt]sx?$/.test(path)) span = await declaration(path, text, line)
  if (path.endsWith('.swift')) span = swiftMethod(lines, line)

  // Make partial reads explicit. Never dump a whole large component or test.
  const full = span && span.end - span.start < 70 && lines.slice(span.start, span.end + 1).join('\n').length <= 4000 ? span : undefined
  let start = full?.start ?? Math.max(span?.start ?? 0, line - 12)
  let end = full?.end ?? Math.min(span?.end ?? lines.length - 1, line + 12)
  while (start < end && lines.slice(start, end + 1).join('\n').length > 4000) {
    if (end - line > line - start) end--
    else start++
  }
  const label = full ? '' : span ? ' (part of ' + (span.start + 1) + '-' + (span.end + 1) + ')' : ' (window)'
  const body = lines.slice(start, end + 1).join('\n')
  return path + ':' + (start + 1) + '-' + (end + 1) + label + '\n'
    + (body.length > 4000 ? body.slice(0, 4000) + '… [line clipped]' : body)
}

if (import.meta.main) {
  const targets = process.argv.slice(2)
  if (!targets.length) {
    console.error('Usage: node scripts/read.ts FILE:LINE [FILE.md#heading …]')
    process.exitCode = 2
  }
  for (const target of targets) {
    try {
      const parts = target.match(/^(.+?)(?::(\d+)|#([^#]+))$/)
      if (!parts) throw new Error('Expected FILE:LINE or FILE.md#heading, got ' + target)
      const [, path, number, anchor] = parts
      console.log(await excerpt(path, readFileSync(path, 'utf8'), number ? Number(number) : anchor))
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
    }
  }
}
