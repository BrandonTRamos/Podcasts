/**
 * iOS refuses plain `http`, so this is asked for over `https`, as a browser
 * asks for what is on a page that is. An address on the phone itself is left
 * as it is, as browsers leave it: it never leaves the phone. Only the
 * simulator's build is let reach one, the runner's audio server
 * (docs/iphone/simulator.md). A phone's App Transport Security refuses it.
 */
export function overHttps(address: string): string {
  if (!/^http:/i.test(address) || !URL.canParse(address)) return address
  const url = new URL(address)
  if (onThisDevice(url.hostname)) return address
  url.protocol = 'https:'
  return url.href
}

/** Whether a host is this device's own: loopback, as browsers count it. */
function onThisDevice(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(host)
}

/** Why a call was refused: Capacitor's code for it, if it gave one. Not its message, which could hold an address. */
export function refusal(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && /^[A-Z_]{1,40}$/.test(code) ? code : 'no reason given'
}
