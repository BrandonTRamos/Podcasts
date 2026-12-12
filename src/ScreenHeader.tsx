import { ChevronLeftIcon } from './Icons'

export function Artwork({ url, size = 'small' }: { url: string | null; size?: 'mini' | 'small' | 'large' | 'hero' }) {
  const className = `artwork artwork-${size}`
  return url ? <img className={className} src={url} alt="" /> : <span className={className} aria-hidden="true" />
}

export function BackButton({ label, onBack, destination = label }: {
  label: string
  onBack: () => void
  destination?: string
}) {
  return (
    <nav>
      <button type="button" className="back" onClick={onBack} aria-label={`Back to ${destination}`}>
        <ChevronLeftIcon size={18} />
        <span>{label}</span>
      </button>
    </nav>
  )
}

export function PodcastHeading({ artworkUrl, title, author }: {
  artworkUrl: string | null
  title: string
  author: string | null
}) {
  return (
    <>
      <Artwork url={artworkUrl} size="large" />
      <div className="podcast-heading">
        <h1>{title}</h1>
        {author && <p className="podcast-author">{author}</p>}
      </div>
    </>
  )
}
