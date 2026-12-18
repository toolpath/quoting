import { succeeded } from '../common/toast-message'

/**
 * What the dashboard's upload toast says, given how many parts landed: the quote is not on screen
 * there, so nothing else shows that they did. On the quote's own page the parts list shows it, and
 * nothing is said.
 *
 * The count rather than the filenames. What the description adds is what happens next — the
 * machining times are not back yet, which is why the parts appear without prices.
 */
export const uploaded = (count: number) =>
  succeeded(
    'Added to the quote',
    count === 1
      ? 'Machining times are being calculated.'
      : `${count} parts: machining times are being calculated.`,
  )
