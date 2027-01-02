/** How many `MoreActions` panels and sheets are open. */
let open = 0

/** Whether one is open anywhere on the page, for a tap to close. Still true while that tap's `pointerdown` is on its way down. */
export const panelIsOpen = () => open > 0

/** Counts a panel as open. Call what this returns, once, when it closes. */
export function countOpenPanel(): () => void {
  open++
  return () => void open--
}
