import { randomUUID } from 'node:crypto'
import { bookKey, caller } from '../../data/identity'
import { write } from '../../data/internal'
import { owned } from '../../data/tables'
import type { Schema } from '../../data/resource'

type Operation = 'legacyOwner' | 'addCategory' | 'renameCategory' | 'removeCategory' | 'arrangePodcast' | 'saveEpisode' | 'saveBook'
type Request = { [K in Operation]: { field: K; args: Schema[K]['args'] } }[Operation]

async function perform(owner: string, { field, args }: Request) {
  switch (field) {
    case 'legacyOwner': return owner === process.env.TINCAN_LEGACY_SUB
    case 'addCategory': return write(owner, 'create', 'Category', { id: randomUUID(), name: args.name })
    case 'renameCategory':
      await write(owner, 'update', 'Category', { id: args.id, name: args.name })
      return true
    case 'removeCategory':
      await write(owner, 'delete', 'Category', { id: args.id })
      return true
    case 'arrangePodcast':
      await write(owner, 'update', 'Podcast', {
        id: args.id, categoryId: args.categoryId, libraryOrder: args.libraryOrder, favoriteOrder: args.favoriteOrder,
      })
      return true
    case 'saveBook': {
      const id = bookKey(owner, args.bookId)
      const row = await owned('BookState', owner, id)
      return write(owner, row ? 'update' : 'create', 'BookState', {
        id, position: args.position, finished: args.finished, changedAt: args.changedAt,
      })
    }
    case 'saveEpisode': {
      const row = await owned('EpisodeState', owner, args.id)
      return write(owner, row ? 'update' : 'create', 'EpisodeState', {
        id: args.id, podcastId: args.podcastId, changedAt: args.changedAt,
        positionSeconds: args.positionSeconds ?? (row ? undefined : 0), played: args.played ?? (row ? undefined : false),
        queueOrder: args.queueOrder, addedAt: args.addedAt,
      }, JSON.stringify([args.positionSeconds != null, args.played != null]))
    }
    default: throw new Error('Unknown library operation')
  }
}

export async function handler(event: { identity: unknown; fieldName: Operation; arguments: Request['args'] | Record<string, unknown> }) {
  try {
    return await perform(caller(event), { field: event.fieldName, args: event.arguments } as Request)
  } catch {
    throw new Error('Library operation unavailable')
  }
}
