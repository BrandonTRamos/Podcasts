import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { byModel, digest, models, requireThat, Stop, subject, type Item, type Model, type Store } from './library.ts'

type Target = {
  account: string; region: string; stack: string; pool: string; owner: string
  tables: Record<Model, { name: string; id: string }>
}
type Restored = Record<Model, {
  TableName: string; TableId: string; TableArn: string
  RestoreSummary: { SourceBackupArn: string; SourceTableArn: string; RestoreInProgress: boolean }
}>
type Call = <T>(service: string, operation: string, input: object) => T

function cli(directory: string, region: string, action: string): Call {
  const until = Date.parse(process.env.TINCAN_FENCED_UNTIL ?? '')
  requireThat(process.env.TINCAN_FENCED_ACTION === action && until <= Date.now() + 2 * 3600_000,
    'Explicit fenced action and short maintenance window required')
  return (service, operation, input) => {
    requireThat(Date.now() < until, 'Maintenance window ended')
    // No private rows or subject in process arguments, shell expansion, or failure output.
    const scratch = mkdtempSync(join(directory, 'request-'))
    try {
      const file = join(scratch, 'input.json')
      writeFileSync(file, JSON.stringify(input), { mode: 0o600 })
      const out = execFileSync('aws', [service, operation, '--region', region, '--output', 'json',
        '--no-cli-pager', '--no-paginate', '--cli-input-json', `file://${file}`], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, AWS_CLI_AUTO_PROMPT: 'off', AWS_IGNORE_CONFIGURED_ENDPOINT_URLS: 'true', AWS_MAX_ATTEMPTS: '1' },
      })
      return JSON.parse(out)
    } catch {
      throw new Stop(`AWS ${operation} failed; keep fenced and reconcile before retrying`)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}

