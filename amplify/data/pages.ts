export type GraphQLErrors = readonly { errorType?: string; message: string }[]

export interface Page<T> {
  data: T[]
  errors?: GraphQLErrors
  nextToken?: string | null
}

/** A filter applies after each page is read. Even an empty page can have a successor. */
export async function listAll<T, R>(
  fetchPage: (nextToken: string | null) => Promise<Page<T>>,
  convert: (item: T) => R,
  check: (errors?: GraphQLErrors) => void,
): Promise<R[]> {
  const records: R[] = []
  let nextToken: string | null = null
  do {
    const page = await fetchPage(nextToken)
    check(page.errors)
    for (const item of page.data) records.push(convert(item))
    nextToken = page.nextToken ?? null
  } while (nextToken)
  return records
}
