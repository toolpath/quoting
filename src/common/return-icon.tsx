import { ArrowElbowDownLeftIcon } from '@phosphor-icons/react'
import type { SVGProps } from 'react'

/**
 * The ⏎ a field that saves on Enter shows inside it, as `EditableCell` does: for the kit `Input`'s
 * `icon`, on the right.
 */
export const ReturnIcon = ({ color, ...props }: SVGProps<SVGSVGElement>) => (
  <ArrowElbowDownLeftIcon weight="bold" {...props} {...(color === undefined ? {} : { color })} />
)
