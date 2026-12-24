import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb'
import { isListenerId } from './listener.js'

const db = new DynamoDBClient({})

/** Worker discovery and publication must each re-read this server-only switch.
 * It grants no permission to send a show's audio for analysis. */
export async function adSkippingOwner(): Promise<string | undefined> {
  const table = process.env.AD_SKIPPING_GATE_TABLE
  if (!table) return
  const result = await db.send(new GetItemCommand({
    TableName: table,
    Key: { id: { S: 'pilot' } },
    ConsistentRead: true,
  })).catch(() => undefined)
  const Item = result?.Item
  const owner = Item?.owner?.S
  if (Item?.enabled?.BOOL === true && isListenerId(owner)) return owner
}

/** Use the authenticated subject for delivery, or the stored job owner for publication. */
export async function adSkippingEligible(subject: string) {
  return isListenerId(subject) && subject === await adSkippingOwner()
}
