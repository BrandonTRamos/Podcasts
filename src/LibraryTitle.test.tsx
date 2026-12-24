import { screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { launch } from './test/books'
import { openLibrary } from './test/ui'

it.each(['Podcasts', 'Audiobooks', 'In Progress'])('opens Settings from %s in Library, and comes back to it', async (segment) => {
  const { user } = await launch()
  await openLibrary(user)
  await user.click(screen.getByRole('tab', { name: segment }))
  expect(screen.getByRole('heading', { name: 'Library', level: 1 })).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Settings' }))
  expect(await screen.findByRole('heading', { name: 'Settings', level: 1 })).toBeVisible()

  await openLibrary(user)
  expect(screen.getByRole('tab', { name: segment, selected: true })).toBeVisible()
})
