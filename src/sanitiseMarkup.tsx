import { createElement, Fragment, type ReactNode } from 'react'
import { ExternalLink } from './ExternalLink'
import { decodeEntities, looksLikeHtml, TIMESTAMP, timestampSeconds } from './notesText'
import { TimestampButton } from './TimestampButton'
import type { TimestampControls } from './timestampContext'
import { safeHref } from './webAddresses'

/** A link found in sanitised markup: where it leads, and what the text calls it (the address itself, when it only wrote that). */
export interface NoteLink {
  href: string
  label: string
}

export type TimestampOption = TimestampControls | 'context'

export interface RenderedMarkup {
  content: ReactNode
  /** The links in it, each once, in order. */
  links: NoteLink[]
  /** Whether any of it is text worth showing. */
  hasText: boolean
  /** Surviving text with line breaks between blocks, for clamping checks. */
  plainText: string
  /** HTML with no paragraphs or breaks of its own, whose line breaks are all it has to separate lines. */
  keepLineBreaks: boolean
}

/**
 * Turns untrusted HTML or plain text from a podcast feed into safe React
 * elements.
 *
 * HTML is parsed into an inert document (`DOMParser` runs no scripts and
 * loads nothing) and rebuilt from an allowlist: a few text-formatting elements
 * with no attributes at all, and links. Nothing is ever set as `innerHTML`, so
 * no markup is parsed a second time. Active and embedded content (scripts,
 * styles, frames, objects, forms, media, SVG and MathML) goes with everything
 * inside it; any other element gives up its tag and attributes and keeps its
 * text.
 *
 * Links keep only an absolute http, https or mailto address and open in a new
 * browsing context with no opener and no referrer. Plain text keeps its
 * paragraphs and line breaks, and its web addresses become links. When
 * `timestamps` is given, timestamps become app-owned seek buttons in either
 * format.
 */
export function sanitiseMarkup(source: string, timestamps?: TimestampOption): RenderedMarkup {
  const links = new Map<string, NoteLink>()
  const rendered = looksLikeHtml(source)
    ? fromHtml(source, timestamps, links)
    : fromPlainText(source, timestamps, links)
  return { ...rendered, links: [...links.values()] }
}

function addLink(links: Map<string, NoteLink>, link: NoteLink) {
  if (!links.has(link.href)) links.set(link.href, link)
}

/** Removed, with everything inside them. */
const DROPPED = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'head', 'template', 'noscript', 'noembed', 'noframes',
  'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'param', 'portal', 'fencedframe',
  'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'datalist', 'output', 'label',
  'img', 'picture', 'source', 'track', 'video', 'audio', 'canvas', 'map', 'area', 'svg', 'math', 'dialog', 'slot',
])

/** Kept as themselves, with no attributes. */
const KEPT = new Set([
  'p', 'br', 'hr', 'div', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'mark', 'small', 'sub', 'sup',
  'code', 'pre', 'kbd', 'samp', 'q', 'cite', 'abbr', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
])

/** Blocks shown as plain divisions, so their content still starts on a line of its own. */
const AS_DIV = new Set([
  'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'address', 'figure', 'figcaption',
  'center', 'details', 'summary', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'caption',
])

/** Under the screen's own heading, headings inside feed markup start a level down. */
const HEADINGS: Record<string, string> = { h1: 'h2', h2: 'h3', h3: 'h4', h4: 'h5', h5: 'h6', h6: 'h6' }

/** Elements that separate lines by themselves, so the markup's own line breaks are just layout. */
const STRUCTURAL = new Set(['p', 'br', 'div', 'pre', 'blockquote', 'ul', 'ol', 'li', 'dl', 'hr', ...Object.keys(HEADINGS), ...AS_DIV])

const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml'

