import { listenerIdOf, type ListenerEvent } from '../../data/listener'
import type { GraphQLErrors } from '../../data/pages'

interface BookChange {
  bookId: string
  position: number
  finished: boolean
  changedAt: string
}
type Row = BookChange & { listenerId: string; id: string; createdAt: string; updatedAt: string }
type Operation = 'createBookState' | 'updateBookState' | 'getBookState'
export type BookRequest = (query: string, variables: Record<string, unknown>) => Promise<{
  data?: Partial<Record<Operation, Row | null>>
  errors?: GraphQLErrors
}>

// Include ownership in the IAM mutations so AppSync can filter live events.
const fields = 'id listenerId bookId position finished changedAt createdAt updatedAt'
const update = `mutation Save($input: UpdateBookStateInput!, $condition: ModelBookStateConditionInput!) {
  updateBookState(input: $input, condition: $condition) { ${fields} }
}`
const create = `mutation Start($input: CreateBookStateInput!) {
  createBookState(input: $input) { ${fields} }
}`
const get = `query Winner($id: ID!) { getBookState(id: $id) { ${fields} } }`

// A separate key space from the legacy recording hashes. Migration must use the same key.
export function bookStateId(listenerId: string, bookId: string) {
  return `book:${listenerId}:${bookId}`
}

export async function saveBookState(event: ListenerEvent & { arguments: BookChange }, request: BookRequest) {
  const listenerId = listenerIdOf(event)
  const { bookId, position, finished } = event.arguments
  if (!/^[a-f0-9]{64}$/.test(bookId)) throw new Error('Invalid recording')
  const changedAt = new Date(event.arguments.changedAt).toISOString()
  const id = bookStateId(listenerId, bookId)
  const input = { id, position, finished, changedAt }
  const condition = {
    listenerId: { eq: listenerId }, bookId: { eq: bookId },
    or: [{ changedAt: { attributeExists: false } }, { changedAt: { le: changedAt } }],
  }
  // A concurrent first save can win the gap between update and create. Retry
  // the conditional update before reading the newer winner (ADR 1).
  for (const operation of [update, create, update, get]) {
    const result = await (operation === get ? request(get, { id }) :
      operation === create ? request(create, { input: { ...input, listenerId, bookId } }) :
        request(update, { input, condition })).catch((error: { errors?: GraphQLErrors }) => {
      if (error?.errors?.length && error.errors.every(({ errorType }) => errorType?.includes('ConditionalCheckFailed'))) return null
      throw new Error('Could not save book state')
    })
    if (!result) continue
    const row = result.data?.updateBookState ?? result.data?.createBookState ?? result.data?.getBookState
    if (result.errors?.length || !row || row.id !== id || row.listenerId !== listenerId || row.bookId !== bookId ||
        (operation === get && !(Date.parse(row.changedAt) > Date.parse(changedAt)))) break
    return row
  }
  throw new Error('Winning book state unavailable')
}
