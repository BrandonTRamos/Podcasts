import { useLayoutEffect, useRef } from 'react'
import { followScreen, RIM_SCALE, rimMap } from './glassRim'

/** Settings that make the bar solid, with nothing to bend. */
const SOLID = '(prefers-reduced-transparency: reduce), (forced-colors: active)'

/**
 * The filter that bends the screen at the edge of the tab bar, which it sits
 * beside in the app's shell. Draws nothing itself. It isn't in the bar, as
 * moving the bend with each scroll would have the bar drawn again too.
 */
export function GlassRim() {
  const image = useRef<SVGFEImageElement>(null)

  useLayoutEffect(() => {
    const map = image.current
    const glass = map?.closest('.app-shell')?.querySelector<HTMLElement>('.tab-bar')
    if (!glass || !map || typeof ResizeObserver === 'undefined') return
    const solid = window.matchMedia(SOLID)
    let stop: (() => void) | undefined
    const draw = () => {
      const width = glass.offsetWidth
      const height = glass.offsetHeight
      if (!width || !height) return
      if (map.getAttribute('width') === String(width) && map.getAttribute('height') === String(height)) return
      const picture = rimMap(width, height)
      if (!picture) return
      map.setAttribute('width', String(width))
      map.setAttribute('height', String(height))
      map.setAttribute('href', picture)
    }
    const sizes = new ResizeObserver(draw)
    const update = () => {
      stop?.()
      stop = undefined
      if (!solid.matches) stop = followScreen(glass, map)
    }
    sizes.observe(glass)
    update()
    solid.addEventListener('change', update)
    return () => {
      solid.removeEventListener('change', update)
      sizes.disconnect()
      stop?.()
    }
  }, [])

  return (
    <svg className="glass-rim" width="0" height="0" aria-hidden="true">
      <filter id="glass-rim" x="-5%" y="-5%" width="110%" height="110%" colorInterpolationFilters="sRGB">
        <feFlood floodColor="#808080" result="flat" />
        <feImage ref={image} preserveAspectRatio="none" result="edge" />
        <feMerge result="bend">
          <feMergeNode in="flat" />
          <feMergeNode in="edge" />
        </feMerge>
        <feDisplacementMap in="SourceGraphic" in2="bend" scale={RIM_SCALE} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </svg>
  )
}
