import { CfnFunctionConfiguration, type CfnResolver, type CfnDataSource, type LambdaDataSource } from 'aws-cdk-lib/aws-appsync'

interface Resources {
  cfnResolvers: Record<string, CfnResolver>
  cfnDataSources: Record<string, CfnDataSource>
}

const signedIn = `#if($util.authType() != "User Pool Authorization" || $util.isNullOrBlank($ctx.identity.sub))
  $util.unauthorized()
#end`

// Returning null for both foreign and absent keys avoids a direct-get oracle.
const item = `#if($ctx.error)
  $util.error("Library unavailable")
#end
#if($ctx.result.owner == $ctx.identity.sub)
  $util.toJson($ctx.result)
#else
  null
#end`

// An owner filter on a table scan would still expose other listeners' pages.
const list = `#set($request = {
  "version":"2018-05-29", "operation":"Query", "index":"byOwner",
  "query":{"expression":"#owner = :me", "expressionNames":{"#owner":"owner"},
    "expressionValues":{":me":$util.dynamodb.toDynamoDB($ctx.identity.sub)}},
  "limit":$util.defaultIfNull($ctx.args.limit, 100)
})
#if($ctx.args.nextToken)
  $util.qr($request.put("nextToken", $ctx.args.nextToken))
#end
#if($ctx.args.filter)
  $util.qr($request.put("filter", $util.parseJson($util.transform.toDynamoDBFilterExpression($ctx.args.filter))))
#end
$util.toJson($request)`

// Only the backend roles granted these specific mutation fields may supply
// the signed owner header. Identity-pool roles must never use this path.
const mutation = `#if($util.authType() != "IAM Authorization" || !$util.isNullOrBlank($ctx.identity.cognitoIdentityId))
  $util.unauthorized()
#end
{"version":"2018-05-29","operation":"Invoke","payload":{
  "field":$util.toJson($ctx.info.fieldName), "input":$util.toJson($ctx.args.input),
  "owner":$util.toJson($ctx.request.headers.get("x-tincan-owner")),
  "attempt":$util.toJson($ctx.request.headers.get("x-tincan-attempt"))
}}`

const result = `#if($ctx.error)
  $util.error("Library operation unavailable")
#end
$util.toJson($ctx.result)`

function unit(resolver: CfnResolver, source: string, request: string, response: string) {
  resolver.kind = 'UNIT'
  resolver.pipelineConfig = undefined
  resolver.dataSourceName = source
  resolver.requestMappingTemplateS3Location = undefined
  resolver.responseMappingTemplateS3Location = undefined
  resolver.requestMappingTemplate = request
  resolver.responseMappingTemplate = response
}

// A deployed mapping template can remain cached after the configured owner changes.
// Check the same live Lambda as legacyOwner before every book read and subscription.
function guardBooks(resolvers: Resources['cfnResolvers'], library: LambdaDataSource) {
  const get = resolvers['Query.getBookState']
  const gate = new CfnFunctionConfiguration(get, 'Entitlement', {
    apiId: get.apiId, name: 'BookEntitlement', dataSourceName: library.name, functionVersion: '2018-05-29',
    requestMappingTemplate: `{"version":"2018-05-29","operation":"Invoke","payload":{
      "fieldName":"legacyOwner","arguments":{},"identity":$util.toJson($ctx.identity)}}`,
    responseMappingTemplate: `#if($ctx.error || $ctx.result != true) $util.unauthorized() #end
      {}`,
  })
  gate.node.addDependency(library)
  for (const resolver of [get, resolvers['Query.listBookStates']]) {
    const read = new CfnFunctionConfiguration(resolver, 'Read', {
      apiId: resolver.apiId, name: resolver.fieldName, functionVersion: '2018-05-29',
      dataSourceName: resolver.dataSourceName!, requestMappingTemplate: resolver.requestMappingTemplate,
      responseMappingTemplate: resolver.responseMappingTemplate,
    })
    resolver.kind = 'PIPELINE'
    resolver.pipelineConfig = { functions: [gate.attrFunctionId, read.attrFunctionId] }
    resolver.dataSourceName = undefined
    resolver.requestMappingTemplate = `${signedIn}\n{}`
    resolver.responseMappingTemplate = '$util.toJson($ctx.prev.result)'
  }
  for (const action of ['Create', 'Update', 'Delete']) {
    const resolver = resolvers[`Subscription.on${action}BookState`]
    const pipeline = resolver.pipelineConfig
    if (!pipeline || !('functions' in pipeline) || !pipeline.functions?.length) throw new Error('Missing book subscription authorization')
    resolver.pipelineConfig = { functions: [gate.attrFunctionId, ...pipeline.functions] }
  }
}

export function secureModels({ cfnResolvers: resolvers, cfnDataSources }: Resources, writer: LambdaDataSource, library: LambdaDataSource) {
  for (const name of ['Podcast', 'Episode', 'EpisodeState', 'Category', 'BookState', 'SubscribeRequest']) {
    const source = cfnDataSources[`${name}Table`].attrName
    unit(resolvers[`Query.get${name}`], source, `${signedIn}
      {"version":"2018-05-29", "operation":"GetItem", "consistentRead":true, "key":{"id":$util.dynamodb.toDynamoDBJson($ctx.args.id)}}`, item)
    unit(resolvers[`Query.list${name === 'Category' ? 'Categories' : name + 's'}`], source, `${signedIn}\n${list}`, result)
    for (const action of ['Create', 'Update', 'Delete']) {
      const resolver = resolvers[`Mutation.${action.toLowerCase()}${name}`]
      unit(resolver, writer.name, mutation, result)
      resolver.node.addDependency(writer)
      const subscription = resolvers[`Subscription.on${action}${name}`]
      subscription.requestMappingTemplate = `${signedIn}\n${subscription.requestMappingTemplate}`
    }
  }
  guardBooks(resolvers, library)
  const latest = resolvers['Query.listEpisodesByDate']
  latest.requestMappingTemplate = `${signedIn}
    #if($ctx.args.listing != $ctx.identity.sub) $util.unauthorized() #end
    ${latest.requestMappingTemplate}`
}
