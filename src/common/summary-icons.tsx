import { PiggyBankIcon } from '@phosphor-icons/react'
import { cn } from '@toolpath/ui'
import type { FC } from 'react'

/*
  The quote summary strip's icons: plain outlines in `currentColor`, one line width, so they sit
  on the card and follow dark mode. Decorative — the label beside each says what it is.
*/

type IconProps = { className?: string }

const LINE = {
  stroke: 'currentColor',
  strokeWidth: 1.2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
}

/** Parts: a block with a hole bored in its top. */
export const MachinedPartIcon: FC<IconProps> = ({ className }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden fill="none">
    <path d="M12 3.5 20.5 8v9L12 21.5 3.5 17V8Z" {...LINE} />
    <path d="M3.5 8 12 12.5 20.5 8M12 12.5v9" {...LINE} />
    <ellipse cx="12" cy="8" rx="2.4" ry="1.2" {...LINE} />
  </svg>
)

/**
 * Machining time: an end mill in its holder and collet nut, plunged into a block of stock, seen
 * from the same corner as the part.
 */
export const EndMillIcon: FC<IconProps> = ({ className }) => (
  <svg viewBox="0 0 20 25" className={className} aria-hidden fill="none">
    <path
      fill="currentColor"
      d="M10.179.015c3.312.143 5.896 1.338 5.896 2.79l-.005.071q.003.036.004.072v.05l-.734 3.67-.085.1c-.263.31-.754.706-1.461 1.072l-.374 2.241v.002l-.006.03v.004l-.009.028c-.083.283-.282.527-.5.721a3.6 3.6 0 0 1-.856.547 5 5 0 0 1-.534.212v.496l7.353 3.678a.6.6 0 0 1 .331.537v3a.6.6 0 0 1-.33.537l-9 4.5a.6.6 0 0 1-.538 0l-9-4.5A.6.6 0 0 1 0 19.336v-3a.6.6 0 0 1 .331-.537L7.5 12.214v-.57c-.915-.338-1.443-.886-1.637-1.33l-.015-.036-.003-.007.049-.012-.05.011-.009-.038L5.238 7.9c-.604-.354-.98-.751-1.154-1.086l-.02-.04-.014-.045-1.12-3.67-.014-.05-.005-.05c-.06-.658.384-1.393 1.366-1.927.5-.271 1.157-.506 2.01-.67C7.24.131 8.337 0 9.507 0zm-8.98 18.949L9 22.864v-1.657l-7.8-3.9zm9 2.243v1.657l7.801-3.9v-1.657zm1.316-6.704a2.01 2.01 0 0 1-2.008 2.008l-.205-.011a2.01 2.01 0 0 1-1.792-1.792l-.01-.205v-.947l-5.558 2.78L9.6 20.164l7.657-3.828-5.742-2.872zm-1.2-2.605q-.254.033-.522.05l-.39.009q-.373-.001-.704-.038v2.584l.005.082a.807.807 0 0 0 1.606 0l.005-.082zm2.28-3.56c-.884.29-1.967.494-3.243.494-1.142 0-2.08-.153-2.837-.384l.37 1.448c.118.22.77.961 2.517.961.909 0 1.655-.194 2.18-.439.261-.123.46-.255.593-.373a.7.7 0 0 0 .17-.206zm2.16-3.849c-1.199.68-3.103 1.12-5.247 1.12l-.672-.014C7.07 5.518 5.51 5.14 4.44 4.585l.547 1.795c.226.377 1.404 1.452 4.365 1.452 2.844 0 4.524-1.084 5.06-1.626zM9.508 1.2c-1.692 0-3.167.295-4.174.725-.505.216-.837.443-1.025.633a.8.8 0 0 0-.154.2l-.014.038q-.002.007-.001.009v.008a.2.2 0 0 0 .015.039c.02.04.063.109.154.2.188.19.52.416 1.025.632 1.007.43 2.482.725 4.174.725 1.69 0 3.166-.296 4.173-.725.505-.216.837-.442 1.025-.632a.8.8 0 0 0 .153-.2.2.2 0 0 0 .015-.039l.001-.008-.001-.01-.015-.037a.8.8 0 0 0-.153-.2c-.188-.19-.52-.417-1.025-.633-1.007-.43-2.482-.725-4.173-.725"
    />
  </svg>
)

/**
 * Total cost: Phosphor's piggy bank, at the light weight that matches the other line widths, a
 * size down because it fills its box more fully than the drawn icons.
 */
export const SavingsIcon: FC<IconProps> = ({ className }) => (
  <PiggyBankIcon className={cn(className, 'size-10')} aria-hidden />
)
