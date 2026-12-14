import { expect, it, vi } from 'vitest'
import { saveBookState } from './saveBookState'

const a = '00000000-0000-4000-8000-000000000001'
const b = '00000000-0000-4000-8000-000000000002'
const bookId = 'a'.repeat(64)
const change = { bookId, position: 15, finished: false, changedAt: '2026-01-01T00:00:00.000Z' }
const identity = (sub: string) => ({ sub, claims: { sub } })
const conflict = { errors: [{ errorType: 'DynamoDB:ConditionalCheckFailedException', message: 'Condition failed' }] }

// AppSync's IAM endpoint rejects conditional writes and returns the selected record on success.
function table() {
  type Row = typeof change & { id: string; listenerId: string; createdAt: string; updatedAt: string }
  const rows = new Map<string, Row>()
  return async (operation: string, variables: Record<string, unknown>) => {
    const input = variables.input as Row
    if (operation.includes('createBookState')) {
      if (rows.has(input.id)) throw conflict
      const created = { ...input, createdAt: change.changedAt, updatedAt: change.changedAt }
      rows.set(input.id, created)
      return { data: { createBookState: created } }
    }
    if (operation.includes('updateBookState')) {
      const old = rows.get(input.id)
      const where = variables.condition as { listenerId: { eq: string }; bookId: { eq: string }; or: [{}, { changedAt: { le: string } }] }
      if (!old || old.listenerId !== where.listenerId.eq || old.bookId !== where.bookId.eq ||
        old.changedAt > where.or[1].changedAt.le) throw conflict
      const row = { ...old, ...input }
      rows.set(input.id, row)
      return { data: { updateBookState: row } }
    }
    return { data: { getBookState: rows.get(variables.id as string) ?? null } }
  }
}

it('keeps independent places and finishes for one recording and answers late saves with only the caller’s winner', async () => {
  const api = table()
  const save = (sub: string, args: typeof change) => saveBookState({ identity: identity(sub), arguments: args }, api)
  const finish = { ...change, position: 900, finished: true, changedAt: '2026-01-03T00:00:00.000Z' }
  const rewind = { ...change, position: 3, changedAt: '2026-01-02T00:00:00.000Z' }
  await save(a, change)
  await save(a, finish)
  await save(b, { ...change, listenerId: a } as typeof change)
  await save(b, rewind)
  expect(await save(a, change)).toMatchObject({ ...finish, listenerId: a })
  expect(await save(b, change)).toMatchObject({ ...rewind, listenerId: b })
  expect(await save(a, { ...finish, finished: false, position: 5 })).toMatchObject({ position: 5, finished: false })
})

it('rejects conflicting identities and a storage key supplied as the recording ID before accessing the table', async () => {
  const api = vi.fn(table())
  await expect(saveBookState({ identity: { sub: a, claims: { sub: b } }, arguments: change }, api)).rejects.toThrow()
  await expect(saveBookState({ identity: identity(b), arguments: { ...change, bookId: `book:${a}:${bookId}` } }, api)).rejects.toThrow()
  expect(api).not.toHaveBeenCalled()
})

// The first-save race and unreadable-winner cases previously exercised the
// client-side conditional writes. Only the IAM handler makes those writes now.
it('retries a competing first save at equal device time and never acknowledges an unreadable winner', async () => {
  const api = table()
  const save = (position: number) => saveBookState({ identity: identity(a), arguments: { ...change, position } }, api)
  const [first, second] = await Promise.all([save(500), save(10)])
  expect([first.position, second.position]).toEqual([500, 10])
  const stale = { ...change, changedAt: '2025-01-01T00:00:00.000Z' }
  await expect(saveBookState({ identity: identity(a), arguments: stale }, async (query, variables) => {
    if (query.includes('getBookState')) return { data: { getBookState: null } }
    return api(query, variables)
  })).rejects.toThrow()
})
