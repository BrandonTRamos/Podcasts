import { isObject } from '../feeds/isObject'

/** A stretch of a transcript, as the client is given it. */
export interface Cue {
  /** Seconds from the start; null when the file gives no time, or a bad one. */
  startSeconds: number | null
  /** Who speaks it, when the file names them. */
  speaker?: string
  /** Plain text: nothing in it is markup. */
  text: string
}

/** A passage as a format reads it from the file, before passages are joined into cues. */
export type Passage = Cue

/**
 * The cues in a transcript file, in its order. Passages with no text are
 * dropped, so a file that holds none, or is plainly not a transcript, has no
 * cues.
 */
export function readTranscript(file: string): Cue[] {
  const webVtt = readWebVtt(file)
  if (webVtt !== null) return cuesOf(webVtt, true)
  const json = readJson(file)
  if (json !== null) return cuesOf(json, true)
  const markup = readMarkupPage(file)
  if (markup !== null) return cuesOf(markup, false)
  // Scan blocks once and share them between SRT detection and plain-text fallback.
  const withoutBom = file.charCodeAt(0) === 0xfeff ? file.slice(1) : file
  const blocks = blocksOf(withoutBom)
  const srt = readSrtBlocks(blocks)
  if (srt !== null) return cuesOf(srt, true)
  return cuesOf(readPlainTextBlocks(blocks), false)
}

function cuesOf(passages: Passage[], join: boolean): Cue[] {
  const withText: Passage[] = []
  for (const passage of passages) {
    const text = collapseSpaces(passage.text)
    if (text) withText.push({ ...passage, text })
  }
  return join ? joined(withText) : withText
}

/** A cue ends at the first sentence end once it is this long, in characters... */
export const CUE_SENTENCES_AFTER = 200
/** ...and goes no longer than this, unless one passage is longer by itself. */
export const CUE_LONGEST = 500

