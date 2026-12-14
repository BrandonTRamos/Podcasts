import { caller } from '../../data/identity'
import type { Schema } from '../../data/resource'
import { createPreviewPodcastHandler } from '../../feeds/previewPodcast'

const preview = createPreviewPodcastHandler()

export const handler: Schema['previewPodcast']['functionHandler'] = (event) => {
  caller(event)
  return preview(event)
}
