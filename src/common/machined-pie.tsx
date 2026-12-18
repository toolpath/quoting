import type { FC } from 'react'
import { machinedLabel } from './dfm-flags'

const CENTER = 8
const RADIUS = 6.5
/** How full the wedge may draw while any face is uncut: short of whole, so a sliver still shows. */
const SHORT_OF_FULL = 0.97

/**
 * The wedge for a machined share, in a 16×16 box: from twelve o'clock, clockwise. `full` where every
 * face is machined (a whole disc, which an arc cannot draw), `empty` where none is.
 */
export const wedgePath = (share: number, gaps: number): string => {
  if (gaps === 0 && share >= 1) {
    return 'full'
  }
  const fill = Math.min(Math.max(share, 0), gaps > 0 ? SHORT_OF_FULL : 1)
  if (fill <= 0) {
    return 'empty'
  }
  const angle = fill * 2 * Math.PI
  const x = CENTER + RADIUS * Math.sin(angle)
  const y = CENTER - RADIUS * Math.cos(angle)
  const large = fill > 0.5 ? 1 : 0
  const round = (value: number) => Number(value.toFixed(3))
  return `M ${CENTER} ${CENTER} L ${CENTER} ${CENTER - RADIUS} A ${RADIUS} ${RADIUS} 0 ${large} 1 ${round(x)} ${round(y)} Z`
}

/**
 * How much of the part its plan machines, as a circle that fills: whole and green when every face
 * is, red and short of whole when any is not — on a short part's line in the quote document.
 */
export const MachinedPie: FC<{ share: number; gaps: number; className: string }> = ({
  share,
  gaps,
  className,
}) => {
  const wedge = wedgePath(share, gaps)
  return (
    <svg
      viewBox="0 0 16 16"
      role="img"
      aria-label={machinedLabel(share, gaps)}
      className={`shrink-0 ${gaps > 0 ? 'text-not-machined' : 'text-success'} ${className}`}
    >
      <circle
        cx={CENTER}
        cy={CENTER}
        r={RADIUS}
        fill={wedge === 'full' ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={1.5}
      />
      {wedge === 'full' || wedge === 'empty' ? null : <path d={wedge} fill="currentColor" />}
    </svg>
  )
}
