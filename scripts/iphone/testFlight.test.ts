import { expect, it } from 'vitest'
import { available } from './testFlight.ts'

const app = { type: 'apps', id: 'app', attributes: { bundleId: 'com.brandontramos.tincan' } }
const group = {
  type: 'betaGroups',
  id: 'owner',
  attributes: { isInternalGroup: true, name: 'Owner' },
  relationships: { betaTesters: { data: [{ id: 'tester' }] } },
}
const build = {
  type: 'builds',
  id: 'build',
  attributes: { version: '81.2', processingState: 'VALID', expired: false },
  relationships: { preReleaseVersion: { data: { id: 'train' } }, buildBetaDetail: { data: { id: 'detail' } } },
}
const detail = { type: 'buildBetaDetails', id: 'detail', attributes: { internalBuildState: 'IN_BETA_TESTING' } }

function check(groups = [group], builds = [build], details = [detail], buildID?: string) {
  return available(
    '81.2',
    async (path, params) => {
      if (path === 'apps') return { data: [app] }
      expect(params['filter[app]']).toBe('app')
      if (path === 'betaGroups') return { data: groups }
      expect(path).toBe('builds')
      expect(params['filter[version]']).toBe('81.2')
      expect(params['filter[betaGroups]']).toBe('owner')
      return { data: builds, included: [...details, { id: 'train', type: 'preReleaseVersions', attributes: { platform: 'IOS', version: '1.0' } }] }
    },
    buildID,
  )
}
it('requires distribution of this signed attempt to the internal group', async () => {
  expect(await check()).toBe('1.0')
  expect(await check([group], [build], [detail], 'other')).toBe(false)
  expect(await check([group], [build], [detail], 'build')).toBe('1.0')
  const listeners = { ...group, id: 'other', attributes: { isInternalGroup: true, name: 'TinCan Listeners' } }
  expect(await check([listeners, group])).toBe('1.0')
  expect(await check([listeners])).toBe(false)
  expect(await check([])).toBe(false)
  expect(await check([group, group])).toBe(false)
  expect(await check([{ ...group, relationships: { betaTesters: { data: [] } } }])).toBe(false)
  expect(await check([group], [])).toBe(false)
  for (const change of [{ version: '81.1' }, { expired: true }, { processingState: 'PROCESSING' }]) {
    expect(await check([group], [{ ...build, attributes: { ...build.attributes, ...change } }])).toBe(false)
  }
  expect(await check([group], [build], [{ ...detail, id: 'other' }])).toBe(false)
  expect(
    await check([group], [build], [{ ...detail, attributes: { internalBuildState: 'READY_FOR_BETA_TESTING' } }]),
  ).toBe(false)
})
