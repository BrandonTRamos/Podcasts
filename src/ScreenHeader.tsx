import { useContext, type ReactNode, type Ref, useState } from 'react'
import { ChevronLeftIcon } from './Icons'
import { OpenCover } from './openCover'

export function PodcastArtwork({ podcastId, title, url, size, children }: {
  podcastId?: string
  title?: string | null
  url: string | null
  size?: 'mini' | 'small' | 'large' | 'hero'
  children?: ReactNode
}) {
  const actionFor = useContext(OpenCover)
  const open = podcastId && actionFor?.(podcastId, title ?? '', url)
  const picture = children ?? <Artwork url={url} size={size} />
  if (!open) return picture
  return (
    <button type="button" className="plain podcast-link" aria-label={title ? `Open podcast ${title}` : 'Open podcast'}
      onClick={open}>
      {picture}
    </button>
  )
}

/** A cover. One that fails to load leaves the same plain square as having none, not a broken picture. */
export function Artwork({ url, size = 'small' }: { url: string | null; size?: 'mini' | 'small' | 'large' | 'hero' }) {
  const className = `artwork artwork-${size}`
  const [failed, setFailed] = useState<string | null>(null)
  return url && url !== failed ? (
    <img className={className} src={url} alt="" loading={size === 'small' ? 'lazy' : 'eager'}
      decoding="async" onError={() => setFailed(url)} />
  ) : <span className={className} aria-hidden="true" />
}

export function BackButton({ label, onBack, destination = label, children }: {
  children?: ReactNode
  label: string
  onBack: () => void
  destination?: string
}) {
  return (
    <nav className="back-row">
      <button type="button" className="back" onClick={onBack} aria-label={`Back to ${destination}`}>
        <ChevronLeftIcon size={20} />
        <span>{label}</span>
      </button>
      {children}
    </nav>
  )
}

export function PodcastHeading({ artworkUrl, title, author, category, headingRef, children }: {
  category?: string
  /** The title's, for a caller that moves the focus to it. */
  headingRef?: Ref<HTMLHeadingElement>
  children?: ReactNode
  artworkUrl: string | null
  title: string
  author: string | null
}) {
  return (
    <>
      <Artwork url={artworkUrl} size="large" />
      <div className="podcast-heading">
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>{title}</h1>
        {(author || category) && (
          <p className="podcast-author">
            {author}{author && category && ' · '}{category}
          </p>
        )}
        {children}
      </div>
    </>
  )
}
