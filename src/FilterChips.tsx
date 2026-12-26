import type { ReactNode } from 'react'

/** Filters over a list, or a page's sections, one on at a time. A row too long for the screen scrolls sideways. */
export function FilterChips<T extends string | null>({ label, chips, value, onSelect }: {
  /** What the row is for, for assistive technology. */
  label: string
  chips: readonly { chip: T; label: ReactNode; disabled?: boolean }[]
  /** The one on; undefined for none. */
  value: T | undefined
  onSelect: (chip: T) => void
}) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {chips.map(({ chip, label, disabled }) => (
        <button key={chip} type="button" aria-pressed={chip === value} disabled={disabled} onClick={() => onSelect(chip)}>
          {label}
        </button>
      ))}
    </div>
  )
}
