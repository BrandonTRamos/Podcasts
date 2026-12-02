import { Code, Function, Runtime } from 'aws-cdk-lib/aws-lambda'
import type { Construct } from 'constructs'

/** A Lambda function with an empty inline handler, for tests that synthesize a backend. Node 24 unless a runtime is given. */
export function lambda(scope: Construct, id: string, runtime: Runtime = Runtime.NODEJS_24_X) {
  return new Function(scope, id, { runtime, handler: 'index.handler', code: Code.fromInline('exports.handler = async () => {}') })
}