const SENTENCE_END = /[.!?…]["'”’)\]]*$/

/**
 * Passages that follow one another from one speaker joined into cues of a
 * few sentences, each taking the first one's start. A cue ends where the
 * speaker changes, at the first sentence end once it is `CUE_SENTENCES_AFTER`
 * long, and before it would pass `CUE_LONGEST`. A timed passage doesn't join a
 * cue with no time, so a bad time loses no good one after it.
 */
function joined(passages: Passage[]): Cue[] {
  const cues: Cue[] = []
  let cue: Cue | null = null
  for (const passage of passages) {
    if (
      cue &&
      (cue.speaker !== passage.speaker ||
        (cue.startSeconds === null && passage.startSeconds !== null) ||
        cue.text.length + 1 + passage.text.length > CUE_LONGEST)
    ) {
      cues.push(cue)
      cue = null
    }
    if (cue) cue.text += ` ${passage.text}`
    else cue = { ...passage }
    if (cue.text.length >= CUE_SENTENCES_AFTER && SENTENCE_END.test(passage.text)) {
      cues.push(cue)
      cue = null
    }
  }
  if (cue) cues.push(cue)
  return cues
}

/** Runs of spaces, tabs and line breaks as one space. Others, such as no-break spaces, are kept. */
function collapseSpaces(text: string): string {
  return text.replace(/[ \t\n\r\f]+/g, ' ').trim()
}

const WEBVTT_HEADER = /^\uFEFF?WEBVTT(?:[ \t\n\r]|$)/

/** A block that isn't a cue: a comment, a style sheet, or a region's definition. */
const WEBVTT_NOT_A_CUE = /^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/

/**
 * A tag: a voice (`<v Ann>`, `<v.loud Ann>`) gives its annotation, the
 * speaker. Every other tag goes, inline timestamps among them. A tag ends at
 * the next `<` too, so a run of unclosed ones is passed over in one go.
 */
const WEBVTT_TAG = /<(?:v(?:\.[^\s<>]*)?[ \t\n]([^<>]*)|[^<>]*)>/g

/**
 * WebVTT: each cue's start and text. A voice tag gives who speaks what
 * follows it; a cue without one is spoken by whoever spoke last, as files
 * that tag only a change of speaker mean. Tags are removed, and character
 * references read as characters, after, so markup they spell out is text.
 */
function readWebVtt(file: string): Passage[] | null {
  if (!WEBVTT_HEADER.test(file)) return null
  const passages: Passage[] = []
  let speaker: string | undefined
  // The first block is the header.
  for (const lines of blocksOf(file).slice(1)) {
    if (WEBVTT_NOT_A_CUE.test(lines[0])) continue
    const timing = lines.findIndex((line) => line.includes('-->'))
    if (timing < 0) continue
    const startSeconds = webVttSeconds(lines[timing])
    const payload = lines.slice(timing + 1).join('\n')
    let text = ''
    let last = 0
    const flush = () => {
      passages.push({ startSeconds, ...(speaker ? { speaker } : {}), text: decodeCharacterReferences(text) })
      text = ''
    }
    for (const tag of payload.matchAll(WEBVTT_TAG)) {
      text += payload.slice(last, tag.index)
      last = tag.index + tag[0].length
      if (tag[1] === undefined) continue
      if (text.trim()) flush()
      speaker = collapseSpaces(decodeCharacterReferences(tag[1])) || undefined
    }
    text += payload.slice(last)
    flush()
  }
  return passages
}

/** The file's blocks, each its lines: blocks are separated by blank lines. */
function blocksOf(file: string): string[][] {
  // Scan line boundaries directly without allocating empty lines or a full split array.
  const blocks: string[][] = []
  let block: string[] = []
  const len = file.length
  let start = 0
  while (start <= len) {
    let end = start
    while (end < len) {
      const code = file.charCodeAt(end)
      if (code === 10 || code === 13) break
      end++
    }
    if (end > start) {
      const line = file.slice(start, end)
      if (line.trim()) {
        block.push(line)
      } else if (block.length > 0) {
        blocks.push(block)
        block = []
      }
    } else if (block.length > 0) {
      blocks.push(block)
      block = []
    }
    if (end >= len) break
    start = file.charCodeAt(end) === 13 && file.charCodeAt(end + 1) === 10 ? end + 2 : end + 1
  }
  if (block.length > 0) blocks.push(block)
  return blocks
}

/** A WebVTT timing line's start, as seconds: `hh:mm:ss.ttt` or `mm:ss.ttt`. */
function webVttSeconds(timing: string): number | null {
  const match = /^\s*(?:(\d+):)?([0-5]\d):([0-5]\d)\.(\d{3})(?=[ \t]|-->)/.exec(timing)
  if (!match) return null
  const [, hours = '0', minutes, seconds, thousandths] = match
  return clockSeconds(hours, minutes, seconds, thousandths)
}

/**
 * A clock time's seconds, from its digits. In whole thousandths first, so
 * that 1.360 is 1.36 and not 1.3599999999999999.
 */
function clockSeconds(hours: string, minutes: string, seconds: string, thousandths: string): number {
  return (((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(thousandths)) / 1000
}

/**
 * An SRT timing line, from which its start is taken. Lenient as writers are:
 * any number of hours, and a full stop for the comma.
 */
const SRT_TIMING = /^\s*(\d+):(\d{1,2}):(\d{1,2})[,.](\d{1,3})\s*-->/

/** A tag, such as `<i>` or `<font color="red">`; one ends at the next `<` too. */
const SRT_TAG = /<[^<>]*>/g
/** A positioning code some writers add, such as `{\an8}`. */
const SRT_POSITION = /\{\\[^{}]*\}/g

/**
 * SRT: each block's start and text, with its formatting tags removed. A
 * block is its number, its timing line, then its text; the number is often
 * missing. A file is SRT when a block starts with a timing line, by its
 * first line or its second. Text in a block with no timing line goes on the
 * passage before it, as a blank line in a cue's text makes such a block.
 */
function readSrtBlocks(blocks: string[][]): Passage[] | null {
  const passages: Passage[] = []
  let foundTiming = false
  for (const lines of blocks) {
    let timing = -1
    let match = SRT_TIMING.exec(lines[0])
    if (match) {
      timing = 0
    } else if (lines.length > 1) {
      match = SRT_TIMING.exec(lines[1])
      if (match) timing = 1
    }
    if (timing >= 0 && match) {
      foundTiming = true
      const text = lines.slice(timing + 1).join('\n').replace(SRT_TAG, '').replace(SRT_POSITION, '')
      passages.push({ startSeconds: srtSecondsFromMatch(match), text })
    } else if (passages.length > 0) {
      const text = lines.join('\n').replace(SRT_TAG, '').replace(SRT_POSITION, '')
      passages[passages.length - 1].text += `\n${text}`
    }
  }
  return foundTiming ? passages : null
}

/** An SRT timing match's start, as seconds. */
function srtSecondsFromMatch(match: RegExpExecArray): number | null {
  const [, hours, minutes, seconds, fraction] = match
  if (Number(minutes) > 59 || Number(seconds) > 59) return null
  return clockSeconds(hours, minutes, seconds, fraction.padEnd(3, '0'))
}

/** The start of a web page or an XML document, such as a server's error page. */
const MARKUP_PAGE = /^\uFEFF?\s*<(?:!doctype\s+html|html[\s>]|\?xml[\s?])/i

/**
 * A web page or XML document: plainly not a transcript, as when a server
 * sends its error page in place of a missing file. It has no passages, so it
 * is never shown as text.
 */
function readMarkupPage(file: string): Passage[] | null {
  return MARKUP_PAGE.test(file) ? [] : null
}

/** Plain text: one passage for each paragraph, with no time and no speaker. */
function readPlainTextBlocks(blocks: string[][]): Passage[] {
  return blocks.map((lines) => ({ startSeconds: null, text: lines.join('\n') }))
}

const LOOKS_LIKE_JSON = /^[ \t\r\n]*[{[]/

/**
 * The Podcasting 2.0 JSON transcript format: an object whose `segments` are
 * each a `startTime` in seconds, a `speaker` and a `body`. The body is plain
 * text, taken as it is. Any other object or list is plainly not a transcript,
 * and has no passages.
 */
function readJson(file: string): Passage[] | null {
  if (!LOOKS_LIKE_JSON.test(file)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(file)
  } catch {
    return null
  }
  if (Array.isArray(parsed)) return []
  if (!isObject(parsed)) return null
  if (!Array.isArray(parsed.segments)) return []
  const passages: Passage[] = []
  for (const segment of parsed.segments) {
    if (!isObject(segment)) continue
    const text = typeof segment.body === 'string' ? segment.body.trim() : ''
    if (!text) continue
    const speaker = typeof segment.speaker === 'string' ? segment.speaker.trim() : ''
    passages.push({
      startSeconds: seconds(segment.startTime),
      ...(speaker ? { speaker } : {}),
      text,
    })
  }
  return passages
}

/** A number of seconds, zero or more, or a number written as such in a string, as some hosts write them. */
function seconds(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(value) ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 ? number : null
}

/** Named references beyond `&amp;`, `&lt;` and `&gt;` that captions use. Others are left as written. */
const NAMED_REFERENCES = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  eacute: 'é', egrave: 'è', aacute: 'á', agrave: 'à', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  ouml: 'ö', auml: 'ä', ccedil: 'ç', szlig: 'ß', deg: '°', euro: '€', pound: '£', times: '×', middot: '·', bull: '•',
}))

/** `&amp;`, `&#169;`, `&#xA9;` and the like as the characters they stand for. */
function decodeCharacterReferences(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]*));/g, (reference, decimal, hex, name) => {
    if (name !== undefined) return NAMED_REFERENCES.get(name) ?? reference
    const codePoint = decimal !== undefined ? Number(decimal) : Number.parseInt(hex, 16)
    const valid = codePoint > 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff)
    return valid ? String.fromCodePoint(codePoint) : '\ufffd'
  })
}
