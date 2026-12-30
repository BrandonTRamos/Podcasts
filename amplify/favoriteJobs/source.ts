import { GetItemCommand, type ConditionCheck, type DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { marshall } from '@aws-sdk/util-dynamodb'
import { publicationGate } from '../data/adSkipping.js'
import { digest, publicFeed, safeEnclosure } from './publicFeed.js'
import { validEpisode, type Release } from './queue.js'

export interface Catalog {
  episodes: string
  podcasts: string
  recordings: string
  owner: string
}

export interface Source extends Release {
  requested?: boolean
  feed: string
  enclosure: string
  showTitle: string
  episodeTitle: string
}

// Verify the exact public edition before even reading an enclosure. Index
// results are hints, never authorization to process a particular recording.
export async function authorizedShow(db: DynamoDBClient, catalog: Catalog, show: string, requested = false) {
  const { Item } = await db.send(new GetItemCommand({
    TableName: catalog.podcasts, Key: { id: { S: show } }, ConsistentRead: true,
    ProjectionExpression: 'listenerId, favoriteOrder, feedUrl, title',
  }))
  if (Item?.listenerId?.S !== catalog.owner || (!requested && Item.favoriteOrder?.N === undefined) || !Item.feedUrl?.S || !Item.title?.S) return
  const feed = Item.feedUrl.S
  const showTitle = Item.title.S
  const feedHash = await publicFeed({ feedUrl: feed, title: showTitle })
  if (feedHash) return { feed, feedHash, showTitle, show, requested }
}

export async function authorizedSource(
  db: DynamoDBClient, catalog: Catalog, favorite: NonNullable<Awaited<ReturnType<typeof authorizedShow>>>,
  episode: string, published?: string,
): Promise<Source | undefined> {
  if (!validEpisode(favorite.show, episode)) return
  const { Item } = await db.send(new GetItemCommand({
    TableName: catalog.episodes, Key: { id: { S: episode } }, ConsistentRead: true,
    ProjectionExpression: 'listenerId, listing, podcastId, publishedAt, enclosureUrl, title',
  }))
  if (Item?.listenerId?.S !== catalog.owner || Item.listing?.S !== catalog.owner || Item.podcastId?.S !== favorite.show
    || !Item.publishedAt?.S || (published !== undefined && Item.publishedAt.S !== published) || !Item.enclosureUrl?.S || !Item.title?.S
    || !safeEnclosure(Item.enclosureUrl.S, Item.title.S)) return
  const enclosure = Item.enclosureUrl.S
  return { ...favorite, episode, published: Item.publishedAt.S, enclosure, enclosureHash: digest(enclosure), episodeTitle: Item.title.S }
}

// Only this allowlist crosses into durable job state. Never spread Source
// into a record or log the values of the DynamoDB conditions.
export function releaseOf({ episode, show, published, feedHash, enclosureHash }: Source): Release {
  return { episode, show, published, feedHash, enclosureHash }
}

export function sourceChecks(catalog: Catalog, source: Source): ConditionCheck[] {
  return [{
    TableName: catalog.podcasts, Key: { id: { S: source.show } },
    ConditionExpression: 'listenerId = :owner AND feedUrl = :feed AND title = :title'
      + (source.requested ? '' : ' AND attribute_type(favoriteOrder, :number)'),
    ExpressionAttributeValues: marshall({
      ':owner': catalog.owner, ...(!source.requested && { ':number': 'N' }), ':feed': source.feed, ':title': source.showTitle,
    }),
  }, {
    TableName: catalog.episodes, Key: { id: { S: source.episode } },
    ConditionExpression: 'listenerId = :owner AND listing = :owner AND podcastId = :show AND publishedAt = :date AND enclosureUrl = :url AND title = :title',
    ExpressionAttributeValues: marshall({
      ':owner': catalog.owner, ':show': source.show, ':date': source.published,
      ':url': source.enclosure, ':title': source.episodeTitle,
    }),
  }]
}

export function admissionChecks(catalog: Catalog, source: Source, alreadyPrepared = false): ConditionCheck[] {
  return [
    publicationGate(catalog.owner), ...sourceChecks(catalog, source),
    {
      TableName: catalog.recordings,
      Key: marshall({ listenerId: catalog.owner, episodeId: source.episode }),
      ConditionExpression: alreadyPrepared ? 'attribute_exists(listenerId)' : 'attribute_not_exists(listenerId)',
    },
  ]
}

export async function prepared(db: DynamoDBClient, catalog: Catalog, episode: string) {
  const response = await db.send(new GetItemCommand({
    TableName: catalog.recordings, Key: marshall({ listenerId: catalog.owner, episodeId: episode }),
    ProjectionExpression: 'listenerId', ConsistentRead: true,
  }))
  return Boolean(response.Item)
}
