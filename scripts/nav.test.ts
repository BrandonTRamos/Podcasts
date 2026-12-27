import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { kind, locate } from './nav.ts'
import { git } from './testGit.ts'

function search(query: string, files: Record<string, string>, graph = '') {
  return locate(query, Object.keys(files), graph, { read: path => files[path] })
}

it('lists phone specs and shell checks alongside tests', () => {
  expect(kind('tests/phone/layout.spec.ts')).toBe('test')
  expect(kind('scripts/iphone/setup.test.sh')).toBe('test')
  expect(kind('scripts/iphone/setup.sh')).toBe('code')
})

it('finds a UI label, its style, a behavior test and the matching section', () => {
  const matches = search('Hide details', {
    'src/Card.tsx': '<aside>\n<button>Hide details</button>',
    'src/card.css': '.hide-details { color: blue }',
    'src/Card.test.tsx': "it('can hide details', () => {})",
    'docs/guide.md': '# Guide\n## Controls\nUse Hide details here.',
    'src/elsewhere.ts': 'function selectEntry() {}',
  })
  expect(matches).toHaveLength(4)
  expect(matches[0]).toContain('src/Card.tsx:2')
  expect(matches[1]).toContain('src/card.css:1')
  expect(matches[2]).toContain('src/Card.test.tsx:1')
  expect(matches[3]).toBe('docs/guide.md:3 Controls')
})

it('breaks ties with graph results but shows only live files and line numbers', () => {
  const files = { 'src/A.ts': 'readValue()', 'src/B.ts': '\nreadValue()' }
  const graph = 'NODE f [src=src/Gone.ts loc=L2]\nNODE g [src=src/B.ts loc=L55]'
  expect(search('read value', files, graph)).toEqual(['src/B.ts:2 readValue()', 'src/A.ts:1 readValue()'])
  expect(search('read value', files, 'new format')).toHaveLength(2)
  expect(search('missing', files, graph)).toEqual([])
})

it('caps each category independently and clips long matches near the literal', () => {
  const files: Record<string, string> = {}
  for (let i = 0; i < 20; i++) {
    files['ios/App/App/Cell' + i + '.swift'] = 'x '.repeat(5000) + 'toggleColor()'
    files['ios/App/AppTests/Cell' + i + 'Tests.swift'] = 'func testToggleColor() {}'
    files['docs/' + i + '.md'] = 'toggleColor'
  }
  const hits = search('toggleColor', files)
  expect(hits).toHaveLength(10)
  expect(hits.filter(line => line.includes('AppTests'))).toHaveLength(3)
  expect(hits.filter(line => line.includes('.md:'))).toHaveLength(2)
  expect(hits.every(line => line.length < 120 && /toggleColor/i.test(line))).toBe(true)
  const more = locate('toggleColor', Object.keys(files), '', { read: path => files[path], more: true })
  expect(more).toHaveLength(20)
  expect(more.every(location => /:\d+$/.test(location) && !hits.some(hit => hit.startsWith(location + ' ')))).toBe(true)
})

it('queries once with literal arguments and finds untracked sources even if the graph fails', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tincan-nav-'))
  try {
    git(repo, 'init', '-q')
    mkdirSync(join(repo, '.scratch'))
    const query = 'show $HOME'
    for (const path of ['panel.ts', 'old-history.md', 'package-lock.json', '.scratch/notes.md', 'ignored.ts']) {
      writeFileSync(join(repo, path), query)
    }
    symlinkSync('panel.ts', join(repo, 'link.ts'))
    writeFileSync(join(repo, '.gitignore'), 'ignored.ts\n')
    writeFileSync(join(repo, 'graphify'), '#!/bin/sh\nprintf "%s\\n" "$@" >> calls\nexit 1\n', { mode: 0o700 })
    const result = spawnSync(process.execPath, [resolve('scripts/nav.ts'), query], {
      cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: repo + ':' + process.env.PATH },
    })
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('Searching files only')
    expect(result.stdout.trim()).toBe('panel.ts:1 ' + query)
    expect(readFileSync(join(repo, 'calls'), 'utf8').split('\n')).toEqual(['query', query, '--budget', '600', ''])
  } finally {
    rmSync(repo, { recursive: true, force: true })
  }
})
