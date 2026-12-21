import { listenerIdOf, type ListenerEvent } from '../data/listener'
import type { CategoryStore, FeedStore } from './feedStore'
import { withUrlsRedactedFromErrors } from './feedUrl'

export interface EditCategoryEvent extends ListenerEvent {
  arguments: { categoryId?: string | null; name?: string | null }
}

export function createEditCategoryHandler(store: CategoryStore) {
  return withUrlsRedactedFromErrors('editCategory', async (event: EditCategoryEvent) => {
    const listenerId = listenerIdOf(event)
    const { categoryId, name } = event.arguments
    if (categoryId == null) {
      if (!name?.trim()) throw new Error('Category name required')
      return store.createCategory(name, listenerId)
    }
    const category = await store.getCategory(categoryId)
    if (category?.listenerId !== listenerId) throw new Error('Category unavailable')
    if (name == null) {
      await store.deleteCategory(categoryId)
      return category
    }
    if (!name.trim()) throw new Error('Category name required')
    await store.renameCategory(categoryId, name)
    return { ...category, name }
  })
}

export interface OrganizePodcastEvent extends ListenerEvent {
  arguments: {
    podcastId: string
    categoryId?: string | null
    libraryOrder?: number | null
    favoriteOrder?: number | null
  }
}

export function createOrganizePodcastHandler(store: Pick<FeedStore, 'getCategory' | 'getPodcast' | 'updatePodcast'>) {
  return withUrlsRedactedFromErrors('organizePodcast', async (event: OrganizePodcastEvent) => {
    const listenerId = listenerIdOf(event)
    const { podcastId, categoryId, libraryOrder, favoriteOrder } = event.arguments
    const [podcast, category] = await Promise.all([
      store.getPodcast(podcastId),
      categoryId != null ? store.getCategory(categoryId) : null,
    ])
    if (podcast?.listenerId !== listenerId) throw new Error('Podcast unavailable')
    if (categoryId != null && category?.listenerId !== listenerId) throw new Error('Category unavailable')
    // Omit untouched fields. A deliberate null clears a placement.
    await store.updatePodcast(podcastId, {
      ...(categoryId !== undefined && { categoryId }),
      ...(libraryOrder !== undefined && { libraryOrder }),
      ...(favoriteOrder !== undefined && { favoriteOrder }),
    })
    return true
  })
}
