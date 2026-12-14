import { Sha256 } from '@aws-crypto/sha256-js'
import { fromEnv } from '@aws-sdk/credential-provider-env'
import { SignatureV4 } from '@smithy/signature-v4'
import { subject } from './identity'
import type { Model, Row } from './tables'

// AppSync delivers only fields selected by the initiating mutation. Never let
// the phone choose that projection, even on an update or a delete.
const fields = {
  Podcast: 'feedUrl title author artworkUrl description etag lastModified lastFetchedAt lastFetchError feedReaderVersion categoryId libraryOrder favoriteOrder',
  Category: 'name',
  Episode: 'podcastId guid title publishedAt durationSeconds enclosureUrl enclosureType showNotes chaptersUrl transcriptUrl transcriptKind listing',
  EpisodeState: 'podcastId positionSeconds played queueOrder addedAt changedAt',
  BookState: 'position finished changedAt',
  SubscribeRequest: 'attempt feedUrl status podcastId expiresAt',
}

export type Action = 'create' | 'update' | 'delete'

export async function write<M extends Model>(owner: string, action: Action, model: M, input: Record<string, unknown>, attempt?: string) {
  const field = `${action}${model}`
  const type = `${field[0].toUpperCase()}${field.slice(1)}Input`
  const query = `mutation Write($input: ${type}!) { ${field}(input: $input) { id owner createdAt updatedAt ${fields[model]} } }`
  const url = new URL(process.env.DATA_URL!)
  const signer = new SignatureV4({ credentials: fromEnv(), region: process.env.AWS_REGION!, service: 'appsync', sha256: Sha256 })
  const body = JSON.stringify({ query, variables: { input: action === 'create' ? { ...input, owner } : input } })
  const { headers } = await signer.sign({
    method: 'POST', protocol: url.protocol, hostname: url.hostname, path: url.pathname, body,
    headers: { host: url.host, 'content-type': 'application/json', 'x-tincan-owner': subject(owner),
      ...(attempt && { 'x-tincan-attempt': attempt }) },
  })
  const response = await fetch(url, { method: 'POST', headers, body })
  if (!response.ok) throw new Error('Library unavailable')
  const result = await response.json() as { data?: Record<string, Row<M>>; errors?: unknown[] }
  const item = result.data?.[field]
  if (result.errors?.length || !item || item.owner !== owner) throw new Error('Library write refused')
  return item
}
