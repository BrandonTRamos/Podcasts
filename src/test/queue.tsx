import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { App } from '../App'
import { fakeAuth, fakeDataApi, FakeDevice, fakeIphoneServices, FakeNativeBridge } from './fakes'
import { owner, show } from './shows'
import { saveOn } from './ui'

/** TinCan open at the queue, holding these episodes in this order. */
export async function openQueue(titles: string[]) {
  const data = fakeDataApi()
  const podcastId = data.seedPodcast('https://feeds.example.com/show.xml', show)
  const ids = data.ingest(podcastId, titles.map((title) => ({ title, publishedAt: '2026-01-01T00:00:00Z', durationSeconds: 600 })))
  ids.forEach((episodeId, i) => data.seedEpisodeState({ episodeId, podcastId, positionSeconds: 0, played: false, queueOrder: i + 1 }))
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const native = new FakeNativeBridge()
  const device = new FakeDevice()
  render(<App services={fakeIphoneServices({ auth, data, native, device })} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: 'Queue' }))
  await screen.findByRole('list', { name: 'Queued episodes' })
  const other = data.anotherDevice()
  /** Where the backend has the episode in the order, or null if it isn't queued. */
  const order = (title: string) => data.savedState(ids[titles.indexOf(title)])?.queueOrder ?? null
  return {
    data,
    native,
    device,
    user,
    order,
    writes: () => data.stateWrites().length,
    /** Another device puts the episode at this place in the order, or takes it off the queue. */
    elsewhere: (title: string, queueOrder: number | null) => saveOn(other, ids[titles.indexOf(title)], podcastId, { queueOrder }),
    /** The queue the backend has, as another device would show it. */
    saved: () => titles.filter((title) => order(title) !== null).sort((a, b) => order(a)! - order(b)!),
  }
}
