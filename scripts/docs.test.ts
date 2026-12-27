import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { headings } from './read.ts'

const read = (file: string) => readFileSync(file, 'utf8')
const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
const docs = paths.split('\0').filter(path => path.endsWith('.md') && !path.startsWith('.scratch/') && existsSync(path))

it('keeps one short set of startup instructions for both clients', () => {
  expect(read('CLAUDE.md').trim(), 'Share instructions through AGENTS.md').toBe('@AGENTS.md')
  const startup = read('AGENTS.md') + read('CLAUDE.md')
  expect(Buffer.byteLength(startup), 'Move task-specific detail into linked guidance').toBeLessThanOrEqual(1024)
})

it('routes each iPhone topic from the required index', () => {
  const index = 'docs/iphone/README.md'
  const topics = docs.filter(file => dirname(file) === dirname(index) && file !== index)
  const links = read(index)
  expect(topics.filter(file => !links.includes('(' + file.slice(dirname(index).length + 1) + ')'))).toEqual([])
})

it('resolves live documentation links and section anchors', () => {
  const problems: string[] = []
  const pages = new Map(docs.map(file => [file, read(file).split(/\r?\n/)]))
  const sections = new Map([...pages].map(([file, lines]) => [file, headings(lines)]))
  for (const [file, lines] of pages) {
    for (const [i, line] of lines.entries()) {
      for (const [, link] of line.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(?:[a-z]+:|\/\/)/i.test(link)) continue
        const [path, anchor] = decodeURIComponent(link).split('#')
        const target = path ? join(dirname(file), path) : file
        if (!existsSync(target) || (anchor && target.endsWith('.md') && !sections.get(target)?.has(anchor))) {
          problems.push(file + ':' + (i + 1) + ' → ' + link)
        }
      }
    }
  }
  expect(problems).toEqual([])
})
