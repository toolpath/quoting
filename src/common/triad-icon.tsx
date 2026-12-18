import type { FC } from 'react'

/**
 * Three axes from one corner — the triad a CAD viewer shows for which way a part faces. Stands for a
 * part's plan: which way it is held and cut from. Drawn here because the icon set has no axes, and
 * sized and coloured like one of its icons (`className`, `currentColor`) so it sits beside them.
 */
export const TriadIcon: FC<{ className?: string; weight?: 'regular' | 'bold' }> = ({
  className,
  weight = 'regular',
}) => (
  <svg
    viewBox="0 0 16 16"
    className={className}
    fill="none"
    stroke="currentColor"
    strokeWidth={weight === 'bold' ? 1.9 : 1.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    {/* Z up, X right, Y back toward the viewer's lower left, each with an arrowhead. */}
    <path d="M6 10V2.5M4.5 4 6 2.5 7.5 4" />
    <path d="M6 10h7.5M12 8.5l1.5 1.5-1.5 1.5" />
    <path d="M6 10 2 14M2 12v2h2" />
  </svg>
)
