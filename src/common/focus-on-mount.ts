/**
 * A ref that focuses its field as it appears, for a field shown because the person asked for it
 * (in place of `autoFocus`). One function for every render, so React calls it only when the field
 * attaches, never on a later render.
 */
export const focusOnMount = (node: HTMLElement | null): void => {
  node?.focus()
}
