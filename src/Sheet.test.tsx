import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { expect, it, vi } from 'vitest'
import { Sheet, SheetAction, SheetGroup } from './Sheet'
import { swipe } from './test/swipe'
import { findSheet, tapOutside } from './test/ui'

// What the shared sheet offers later screens and no screen uses yet. The rest is in EpisodeSheet.test.tsx.

function Opener({ busy = false, onChoose = () => {} }: { busy?: boolean; onChoose?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open</button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Options" busy={busy}>
        <SheetGroup>
          <SheetAction keepOpen onChoose={onChoose}>Refresh</SheetAction>
        </SheetGroup>
      </Sheet>
    </>
  )
}

it('refuses to close while busy, and closes once it isn’t', async () => {
  const user = userEvent.setup()
  const { rerender } = render(<Opener busy />)
  await user.click(screen.getByRole('button', { name: 'Open' }))
  const sheet = screen.getByRole('dialog', { name: 'Options' })

  await user.click(screen.getByRole('button', { name: 'Close' }))
  await user.keyboard('{Escape}')
  await tapOutside(user, sheet)
  await swipe(sheet, 0, 200)
  expect(findSheet('Options')).toBeInTheDocument()

  rerender(<Opener />)
  await user.keyboard('{Escape}')
  expect(findSheet()).toBeNull()
  expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
})

it('stays open for an action that asks to', async () => {
  const user = userEvent.setup()
  const onChoose = vi.fn()
  render(<Opener onChoose={onChoose} />)
  await user.click(screen.getByRole('button', { name: 'Open' }))
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(onChoose).toHaveBeenCalledOnce()
  expect(findSheet('Options')).toBeInTheDocument()
})
