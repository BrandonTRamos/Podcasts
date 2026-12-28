/** All IDs are variables. The caller supplies its own fixed selection set.
 * A phone only needs list metadata. Feed refresh also compares private fields. */
export function episodeBatch(ids: readonly string[], fields: readonly string[]) {
  const args = ids.map((_, i) => `$id${i}: ID!`).join(', ')
  const selections = ids.map((_, i) => `row${i}: getEpisode(id: $id${i}) { ${fields.join(' ')} }`).join('\n')
  return {
    query: `query ReadEpisodes(${args}) { ${selections} }`,
    variables: Object.fromEntries(ids.map((id, i) => [`id${i}`, id])),
  }
}

/** Only an explicit null means absent. Never accept a partial or misordered answer. */
export function episodesInOrder<T extends { id: string }>(ids: readonly string[], data: Record<string, T | null>) {
  return ids.map((id, i) => {
    const record = data?.[`row${i}`]
    if (record === undefined || (record !== null && record.id !== id)) throw new Error('Incomplete episode lookup')
    return record
  })
}
