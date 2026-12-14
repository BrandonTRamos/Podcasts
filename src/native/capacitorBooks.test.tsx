import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { App } from '../App'
import { fakeAuth, fakeDataApi, fakeIphoneServices } from '../test/fakes'
import { owner } from '../test/shows'
import { openLibrary } from '../test/ui'
import { capacitorBooks } from './capacitorBooks'

// Capacitor 8.6.3's JSValueEncoder omits empty arrays in resolve(with:).
// These are BookShelf replies before the iPhone adapter sees them.
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => ({
    join: async () => {},
    addListener: async () => ({ remove: async () => {} }),
    current: async () => ({}),
    connect: async () => ({ library: 'Fiction' }),
    refresh: async () => ({ library: 'Fiction', problem: 'unreachable' }),
    disconnect: async () => ({}),
  }),
}))

it('keeps Library usable through first connection, an empty shelf, failed refresh and disconnect', async () => {
  const auth = fakeAuth(owner)
  await auth.signIn(owner.email, owner.password)
  const services = fakeIphoneServices({ auth, data: fakeDataApi(), shelf: capacitorBooks('page', true) })
  render(<App services={services} />)
  const user = userEvent.setup()
  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: 'Audiobooks' }))
  const connect = () => screen.findByRole('button', { name: 'Connect Audiobookshelf' })
  expect(await connect()).toBeEnabled()
  expect(within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('button')).toHaveLength(5)

  await user.click(await connect())
  expect(await screen.findByText(/No audiobooks yet/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Refresh books' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Audiobookshelf is unreachable')
  await user.click(screen.getByRole('button', { name: 'Disconnect Audiobookshelf' }))
  expect(await connect()).toBeEnabled()
})

it('refuses an invited listener’s native connection, catalog and cover even if directly called', async () => {
  const inactive = capacitorBooks('guest', false)
  await expect(inactive.connect()).rejects.toThrow('Books unavailable')
  await expect(inactive.current()).rejects.toThrow('Books unavailable')
  await expect(inactive.cover({ id: 'one' })).rejects.toThrow('Books unavailable')
})
