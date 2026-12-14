import type { GraphQLErrors } from './pages'

export function conditionFailed(error: GraphQLErrors[number]) {
  return error.errorType?.includes('ConditionalCheckFailed') ?? false
}

/** ADR 1. A competing first save can win between update and create.
 * Retry the conditional update once. Each caller verifies its own winner. */
export async function saveByDeviceTime<T>(
  update: () => Promise<T | null>,
  create: () => Promise<T | null>,
  readWinner: () => Promise<T>,
): Promise<T> {
  return (await update()) ?? (await create()) ?? (await update()) ?? readWinner()
}
