import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** Only an operator-confirmed usage limit permits fallback. No build error can change the provider. */
export function macRoute(enabled: string, quota: string, now = Date.now()) {
  if (!enabled) throw new Error('Missing Xcode Cloud routing configuration')
  if (quota) {
    const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)\/([1-9]\d{0,3})$/.exec(quota)
    if (!match || new Date(match[1]).toISOString() !== match[1].replace('Z', '.000Z'))
      throw new Error('Expected the UTC renewal time and last Apple build number')
    const remaining = Date.parse(match[1]) - now
    if (remaining > 32 * 86400000) throw new Error('Renewal is more than one billing cycle away')
    if (remaining > 0) return { provider: 'github', prefix: match[2] + '.' }
  }
  return { provider: 'apple', prefix: '' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { provider, prefix } = macRoute(process.env.CLOUD_WORKFLOW ?? '', process.env.CLOUD_QUOTA ?? '')
  appendFileSync(process.env.GITHUB_OUTPUT!, 'provider=' + provider + '\nprefix=' + prefix + '\n')
  console.log(prefix ? 'GitHub Mac until confirmed quota renewal' : 'Mac provider: ' + provider)
}
