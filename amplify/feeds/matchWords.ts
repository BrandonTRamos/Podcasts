/**
 * How a search for episodes matches text: every word of the search must begin
 * a word of the text, in any order, so "rom emp" finds "The Roman Empire" and
 * "7" finds episode 7 and 70 but not 17. Case, accents and apostrophes are
 * ignored, so "cafe" finds "Café" and "obrien" finds "O’Brien". Shared by the
 * backend, which searches a whole feed, and the client, which filters the
 * episodes it has; kept free of imports so the client bundle takes nothing
 * else with it.
 */

/** Anything but a letter or a digit comes between words. */
const BETWEEN_WORDS = '[^\\p{L}\\p{N}]'

/** A test of whether a text matches the search, or null when the search has no words. */
export function wordMatcher(term: string): ((text: string) => boolean) | null {
  const words = searchWords(term)
  if (words.length === 0) return null
  // Letters and digits only, so nothing in a word needs escaping.
  const checks = words.map((word) => ({ word, pattern: new RegExp(`(?:^|${BETWEEN_WORDS})${word}`, 'u') }))
  return (text) => {
    const folded = fold(text)
    for (const { word, pattern } of checks) {
      if (!folded.includes(word) || !pattern.test(folded)) return false
    }
    return true
  }
}

/** Where a match lies in a text: from `start` up to, not including, `end`, in UTF-16 units of the text as given. */
export type WordMark = { start: number; end: number }

/** A text made ready for `wordFinder`: folded once, to be searched as often as wanted. */
export type FoldedText = {
  readonly folded: string
  /** Where each unit came from. Absent when the original offsets can be used. */
  readonly starts?: Uint32Array
  readonly ends?: Uint32Array
}

/**
 * The same test as `wordMatcher`, across several texts taken as one (a cue's
 * speaker and its words), that also says where each match lies in each text,
 * so it can be marked. Null when the search has no words; the function gives
 * null when the texts don't match, else each text's marks, in order, with
 * overlapping ones merged. A mark covers whole letters of the text as given,
 * accents included.
 */
export function wordFinder(term: string): ((texts: FoldedText[]) => WordMark[][] | null) | null {
  const words = searchWords(term)
  if (words.length === 0) return null
  // Starts of words only: after the start of the text, or after anything between words.
  const checks = words.map((word) => ({ word, pattern: new RegExp(`(?<=^|${BETWEEN_WORDS})${word}`, 'gu') }))
  return (texts) => {
    for (const { word, pattern } of checks) {
      let matched = false
      for (const { folded } of texts) {
        if (folded.includes(word) && folded.search(pattern) !== -1) {
          matched = true
          break
        }
      }
      if (!matched) return null
    }
    return texts.map(({ folded, starts, ends }) => {
      const spans: WordMark[] = []
      for (const { word, pattern } of checks) {
        if (!folded.includes(word)) continue
        for (const match of folded.matchAll(pattern)) {
          const end = match.index + match[0].length
          spans.push({ start: starts?.[match.index] ?? match.index, end: ends?.[end - 1] ?? end })
        }
      }
      return merged(spans)
    })
  }
}

function searchWords(term: string): string[] {
  const matches = fold(term).match(/[\p{L}\p{N}]+/gu)
  return matches ? [...new Set(matches)] : []
}

function merged(spans: WordMark[]): WordMark[] {
  if (spans.length < 2) return spans
  spans.sort((a, b) => a.start - b.start)
  const out: WordMark[] = []
  for (const span of spans) {
    const last = out.at(-1)
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end)
    else out.push(span)
  }
  return out
}

/**
 * A text folded as `fold` does, one character at a time, with where each unit
 * of it came from in the text given. A character's end takes in the accents
 * that follow it, so a mark never splits a letter from its accent.
 */
export function foldForSearch(text: string): FoldedText {
  // Most cues need neither a per-character normalization pass nor offset tables.
  if (!/['\u0080-\uffff]/.test(text)) return { folded: text.toLowerCase() }
  let folded = ''
  const starts: number[] = []
  const ends: number[] = []
  let at = 0
  for (const character of text) {
    const start = at
    at += character.length
    // Plain ASCII needs no normalizing, which is most of the work.
    const units = character < '\u0080' ? (character === "'" ? '' : character.toLowerCase()) : fold(character)
    if (units === '') {
      // An accent on its own: the letter before it takes it in.
      if (ends.length > 0 && /\p{M}/u.test(character)) {
        for (let i = ends.length - 1; i >= 0 && ends[i] === start; i--) ends[i] = at
      }
      continue
    }
    for (let i = 0; i < units.length; i++) {
      starts.push(start)
      ends.push(at)
    }
    folded += units
  }
  return { folded, starts: Uint32Array.from(starts), ends: Uint32Array.from(ends) }
}

const NON_ASCII = /[\u0080-\uffff]/

/**
 * Case, accents and apostrophes dropped. Gives the same text whether folded
 * whole or one character at a time (a final sigma is folded as any other), so
 * `foldForSearch` agrees with `wordMatcher`.
 */
function fold(text: string): string {
  if (!NON_ASCII.test(text)) {
    const lower = text.toLowerCase()
    return lower.includes("'") ? lower.replace(/'/g, '') : lower
  }
  const folded = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/['‘’]/g, '')
    .toLowerCase()
  return folded.includes('ς') ? folded.replace(/ς/g, 'σ') : folded
}
