/** Administrator CLI only. See docs/library-migration.md before taking inventory. */
import { readFileSync, writeFileSync } from 'node:fs'
import { CloudFormation, paginateListStackResources, type StackResourceSummary } from '@aws-sdk/client-cloudformation'
import { CognitoIdentityProvider } from '@aws-sdk/client-cognito-identity-provider'
import { DynamoDB, paginateScan, type TransactWriteItem } from '@aws-sdk/client-dynamodb'
import { STS } from '@aws-sdk/client-sts'
import { Lambda } from '@aws-sdk/client-lambda'
import { marshall, unmarshall } from '@aws-sdk/util-dynamodb'
import { hash, inventory, migrate, models, type Row, type Target } from './library'

let stage = 'arguments'
function requireMatch(condition: unknown): asserts condition {
  if (!condition) throw new Error('Unverified target or inventory')
}

async function resources(cf: CloudFormation, StackName: string): Promise<StackResourceSummary[]> {
  const rows = []
  for await (const page of paginateListStackResources({ client: cf }, { StackName })) {
    for (const resource of page.StackResourceSummaries ?? []) {
      if (resource.ResourceStatus === 'DELETE_COMPLETE') continue
      if (resource.ResourceType === 'AWS::CloudFormation::Stack') {
        requireMatch(resource.PhysicalResourceId)
        rows.push(...await resources(cf, resource.PhysicalResourceId))
      } else rows.push(resource)
    }
  }
  return rows
}

async function connect(target: Target, upgrading: boolean) {
  stage = 'account and root stack'
  const { region, account, stack, pool, client, api, email, subject } = target
  requireMatch(region === 'us-east-1' && stack.startsWith('arn:aws:cloudformation:' + region + ':' + account + ':stack/amplify-'))
  const options = { region }
  requireMatch((await new STS(options).getCallerIdentity({})).Account === account)
  const cf = new CloudFormation(options)
  const [root] = (await cf.describeStacks({ StackName: stack })).Stacks ?? []
  requireMatch(root?.StackId === stack && !root.ParentId && ['CREATE_COMPLETE', 'UPDATE_COMPLETE'].includes(root.StackStatus ?? ''))
  const all = await resources(cf, stack)
  function one(type: string, logical?: RegExp) {
    const matching = all.filter((s) => s.ResourceType === type && (!logical || logical.test(s.LogicalResourceId!)))
    requireMatch(matching.length === 1 && matching[0].PhysicalResourceId)
    return matching[0].PhysicalResourceId
  }

  stage = 'pool, client and API'
  requireMatch(one('AWS::Cognito::UserPool') === pool && one('AWS::Cognito::UserPoolClient') === client &&
    one('AWS::AppSync::GraphQLApi') === 'arn:aws:appsync:' + region + ':' + account + ':apis/' + api)
  const cognito = new CognitoIdentityProvider(options)
  await cognito.describeUserPoolClient({ UserPoolId: pool, ClientId: client })
  stage = 'original listener'
  const user = await cognito.adminGetUser({ UserPoolId: pool, Username: email })
  const attribute = (name: string) => user.UserAttributes?.find((field) => field.Name === name)?.Value
  requireMatch(attribute('email') === email && attribute('sub') === subject)
  const identity = { ...target, enabled: user.Enabled === true, confirmed: user.UserStatus === 'CONFIRMED',
    emailVerified: attribute('email_verified') === 'true' }
  inventory(identity, [])

  stage = 'physical tables'
  const db = new DynamoDB(options)
  const tables: Record<string, string> = {}
  const ids: Record<string, string> = {}
  for (const model of upgrading ? [...models, 'LibraryUpgrade'] : models) {
    const TableName = one('Custom::AmplifyDynamoDBTable', new RegExp('^' + model + 'Table$'))
    requireMatch(TableName.startsWith(model + '-' + api + '-'))
    const { Table } = await db.describeTable({ TableName })
    requireMatch(Table?.TableStatus === 'ACTIVE' && Table.TableId)
    tables[model] = TableName
    if (model !== 'LibraryUpgrade') ids[model] = Table.TableId
  }
  async function scan() {
    stage = 'consistent scan'
    const rows: Row[] = []
    for (const model of models) {
      for await (const page of paginateScan({ client: db }, { TableName: tables[model], ConsistentRead: true })) {
        for (const item of page.Items ?? []) {
          requireMatch(item.id?.S && !item.model)
          rows.push({ ...unmarshall(item), id: item.id.S, model })
        }
      }
    }
    return rows
  }
  return { db, identity, tables, ids, scan, ingest: one('AWS::Lambda::Function', /^ingestfeedlambda[A-F0-9]+$/) }
}

type Plan = { start: ReturnType<typeof inventory>; ids: Record<string, string> }

type VerifiedBackend = Awaited<ReturnType<typeof connect>>

/** The receipt locks even an interrupted migration to one account and inventory.
 * After completion only an exact, already assigned pending request can resume.
 * A rerun cannot resurrect removed private records. */
