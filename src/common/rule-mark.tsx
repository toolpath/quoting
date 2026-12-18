import type { ComponentProps, FC } from 'react'
import { ExclamationMarkIcon, OctagonIcon } from '@phosphor-icons/react'
import { cn } from '@toolpath/ui'

/** The dark ink, for a mark on a light colour: the dark theme's ground. */
const DARK_INK = '#18181b'

/** A `#rrggbb` colour's relative luminance (WCAG 2). */
const luminance = (hex: string): number => {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/**
 * The ink that reads on a colour: white or the dark ground, whichever is further from it in
 * contrast (WCAG 2). White on the palette's red and brown, dark on its orange, amber and yellow.
 */
export const inkOn = (hex: string): string => {
  const light = luminance(hex)
  const onWhite = 1.05 / (light + 0.05)
  const onDark = (light + 0.05) / (luminance(DARK_INK) + 0.05)
  return onWhite >= onDark ? '#ffffff' : DARK_INK
}

/**
 * A rule's mark, or what nothing machines: a solid octagon in the colour with its "!" drawn over
 * it in the ink that reads on that colour, so the "!" is never the page showing through the colour.
 * Sized by `className` (`size-3.5`). Hidden from screen readers unless labelled.
 */
export const RuleMark: FC<
  Omit<ComponentProps<'span'>, 'color' | 'children'> & {
    /** `#rrggbb`. */
    color: string
  }
> = ({ color, className, 'aria-label': label, ...rest }) => (
  // The rest (a tooltip's ref and handlers) goes to the mark, as it would to an icon.
  <span
    {...rest}
    {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    className={cn('relative inline-grid shrink-0 place-items-center', className)}
  >
    <OctagonIcon weight="fill" className="size-full" style={{ color }} />
    <ExclamationMarkIcon
      weight="bold"
      className="absolute size-[62%]"
      style={{ color: inkOn(color) }}
    />
  </span>
)
