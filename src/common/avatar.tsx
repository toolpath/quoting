import type { FC } from 'react'

/**
 * The customer's initials in a coloured disc, keyed on a stable id so the same customer keeps
 * the same colour between visits. Ported from the Portal's user avatar, palette included, so a
 * row here reads the way a row there does.
 */
const COLORS = [
  '#80afff',
  '#80d6ff',
  '#91ede4',
  '#75e67e',
  '#fddb81',
  '#ffb080',
  '#f2627f',
  '#f695fb',
  '#ae9efa',
]

/** Sum the whole id rather than take its first character: uuids share a small leading alphabet. */
const colorFor = (id: string): string => {
  let total = 0
  for (let index = 0; index < id.length; index += 1) {
    total += id.charCodeAt(index)
  }
  return COLORS[total % COLORS.length]!
}

/** First letters of the first two words — `Whatever Labs` is `WL`, `Copper` is `C`. */
const initialsFor = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('') || '?'

interface Props {
  id: string
  name: string
  className?: string
}

export const Avatar: FC<Props> = ({ id, name, className = 'size-8' }) => (
  <svg
    viewBox="0 0 100 100"
    className={`shrink-0 select-none rounded-full ${className}`}
    role="img"
    aria-label={`${name} avatar`}
  >
    <circle cx="50" cy="50" r="50" fill={colorFor(id)} />
    <text
      x="50"
      y="52"
      textAnchor="middle"
      dominantBaseline="central"
      fill="white"
      fontSize="38"
      fontWeight="600"
    >
      {initialsFor(name)}
    </text>
  </svg>
)
