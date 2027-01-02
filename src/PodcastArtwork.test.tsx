import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { App } from './App'
import { fakeAuth, fakeDataApi, fakeIphoneServices } from './test/fakes'
import { episode, owner, show } from './test/shows'
import { miniPlayer, plays } from './test/ui'

it.each([['Latest', 'Latest'], ['show notes', 'Episode'], ['mini player', 'Latest'], ['Now Playing', 'Now Playing']])('opens the podcast over %s, with Back leading to %s', async (source, back) => {
  const data = fakeDataApi()
  data.ingest(data.seedPodcast('https://feeds.example.com/show.xml', show), [episode])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  render(<App services={fakeIphoneServices({ auth, data })} />)
  const user = userEvent.setup()
  const latest = within(await screen.findByRole('list', { name: 'Latest episodes' }))
  if (source === 'show notes') await user.click(latest.getByRole('button', { name: episode.title }))
  if (source === 'mini player' || source === 'Now Playing') {
    await user.click(latest.getByRole('button', { name: plays(episode.title) }))
    if (source === 'Now Playing') {
      await user.click(within(miniPlayer()).getByRole('button', { name: new RegExp(episode.title) }))
    }
  }
  const area = source === 'mini player' ? within(miniPlayer()) : screen
  await user.click(area.getByRole('button', { name: `Open podcast ${show.title}` }))
  expect(await screen.findByRole('heading', { level: 1, name: show.title })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: `Back to ${back}` })).toBeInTheDocument()
  if (source === 'mini player' || source === 'Now Playing') {
    expect(within(miniPlayer()).getByRole('button', { name: 'Pause' })).toBeEnabled()
  }
})

it('removes the mini player link when another device removes the podcast', async () => {
  const data = fakeDataApi()
  const id = data.seedPodcast('https://feeds.example.com/show.xml', show)
  data.ingest(id, [episode])
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  render(<App services={fakeIphoneServices({ auth, data })} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: plays(episode.title) }))
  const cover = { name: `Open podcast ${show.title}` }
  expect(within(miniPlayer()).getByRole('button', cover)).toBeEnabled()
  await act(async () => data.unsubscribe(id))
  expect(screen.queryByRole('button', cover)).not.toBeInTheDocument()
})
