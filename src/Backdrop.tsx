import { useState } from 'react'
import type { Book } from './books'
import { type BookCovers, useBookCover } from './useBookCover'

/**
 * The soft color behind a podcast's page and Now Playing: a blurred copy of the cover under a wash of the
 * page's color. The picture's pixels are never read, as publishers' servers often forbid it. With no picture,
 * or one that fails to load, there is nothing, and the page is plain.
 */
export function Backdrop({ url, referrerPolicy }: { url: string | null | undefined; referrerPolicy?: 'no-referrer' }) {
  // A new one for each picture, so none carries over from the one before.
  return url ? <Picture key={url} url={url} referrerPolicy={referrerPolicy} /> : null
}

function Picture({ url, referrerPolicy }: { url: string; referrerPolicy?: 'no-referrer' }) {
  const [status, setStatus] = useState<'loading' | 'loaded' | 'failed'>('loading')
  if (status === 'failed') return null
  return (
    <div className="backdrop" aria-hidden="true" data-loaded={status === 'loaded' || undefined}>
      <img src={url} alt="" referrerPolicy={referrerPolicy} onLoad={() => setStatus('loaded')} onError={() => setStatus('failed')} />
    </div>
  )
}

export function BookBackdrop({ book, covers }: { book: Book; covers?: BookCovers }) {
  const [image] = useBookCover(book, covers)
  return <Backdrop url={image} />
}
