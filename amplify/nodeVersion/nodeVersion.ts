import { AspectPriority, Aspects } from 'aws-cdk-lib'
import { CfnFunction } from 'aws-cdk-lib/aws-lambda'
import type { IConstruct } from 'constructs'

/**
 * The Node.js major version every backend function runs on. `.nvmrc` says the
 * same for the tooling, and a test holds the two equal (nodeVersion.test.ts).
 * To move to the next version, change both.
 */
export const BACKEND_NODE_VERSION = 24

/**
 * The backend's one rule for its functions' runtime, in place of a runtime on
 * each function definition (spec: "The backend's version is one rule over the
 * whole backend"). At synthesis, every Lambda function under `backendStack`
 * whose runtime is a Node.js older than `BACKEND_NODE_VERSION` is raised to
 * it: our functions, Amplify's own (such as its branch linker, fixed at Node
 * 22 inside Amplify), ones in nested stacks and ones made after this is
 * called. A function on that version or a newer one, or on another language,
 * is left as it is. Nothing is lowered.
 */
export function raiseNodeVersion(backendStack: IConstruct): void {
  Aspects.of(backendStack).add(
    {
      visit(node) {
        if (!(node instanceof CfnFunction)) return
        const version = Number(/^nodejs(\d+)\.x$/.exec(node.runtime ?? '')?.[1])
        if (version < BACKEND_NODE_VERSION) node.runtime = `nodejs${BACKEND_NODE_VERSION}.x`
      },
    },
    { priority: AspectPriority.MUTATING },
  )
}
