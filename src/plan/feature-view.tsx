import { CrosshairIcon, EyeIcon } from '@phosphor-icons/react'
import { cn, IconButton, Tooltip } from '@toolpath/ui'
import type { FC } from 'react'
import { isFromBelow, type PlanDirection } from '@toolpath/plan'
import type { RegionFrameRequest } from '../estimate/part-viewer'

/** Zoom to faces: looking down Z at them, or up for work cut from below. */
export const frameRequestFor = (
  regions: ReadonlyArray<number>,
  direction: PlanDirection | null | undefined,
): RegionFrameRequest => ({ regions, look: { x: 0, y: 0, z: isFromBelow(direction) ? -1 : 1 } })

/** Zoom to and Isolate for a feature, as every list of features offers them; Isolate where given. */
export const FeatureView: FC<{
  label: string
  onZoomTo: () => void
  isolated?: boolean
  onIsolate?: () => void
  /** Why Isolate can't draw this feature alone: greyed, saying so. */
  isolateBlocked?: string | null
}> = ({ label, onZoomTo, isolated = false, onIsolate, isolateBlocked = null }) => (
  <>
    <Tooltip tip="Zoom to">
      <IconButton aria-label={`Zoom to ${label}`} variant="secondary" size="lg" onClick={onZoomTo}>
        <CrosshairIcon />
      </IconButton>
    </Tooltip>
    {onIsolate ? (
      <Tooltip tip={isolateBlocked ?? (isolated ? 'Stop isolating' : 'Isolate')}>
        <span className="inline-flex">
          <IconButton
            aria-label={`Isolate ${label}`}
            aria-pressed={isolated}
            toggled={isolated}
            variant="secondary"
            size="lg"
            disabled={isolateBlocked !== null}
            onClick={onIsolate}
          >
            <EyeIcon
              weight={isolated ? 'fill' : 'regular'}
              className={cn(isolated && 'text-info')}
            />
          </IconButton>
        </span>
      </Tooltip>
    ) : null}
  </>
)
