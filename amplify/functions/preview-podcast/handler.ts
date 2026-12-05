import type { Schema } from '../../data/resource'
import { createPreviewPodcastHandler } from '../../feeds/previewPodcast'

const preview = createPreviewPodcastHandler()

export const handler: Schema['previewPodcast']['functionHandler'] = (event) => preview(event)
