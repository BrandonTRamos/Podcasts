/** How many `MoreActions` panels are open. */
let open = 0

/** Whether one is open anywhere on the page, for a tap to close. Still true while that tap's `pointerdown` is on its way down. */
export const panelIsOpen = () => open > 0

/** Counts a panel as open. Call what this returns, once, when it closes. */
export function countOpenPanel(): () => void {
  open++
  return () => void open--
}

const OVERLAYS = 'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"]'
/** Out of sight, or on its way out. */
const GONE = 'dialog:not([open]), [hidden], [inert], [aria-hidden="true"]'

/** Whether a menu, dialog or sheet of any kind is open over the screen. */
export function overlayIsOpen(): boolean {
  return panelIsOpen() || Array.from(document.querySelectorAll(OVERLAYS)).some((overlay) => !overlay.closest(GONE))
}