function fromHtml(html: string, timestamps: TimestampOption | undefined, links: Map<string, NoteLink>): Omit<RenderedMarkup, 'links'> {
  const body = new DOMParser().parseFromString(html, 'text/html').body
  const result = { hasText: false, structured: false }
  const textParts: string[] = []

  function children(parent: Node, insideLink: boolean): ReactNode[] {
    return Array.from(parent.childNodes, (child, i) => <Fragment key={i}>{convert(child, insideLink)}</Fragment>)
  }

  function convert(node: Node, insideLink: boolean): ReactNode {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      if (text.trim()) result.hasText = true
      textParts.push(text)
      return insideLink ? text : linkify(text, timestamps, links)
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null
    const element = node as Element
    // SVG and MathML, wherever they appear, are foreign content: none of it is kept.
    if (element.namespaceURI !== HTML_NAMESPACE) return null
    const name = element.localName
    if (DROPPED.has(name)) return null
    if (STRUCTURAL.has(name)) {
      result.structured = true
      if (textParts.length > 0) textParts.push('\n')
    }
    if (name === 'a') {
      const label = element.textContent?.trim() ?? ''
      if (timestamps) {
        // Publishers sometimes make a timestamp a web link already. Seek here
        // instead, without putting a button inside an external link.
        const seconds = timestampSeconds(label)
        if (!insideLink && seconds !== null) {
          return renderTimestampButton(seconds, label, timestamps, children(element, true))
        }
      }
      const href = insideLink ? null : safeHref(element.getAttribute('href'))
      if (href === null) return children(element, insideLink)
      addLink(links, { href, label: label || href })
      return <ExternalLink href={href}>{children(element, true)}</ExternalLink>
    }
    const tag = KEPT.has(name) ? name : AS_DIV.has(name) ? 'div' : HEADINGS[name]
    const content = children(element, insideLink)
    // A table's cells, laid out as text: "00:00 Intro", not "00:00Intro".
    if (name === 'td' || name === 'th') {
      textParts.push(' ')
      return [...content, ' ']
    }
    if (!tag) return content
    return name === 'br' || name === 'hr' ? createElement(tag) : createElement(tag, null, content)
  }

  const content = children(body, false)
  const plainText = textParts.join('').replace(/\r\n?/g, '\n').trim()
  return { content, hasText: result.hasText, plainText, keepLineBreaks: !result.structured }
}

function fromPlainText(
  notes: string,
  timestamps: TimestampOption | undefined,
  links: Map<string, NoteLink>,
): Omit<RenderedMarkup, 'links'> {
  const paragraphs = decodeEntities(notes)
    .replace(/\r\n?/g, '\n')
    .split(/\n[^\S\n]*\n\s*/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
  return {
    content: paragraphs.map((paragraph, i) => (
      <p key={i}>
        {paragraph.split('\n').map((line, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {linkify(line, timestamps, links)}
          </Fragment>
        ))}
      </p>
    )),
    hasText: paragraphs.length > 0,
    plainText: paragraphs.join('\n'),
    keepLineBreaks: false,
  }
}

/** Web addresses in running text. Punctuation that ends a sentence isn't part of one. */
const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"]+/gi

const TRAILING_PUNCTUATION = /[.,;:!?'"\]]+$/

/** Drops sentence punctuation from the end of an address, and a closing bracket it didn't open. */
function trimTrailingPunctuation(url: string): string {
  let trimmed = url.replace(TRAILING_PUNCTUATION, '')
  while (trimmed.endsWith(')') && trimmed.split('(').length < trimmed.split(')').length) {
    trimmed = trimmed.slice(0, -1).replace(TRAILING_PUNCTUATION, '')
  }
  return trimmed
}

function linkify(text: string, timestamps: TimestampOption | undefined, links: Map<string, NoteLink>): ReactNode {
  const formatText = (slice: string) => (timestamps ? timestampify(slice, timestamps) : slice)
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = trimTrailingPunctuation(match[0])
    const href = safeHref(url)
    if (href === null) continue
    addLink(links, { href, label: url })
    parts.push(
      <Fragment key={match.index}>
        {formatText(text.slice(last, match.index))}
        <ExternalLink href={href}>{url}</ExternalLink>
      </Fragment>,
    )
    last = match.index + url.length
  }
  if (parts.length === 0) return formatText(text)
  parts.push(<Fragment key="tail">{formatText(text.slice(last))}</Fragment>)
  return parts
}

/** Don't turn a fragment of a malformed time, word, or decimal into a seek. */
const TIMESTAMP_IN_TEXT = new RegExp(String.raw`(?<![\w:.])(?:${TIMESTAMP})(?![\w:]|\.\d)`, 'g')

function timestampify(text: string, controls: TimestampOption): ReactNode {
  const parts: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(TIMESTAMP_IN_TEXT)) {
    const seconds = timestampSeconds(match[0])
    if (seconds === null) continue
    parts.push(
      text.slice(last, match.index),
      renderTimestampButton(seconds, match[0], controls, match[0], match.index),
    )
    last = match.index + match[0].length
  }
  if (parts.length === 0) return text
  parts.push(text.slice(last))
  return parts
}

function renderTimestampButton(
  seconds: number,
  label: string,
  controls: TimestampOption,
  children: ReactNode,
  key?: number,
) {
  if (controls === 'context') {
    return (
      <TimestampButton key={key} seconds={seconds} label={label}>
        {children}
      </TimestampButton>
    )
  }
  return (
    <button
      key={key}
      type="button"
      className="show-notes-timestamp"
      aria-label={`Seek to ${label}`}
      disabled={controls.disabled}
      onClick={() => controls.onSeek(seconds)}
    >
      {children}
    </button>
  )
}
