import { expect, it, vi } from 'vitest'
import { amplifyServices } from './amplifyServices'

const saveEpisodeState = vi.hoisted(() => vi.fn())
vi.mock('aws-amplify/data', () => ({ generateClient: () => ({ mutations: { saveEpisodeState } }) }))

it('sends only the requested changes and takes the complete winning state from the authenticated mutation', async () => {
  const changedAt = '2026-11-14T08:00:00.000Z'
  const updatedAt = '2026-11-14T09:00:00.000Z'
  saveEpisodeState.mockResolvedValueOnce({
    data: { id: 'a', podcastId: 'show', positionSeconds: 15, played: false, queueOrder: 2, updatedAt },
  })
  const { data } = amplifyServices()
  const change = { queueOrder: null, listenerId: 'untrusted', episodeId: 'other' }
  const saved = await data.saveEpisodeState('a', 'show', change, changedAt)
  expect(saveEpisodeState).toHaveBeenCalledWith({ episodeId: 'a', podcastId: 'show', queueOrder: null, changedAt })
  expect(saved).toEqual({ episodeId: 'a', podcastId: 'show', positionSeconds: 15, played: false, queueOrder: 2, addedAt: null, updatedAt })
  await expect(data.saveEpisodeState('a', 'show', change, changedAt, () => false)).rejects.toThrow('Listening session ended')
  expect(saveEpisodeState).toHaveBeenCalledTimes(1)
})
