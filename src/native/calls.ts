/** iOS refuses plain `http`, so this is asked for over `https`, as a browser asks for what is on a page that is. */
export function overHttps(address: string): string {
  if (!/^http:/i.test(address) || !URL.canParse(address)) return address
  const url = new URL(address)
  url.protocol = 'https:'
  return url.href
}

/** Why a call was refused: Capacitor's code for it, if it gave one. Not its message, which could hold an address. */
export function refusal(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : 'no reason given'
}
