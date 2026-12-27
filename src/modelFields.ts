// The app and the signed-build check must use the same selection sets. Keep
// this dependency-free so Node can read it before packaging the client.
// The transcript's kind says whether there is one. Do not fetch its address.
export const episodeFields = ['id', 'podcastId', 'title', 'publishedAt', 'durationSeconds', 'enclosureUrl', 'transcriptKind'] as const
export const noteFields = ['id', 'showNotes'] as const

export const modelFields = {
  Episode: [...new Set([...episodeFields, ...noteFields])],
  EpisodeState: ['id', 'podcastId', 'positionSeconds', 'played', 'queueOrder', 'addedAt', 'updatedAt'],
  Podcast: ['id', 'title', 'author', 'artworkUrl', 'description', 'lastFetchedAt', 'lastFetchError', 'categoryId', 'libraryOrder',
    'favoriteOrder', 'sourceRequestId', 'sequenceEpisodeId', 'sequencePosition', 'sequenceState', 'sequenceChangedAt'],
  Category: ['id', 'name'],
  SubscribeRequest: ['id', 'status', 'podcastId'],
  LibraryUpgrade: ['id', 'ready', 'listenerId'],
  BookState: ['id', 'bookId', 'position', 'finished', 'changedAt'],
} as const
