/** One passage of a transcript, as the client is given it. */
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

/** A transcript format TinCan reads. */
interface TranscriptFormat {
  /** The file's passages, in order; null when the file isn't in this format. */
  read: (file: string) => Passage[] | null
  /**
   * Whether its passages are joined into cues of a few sentences. They are
   * where a format gives a caption line, or a word, at a time.
   */
  joined: boolean
}

/**
 * The formats read, tried in order: the file is read as the first that
 * recognises it, whatever the feed called it, as servers mislabel.
 */
const FORMATS: TranscriptFormat[] = [
  { read: readWebVtt, joined: true },
  { read: readJson, joined: true },
]

/**
 * The cues in a transcript file, in its order. Null when it is in no format
 * read. Passages with no text are dropped.
 */
export function readTranscript(file: string): Cue[] | null {
  for (const format of FORMATS) {
    const passages = format.read(file)
    if (passages === null) continue
    const withText = passages.flatMap((passage) => {
      const text = collapseSpaces(passage.text)
      return text ? [{ ...passage, text }] : []
    })
    return format.joined ? joined(withText) : withText
  }
  return null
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
  // Line by line, not by a pattern, which runs out of stack on a long run of blank lines.
  const blocks: string[][] = []
  let block: string[] = []
  for (const line of file.split(/\r\n?|\n/)) {
    if (line.trim()) {
      block.push(line)
    } else if (block.length > 0) {
      blocks.push(block)
      block = []
    }
  }
  if (block.length > 0) blocks.push(block)
  return blocks
}

/** A WebVTT timing line's start, as seconds: `hh:mm:ss.ttt` or `mm:ss.ttt`. */
function webVttSeconds(timing: string): number | null {
  const match = /^\s*(?:(\d+):)?([0-5]\d):([0-5]\d)\.(\d{3})(?=[ \t]|-->)/.exec(timing)
  if (!match) return null
  const [, hours = '0', minutes, seconds, thousandths] = match
  // In whole thousandths first, so that 1.360 is 1.36 and not 1.3599999999999999.
  return (((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(thousandths)) / 1000
}

/**
 * The Podcasting 2.0 JSON transcript format: an object whose `segments` are
 * each a `startTime` in seconds, a `speaker` and a `body`. The body is plain
 * text, taken as it is.
 */
function readJson(file: string): Passage[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(file)
  } catch {
    return null
  }
  if (!isObject(parsed) || !Array.isArray(parsed.segments)) return null
  return parsed.segments.filter(isObject).map((segment) => {
    const speaker = typeof segment.speaker === 'string' ? segment.speaker.trim() : ''
    return {
      startSeconds: seconds(segment.startTime),
      ...(speaker ? { speaker } : {}),
      text: typeof segment.body === 'string' ? segment.body.trim() : '',
    }
  }).filter((passage) => passage.text)
}

/** A number of seconds, zero or more, or a number written as such in a string, as some hosts write them. */
function seconds(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(value) ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 ? number : null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
