import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { isListenerId } from './listener.js'

const db = new DynamoDBClient({})
// Operator-managed row { id: 'pilot', enabled: true, owner: <verified Cognito sub> }.
const Key = { id: { S: 'pilot' } }

export function publicationGate(owner: string) {
  const TableName = process.env.AD_SKIPPING_GATE_TABLE
  if (!TableName || !isListenerId(owner)) throw new Error('Pilot unavailable')
  return {
    TableName, Key,
    ConditionExpression: '#enabled = :yes AND #owner = :owner',
    ExpressionAttributeNames: { '#enabled': 'enabled', '#owner': 'owner' },
    ExpressionAttributeValues: { ':yes': { BOOL: true }, ':owner': { S: owner } },
  }
}

/** Worker discovery and publication must each re-read this server-only switch.
 * It grants no permission to send a show's audio for analysis. */
export async function adSkippingOwner(): Promise<string | undefined> {
  const table = process.env.AD_SKIPPING_GATE_TABLE
  if (!table) return
  const result = await db.send(new GetItemCommand({
    TableName: table,
    Key,
    ConsistentRead: true,
  })).catch(() => { throw new Error('Eligibility unavailable') })
  const Item = result.Item
  const owner = Item?.owner?.S
  if (Item?.enabled?.BOOL === true && isListenerId(owner)) return owner
}

/** Use the authenticated subject for delivery, or the stored job owner for publication. */
export async function adSkippingEligible(subject: string) {
  return isListenerId(subject) && subject === await adSkippingOwner().catch(() => undefined)
}