async function apply(backend: VerifiedBackend, plan: Plan, result: ReturnType<typeof migrate>) {
  const { db, tables, identity: { subject, region } } = backend
  const TableName = tables.LibraryUpgrade
  const Key = marshall({ id: 'legacy-v1' })
  const fingerprint = hash(plan)
  stage = 'migration receipt'
  const { Item } = await db.getItem({ TableName, Key, ConsistentRead: true })
  if (Item) {
    requireMatch(Item.listenerId?.S === subject && Item.fingerprint?.S === fingerprint)
    if (Item.ready?.BOOL) {
      requireMatch(!result.writes.length)
      if (!result.requeue.length) return
    } else requireMatch(Item.ready?.BOOL === false)
  } else {
    const now = new Date().toISOString()
    await db.putItem({ TableName, ConditionExpression: 'attribute_not_exists(id)',
      Item: marshall({ id: 'legacy-v1', listenerId: subject, fingerprint, ready: false,
        createdAt: now, updatedAt: now, __typename: 'LibraryUpgrade' }) })
  }

  for (const { before, after } of result.writes) {
    stage = 'conditional ' + before.model + ' assignment'
    await assign(backend, before, after)
  }

  // The normal stream mapping observes INSERT only. Invoke it synchronously
  // with the original key. The handler re-reads status and owner on each retry.
  const lambda = new Lambda({ region })
  for (const id of result.requeue) {
    stage = 'pending request'
    const response = await lambda.invoke({ FunctionName: backend.ingest,
      Payload: Buffer.from(JSON.stringify({ Records: [{ eventName: 'INSERT', dynamodb: { Keys: { id: { S: id } } } }] })) })
    requireMatch(response.StatusCode === 200 && !response.FunctionError)
  }

  const checked = migrate(plan.start, backend.identity, await backend.scan())
  console.log(checked.report)
  stage = 'post-migration verification'
  requireMatch(!checked.writes.length && !checked.requeue.length)
  if (Item?.ready?.BOOL) return
  await db.updateItem({ TableName, Key,
    UpdateExpression: 'SET ready = :yes, updatedAt = :now',
    ConditionExpression: 'listenerId = :owner AND fingerprint = :plan AND ready = :no',
    ExpressionAttributeValues: marshall({ ':owner': subject, ':plan': fingerprint, ':no': false, ':yes': true,
      ':now': new Date().toISOString() }) })
}

async function assign({ db, tables, identity: { subject } }: VerifiedBackend, before: Row, after: Row) {
  const { model, ...source } = before
  const names: Record<string, string> = {}
  const values: Record<string, unknown> = {}
  const checks = ['attribute_not_exists(listenerId)']
  // AppSync supplies updatedAt on every old-client write. Check the whole
  // observed record too, including keys and device change times.
  for (const [field, value] of Object.entries(source)) {
    const n = checks.length
    names['#f' + n] = field
    values[':v' + n] = value
    checks.push('#f' + n + ' = :v' + n)
  }
  for (const field of ['updatedAt', 'podcastId', 'categoryId', 'listing', 'bookId', 'changedAt']) {
    if (!(field in source)) checks.push('attribute_not_exists(' + field + ')')
  }
  const original = { TableName: tables[model], Key: marshall({ id: before.id }),
    ConditionExpression: checks.join(' AND '), ExpressionAttributeNames: names, ExpressionAttributeValues: marshall(values) }
  if (model === 'BookState') {
    await db.transactWriteItems({ TransactItems: [
      { ConditionCheck: original },
      { Put: { TableName: tables.BookState, ConditionExpression: 'attribute_not_exists(id)',
        Item: marshall({ ...source, id: after.id, listenerId: subject, bookId: before.id }) } },
    ] })
    return
  }
  const items: TransactWriteItem[] = [{ Update: { ...original,
    UpdateExpression: 'SET listenerId = :owner' + (model === 'Episode' ? ', listing = :owner' : ''),
    ExpressionAttributeValues: { ...original.ExpressionAttributeValues, ':owner': { S: subject } } } }]
  if (before.podcastId) items.push({ ConditionCheck: { TableName: tables.Podcast,
    Key: marshall({ id: before.podcastId }), ConditionExpression: 'listenerId = :owner',
    ExpressionAttributeValues: marshall({ ':owner': subject }) } })
  if (model === 'EpisodeState') items.push({ ConditionCheck: { TableName: tables.Episode,
    Key: marshall({ id: before.id }), ConditionExpression: 'listenerId = :owner AND podcastId = :podcast',
    ExpressionAttributeValues: marshall({ ':owner': subject, ':podcast': before.podcastId }) } })
  await db.transactWriteItems({ TransactItems: items })
}

async function run() {
  const [command, targetPath, planPath] = process.argv.slice(2)
  requireMatch(['inventory', 'check', 'apply'].includes(command) && planPath)
  const target: Target = JSON.parse(readFileSync(targetPath, 'utf8'))
  const backend = await connect(target, command !== 'inventory')
  const rows = await backend.scan()
  if (command === 'inventory') {
    const start = inventory(backend.identity, rows)
    stage = 'private inventory file'
    writeFileSync(planPath, JSON.stringify({ start, ids: backend.ids } satisfies Plan), { flag: 'wx', mode: 0o600 })
    console.log(migrate(start, backend.identity, rows).report)
    return
  }
  stage = 'inventory and resource continuity'
  const plan: Plan = JSON.parse(readFileSync(planPath, 'utf8'))
  requireMatch(hash(plan.ids) === hash(backend.ids))
  const result = migrate(plan.start, backend.identity, rows)
  console.log(result.report)
  if (command === 'apply') await apply(backend, plan, result)
}

run().catch(() => {
  // SDK errors can quote private data. Emit only the fixed step.
  console.error('Migration stopped during ' + stage + '. Check access and inputs before retrying.')
  process.exitCode = 1
})
