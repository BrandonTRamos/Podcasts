/**
 * Addresses from a publisher (show notes, a chapter's link or picture) are
 * untrusted. These keep only those that lead off to the web, and open them
 * apart from the app.
 */

/** An absolute http, https or mailto address, or null for anything else: scripts, data, or a relative address into the app. */
export function safeHref(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  let url: URL
  try {
    // No base, so a relative address, which would point into the app, doesn't parse.
    url = new URL(raw.trim())
  } catch {
    return null
  }
  if (url.protocol === 'mailto:') return url.href
  if ((url.protocol === 'http:' || url.protocol === 'https:') && url.host) return url.href
  return null
}

/** As `safeHref`, but only an http or https address: a web page. */
export function webAddress(raw: string | null | undefined): string | null {
  const href = safeHref(raw)
  return href?.startsWith('http') ? href : null
}

/**
 * A picture's address, to be fetched with no referrer: an http one is asked
 * for over https, as the web app, served over https, can't show it
 * otherwise. Null for anything but http or https.
 */
export function pictureAddress(raw: string | null | undefined): string | null {
  const href = webAddress(raw)
  return href?.replace(/^http:/, 'https:') ?? null
}

/** Where a link leads, in brief: a web address's site, or who an email goes to. */
export function shortAddress(href: string): string {
  const url = new URL(href)
  return url.protocol === 'mailto:' ? url.pathname : url.host.replace(/^www\./, '')
}
