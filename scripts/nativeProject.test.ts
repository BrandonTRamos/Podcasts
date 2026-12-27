import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import { expect, it } from 'vitest'
import xcode, { type BuildPhaseObject } from 'xcode'

// Xcode can pass with an unregistered suite or with the fixtures available
// only in a developer's checkout. Follow target membership, not pbxproj comments.
const project = xcode.project('ios/App/App.xcodeproj/project.pbxproj').parseSync()
const paths = new Map<string, string>()
const unquote = (value: string) => value.replace(/^"(.*)"$/, '$1')

function collect(id: string, parent: string) {
  const group = project.getPBXGroupByKey(id)
  if (group) {
    const path = join(parent, unquote(group.path ?? ''))
    for (const child of group.children) collect(child.value, path)
    return
  }
  const file = project.pbxFileReferenceSection()[id]
  if (typeof file === 'object' && typeof file.path === 'string') {
    const base = file.sourceTree === 'SOURCE_ROOT' ? 'ios/App' : parent
    paths.set(id, join(base, unquote(file.path)))
  }
}
collect(project.getFirstProject().firstProject.mainGroup, 'ios/App')

function members(phase: BuildPhaseObject | null) {
  if (!phase) throw new Error('Missing Xcode build phase')
  return phase.files.map(({ value }) => {
    const entry = project.pbxBuildFileSection()[value]
    const path = typeof entry === 'object' && paths.get(String(entry.fileRef))
    if (!path) throw new Error(`Cannot resolve Xcode build file ${value}`)
    return path
  })
}

it.each(['App', 'AppTests'])('compiles every Swift file in %s exactly once in its target', name => {
  const target = project.findTargetKey(name)
  if (!target) throw new Error(`Missing Xcode target ${name}`)
  const sources = members(project.pbxSourcesBuildPhaseObj(target))
  const directory = `ios/App/${name}/`
  expect(sources.filter(file => file.startsWith(directory) && file.endsWith('.swift')).sort())
    .toEqual(globSync(directory + '**/*.swift').sort())
  if (name === 'App') expect(sources.filter(file => file.startsWith('ios/App/AppTests/'))).toEqual([])
})

it('runs the whole AppTests target with both sets of audio fixtures on the test Mac', () => {
  const target = project.findTargetKey('AppTests')!
  const scheme = readFileSync('ios/App/App.xcodeproj/xcshareddata/xcschemes/AppTests.xcscheme', 'utf8')
  const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' })
  const { TestableReference } = xml.parse(scheme).Scheme.TestAction.Testables
  expect(TestableReference).toMatchObject({ skipped: 'NO', BuildableReference: { BlueprintIdentifier: target } })
  expect(TestableReference).not.toHaveProperty('SkippedTests')
  expect(TestableReference).not.toHaveProperty('SelectedTests')
  const resources = members(project.pbxResourcesBuildPhaseObj(target))
  expect(resources).toEqual(expect.arrayContaining(['ios/App/AppTests/Fixtures', 'scripts/adSkipping/test/pilot']))
})
