import { parseAst, type ESTree } from 'vite'

/** `amplify_outputs.json`: which backend the app talks to. Public: every visitor to the site is served it. */
export interface Outputs {
  auth: { user_pool_id: string; [key: string]: unknown }
  data: { url: string; model_introspection: object; [key: string]: unknown }
  [key: string]: unknown
}

/**
 * The backend's configuration (`amplify_outputs.json`), read back out of a
 * script that was built with it. The script is parsed and never run: only
 * literal values, the variables holding them and `JSON.parse` of a literal
 * are followed. Throws if it holds none.
 */
export function outputsIn(script: string): Outputs {
  const variables = new Map<string, ESTree.Expression>()
  for (const statement of parseAst(script).body) {
    if (statement.type !== 'VariableDeclaration') continue
    for (const { id, init } of statement.declarations) {
      if (id.type === 'Identifier' && init) variables.set(id.name, init)
    }
  }
  for (const value of variables.values()) {
    if (value.type !== 'ObjectExpression') continue
    const keys = value.properties.map((property) => (property.type === 'Property' ? keyOf(property) : null))
    if (!keys.includes('auth') || !keys.includes('data')) continue
    try {
      const found = read(value, variables)
      if (isOutputs(found)) return found
    } catch (error) {
      if (!(error instanceof NotLiteral)) throw error
    }
  }
  throw new Error('No backend configuration (amplify_outputs.json) found in the script')
}

export function isOutputs(value: unknown): value is Outputs {
  const { auth, data } = (value ?? {}) as { auth?: Partial<Outputs['auth']>; data?: Partial<Outputs['data']> }
  return !!auth?.user_pool_id && !!data?.url && !!data.model_introspection
}

class NotLiteral extends Error {}

function read(node: ESTree.Node, variables: Map<string, ESTree.Expression>, depth = 0): unknown {
  if (depth > 50) throw new NotLiteral('nested too deep, or a variable that refers to itself')
  const readNext = (next: ESTree.Node) => read(next, variables, depth + 1)
  switch (node.type) {
    case 'Literal':
      return node.value
    case 'TemplateLiteral':
      if (node.expressions.length === 0) return node.quasis[0].value.cooked
      break
    case 'UnaryExpression': {
      // `!0` and `!1` are how a minifier writes true and false.
      const argument = readNext(node.argument)
      if (node.operator === '!') return !argument
      if (node.operator === '-' && typeof argument === 'number') return -argument
      break
    }
    case 'ArrayExpression':
      return node.elements.map((element) => {
        if (!element) throw new NotLiteral('an array with a gap')
        return readNext(element)
      })
    case 'ObjectExpression':
      return Object.fromEntries(
        node.properties.map((property) => {
          const key = property.type === 'Property' ? keyOf(property) : null
          if (property.type !== 'Property' || key === null) throw new NotLiteral('a computed or spread property')
          return [key, readNext(property.value)]
        }),
      )
    case 'Identifier': {
      const value = variables.get(node.name)
      if (value) return readNext(value)
      break
    }
    case 'CallExpression': {
      const { callee, arguments: args } = node
      const isJsonParse =
        callee.type === 'MemberExpression' &&
        callee.object.type === 'Identifier' &&
        callee.object.name === 'JSON' &&
        callee.property.type === 'Identifier' &&
        callee.property.name === 'parse'
      const text = isJsonParse && args.length === 1 ? readNext(args[0]) : null
      if (typeof text === 'string') return JSON.parse(text)
      break
    }
  }
  throw new NotLiteral(node.type)
}

function keyOf({ key, computed }: ESTree.ObjectProperty): string | null {
  if (computed) return null
  if (key.type === 'Identifier') return key.name
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : null
}
