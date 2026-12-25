import { expect, it, vi } from 'vitest'
import { repository, result, start } from './xcodeCloud.ts'

it('dispatches once on the live exact branch, including later pages', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({
      data: [{ attributes: { canonicalName: 'refs/heads/ticket/test', isDeleted: true } }],
      links: { next: 'more' },
    })
    .mockResolvedValueOnce({
      data: [
        { id: 'other', attributes: { canonicalName: 'refs/heads/main' } },
        { id: 'branch', attributes: { canonicalName: 'refs/heads/ticket/test' } },
      ],
    })
    .mockResolvedValueOnce({ data: { id: 'apple-run' } })
  expect(await start('workflow', 'repo', 'refs/heads/ticket/test', send)).toBe('apple-run')
  expect(send).toHaveBeenNthCalledWith(3, 'ciBuildRuns', {
    data: {
      type: 'ciBuildRuns',
      relationships: {
        workflow: { data: { type: 'ciWorkflows', id: 'workflow' } },
        sourceBranchOrTag: { data: { type: 'scmGitReferences', id: 'branch' } },
      },
    },
  })
  await expect(start('workflow', 'repo', 'refs/pull/1/merge', send)).rejects.toThrow()
  expect(send).toHaveBeenCalledTimes(3)
})
it('never retries an uncertain dispatch', async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce({ data: [{ id: 'branch', attributes: { canonicalName: 'refs/heads/main' } }] })
    .mockRejectedValue(new Error('timeout'))
  await expect(start('workflow', 'repo', 'refs/heads/main', send)).rejects.toThrow('timeout')
  expect(send).toHaveBeenCalledTimes(2)
})
it('requires the exact source and uploaded build before checking TestFlight', async () => {
  const build = { id: 'upload', attributes: { version: '101' } }
  const check = (change = {}, builds = [build]) =>
    result('run', 'abc', async (path) =>
      path === 'ciBuildRuns/run/builds'
        ? { data: builds }
        : {
            data: {
              id: 'run',
              attributes: {
                executionProgress: 'COMPLETE',
                completionStatus: 'SUCCEEDED',
                number: 101,
                sourceCommit: { commitSha: 'abc' },
                ...change,
              },
            },
          },
    )
  expect(await check()).toEqual({ version: '101', buildID: 'upload' })
  expect(await check({ executionProgress: 'RUNNING' })).toBeNull()
  expect(await check({}, [])).toBeNull()
  await expect(check({}, [build, build])).rejects.toThrow()
  await expect(check({}, [{ ...build, attributes: { version: '100' } }])).rejects.toThrow()
  await expect(check({ sourceCommit: { commitSha: 'other' } })).rejects.toThrow()
  for (const completionStatus of ['ERRORED', 'FAILED', 'CANCELED', 'SKIPPED'])
    await expect(check({ completionStatus })).rejects.toThrow()
})

it('uses only the Podcasts repository attached to the selected Apple workflow', async () => {
  const resource = { id: 'repo', attributes: { ownerName: 'BrandonTRamos', repositoryName: 'Podcasts' } }
  const send = vi.fn().mockResolvedValue({ data: resource })
  expect(await repository('workflow', send)).toBe('repo')
  expect(send).toHaveBeenCalledWith('ciWorkflows/workflow/repository')
  for (const change of [{ ownerName: 'other' }, { repositoryName: 'other' }]) {
    send.mockResolvedValue({ data: { ...resource, attributes: { ...resource.attributes, ...change } } })
    await expect(repository('workflow', send)).rejects.toThrow()
  }
})