function stackMembers(call: Call, root: string) {
  const members = new Set<string>()
  const stacks = [root]
  while (stacks.length) {
    const StackName = stacks.pop()
    let NextToken: string | undefined
    do {
      const page = call<{ StackResourceSummaries: { PhysicalResourceId: string; ResourceType: string; ResourceStatus: string }[]; NextToken?: string }>(
        'cloudformation', 'list-stack-resources', { StackName, NextToken })
      for (const resource of page.StackResourceSummaries) {
        if (!['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'IMPORT_COMPLETE'].includes(resource.ResourceStatus)) continue
        const key = resource.PhysicalResourceId
        if (resource.ResourceType === 'AWS::CloudFormation::Stack' && !members.has(key)) stacks.push(key)
        members.add(key)
      }
      NextToken = page.NextToken
    } while (NextToken)
  }
  return members
}

type User = { Enabled: boolean; UserStatus: string; Attributes: { Name: string; Value: string }[] }
function confirmOwner(call: Call, target: Target) {
  let PaginationToken: string | undefined
  let count = 0
  do {
    const page = call<{ Users: User[]; PaginationToken?: string }>('cognito-idp', 'list-users', {
      UserPoolId: target.pool, PaginationToken,
    })
    for (const user of page.Users) {
      const subs = user.Attributes.filter(field => field.Name === 'sub')
      requireThat(++count === 1 && user.Enabled && user.UserStatus === 'CONFIRMED' && subs.length === 1 &&
        subs[0].Value === target.owner, 'Ambiguous or unexpected pool membership')
    }
    PaginationToken = page.PaginationToken
  } while (PaginationToken)
  requireThat(count === 1, 'Original listener not found')
}

type Key = { AttributeName: string; KeyType: string }
type Table = {
  TableId: string; TableArn: string; TableStatus: string; KeySchema: Key[]
  AttributeDefinitions: { AttributeName: string; AttributeType: string }[]
  GlobalSecondaryIndexes?: { IndexStatus: string; IndexName: string; KeySchema: Key[]; Projection: { ProjectionType: string } }[]
  LocalSecondaryIndexes?: unknown[]
  RestoreSummary?: { SourceBackupArn: string; RestoreInProgress: boolean }
}

function indexesFor(table: Table, model: Model) {
  requireThat(table.TableStatus === 'ACTIVE' && table.KeySchema.length === 1 && table.KeySchema[0].AttributeName === 'id' &&
    table.KeySchema[0].KeyType === 'HASH' && !table.LocalSecondaryIndexes?.length &&
    table.AttributeDefinitions.some(key => key.AttributeName === 'id' && key.AttributeType === 'S'), 'Unexpected table schema or status')
  const indexes = (table.GlobalSecondaryIndexes ?? []).map(index => {
    requireThat(index.IndexStatus === 'ACTIVE' && index.Projection.ProjectionType === 'ALL', 'Unverified index status or projection')
    const keys = index.KeySchema.map(key => key.AttributeName)
    return { name: index.IndexName, keys }
  })
  if (model === 'Episode') requireThat(indexes.some(index => index.keys.join() === 'listing,publishedAt'), 'Missing Latest index')
  if (model === 'Podcast') requireThat(indexes.some(index => index.keys.join() === 'feedUrl'), 'Missing feed index')
  return indexes
}

// UpdateItem, never PutItem: no historical INSERT, no touching timestamps, no
// replacing unrelated attributes. Compare every prior field and both absent labels.
export function updateInput(TableName: string, model: Model, before: Item, after: Item) {
  const fields = model === 'Episode' ? ['owner', 'listing'] : ['owner']
  const keys = [...new Set([...fields, ...Object.keys(before)])]
  const names = Object.fromEntries(keys.map((key, i) => [`#k${i}`, key]))
  const values: Item = {}
  const conditions = keys.map((key, i) => {
    if (!Object.hasOwn(before, key)) return `attribute_not_exists(#k${i})`
    values[`:v${i}`] = before[key]
    return `#k${i} = :v${i}`
  })
  const set: string[] = []
  const remove: string[] = []
  fields.forEach((key, i) => {
    if (after[key]) {
      values[`:next${i}`] = after[key]
      set.push(`#k${i} = :next${i}`)
    } else remove.push(`#k${i}`)
  })
  const UpdateExpression = [set.length && `SET ${set.join(', ')}`, remove.length && `REMOVE ${remove.join(', ')}`].filter(Boolean).join(' ')
  return { TableName, Key: { id: before.id }, ConditionExpression: conditions.join(' AND '), UpdateExpression,
    ExpressionAttributeNames: names, ExpressionAttributeValues: values, ReturnValues: 'ALL_NEW' }
}

export function awsStore(directory: string, action: string): Store {
  const target: Target = JSON.parse(readFileSync(join(directory, 'target.json'), 'utf8'))
  subject(target.owner)
  requireThat(target.owner === process.env.TINCAN_LEGACY_SUB, 'Original listener not independently configured')
  const { account, region, pool, stack, tables } = target
  requireThat(/^\d{12}$/.test(account) && /^[a-z]{2}-[a-z]+-\d+$/.test(region) && pool.startsWith(`${region}_`) &&
    stack.startsWith(`arn:aws:cloudformation:${region}:${account}:stack/`) &&
    new Set(models.map(model => tables[model].name.slice(model.length))).size === 1, 'Incomplete target binding')
  const call = cli(directory, region, action)
  requireThat(call<{ Account: string }>('sts', 'get-caller-identity', {}).Account === account, 'Wrong AWS account')
  const members = stackMembers(call, stack)
  requireThat(members.has(pool), 'Pool not in stack')
  confirmOwner(call, target)
  const restored: Restored | undefined = action === 'check-restore'
    ? JSON.parse(readFileSync(join(directory, 'restored.json'), 'utf8')) : undefined
  requireThat(action !== 'check-restore' || restored, 'Missing restored table inventory')
  const names = byModel(model => restored ? restored[model].TableName : tables[model].name)
  const indexes = byModel(model => {
    const { name, id } = tables[model]
    const arn = `arn:aws:dynamodb:${region}:${account}:table/${name}`
    requireThat(name.startsWith(`${model}-`) && (members.has(name) || members.has(arn)), 'Table not bound to model and stack')
    const describe = (TableName: string) => call<{ Table: Table }>('dynamodb', 'describe-table', { TableName }).Table
    const table = describe(name)
    requireThat(table.TableId === id && table.TableArn === arn, 'Table identity changed')
    const source = indexesFor(table, model)
    if (!restored) return source
    const copy = describe(names[model])
    // DynamoDB drops RestoreSummary when a restore completes. Bind the service's creation
    // response to the active table by immutable ID, not its reusable name.
    const receipt = restored[model]
    const backupArn = receipt.RestoreSummary?.SourceBackupArn
    requireThat(receipt.RestoreSummary?.RestoreInProgress === true && receipt.RestoreSummary.SourceTableArn === arn &&
      backupArn?.startsWith(`${arn}/backup/`) && receipt.TableId && receipt.TableId === copy.TableId &&
      copy.TableId !== id && receipt.TableArn === copy.TableArn &&
      copy.TableArn === `arn:aws:dynamodb:${region}:${account}:table/${receipt.TableName}` &&
      (!copy.RestoreSummary || (!copy.RestoreSummary.RestoreInProgress && copy.RestoreSummary.SourceBackupArn === backupArn)),
      'Wrong or incomplete restore')
    const backup = call<{ BackupDescription: {
      SourceTableDetails: { TableId: string }; BackupDetails: { BackupArn: string; BackupStatus: string }
    } }>('dynamodb', 'describe-backup', { BackupArn: backupArn }).BackupDescription
    requireThat(backup.SourceTableDetails.TableId === id && backup.BackupDetails.BackupArn === backupArn &&
      backup.BackupDetails.BackupStatus === 'AVAILABLE', 'Wrong or unavailable backup')
    const replica = indexesFor(copy, model)
    requireThat(digest(source.map(digest).sort()) === digest(replica.map(digest).sort()), 'Restored indexes differ')
    return replica
  })
  const ttl = call<{ TimeToLiveDescription: { TimeToLiveStatus: string; AttributeName: string } }>('dynamodb',
    'describe-time-to-live', { TableName: tables.SubscribeRequest.name }).TimeToLiveDescription
  requireThat(ttl.TimeToLiveStatus === 'ENABLED' && ttl.AttributeName === 'expiresAt', 'Wrong request TTL')
  return {
    source: digest(target), owner: target.owner, indexes,
    scan: (model, cursor, index) => call('dynamodb', 'scan', { TableName: names[model], ConsistentRead: !index,
      ExclusiveStartKey: cursor, IndexName: index?.name, Limit: 100 }),
    update(model, before, after) {
      requireThat(!restored && (action === 'apply' || action === 'rollback'), 'Read-only mode')
      const { Attributes } = call<{ Attributes: Item }>('dynamodb', 'update-item', updateInput(names[model], model, before, after))
      requireThat(digest(Attributes) === digest(after), 'Unexpected written image; keep fenced')
    },
  }
}
