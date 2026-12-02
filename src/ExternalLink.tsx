import type { ReactNode } from 'react'

/** A link that opens in a new browsing context with no opener and no referrer, so the page it opens can't reach back into the app. */
export function ExternalLink({ href, children, ...rest }: { href: string; children: ReactNode; 'aria-label'?: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
      {children}
    </a>
  )
}
