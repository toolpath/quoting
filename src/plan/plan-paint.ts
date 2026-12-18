import type { Face, SharedFace, ShownFace } from '@toolpath/plan'
import { shownFaces } from '@toolpath/plan/parts'
import { directionColor } from '@toolpath/viewer'
import type { RegionHighlight } from '@toolpath/viewer'
import type { DfmFlag } from '../common/dfm-flags'
import { UNANALYZED_ARROW_COLOR } from '../viewer/plan-arrows'
import { notMachinedPaint } from './dfm-plan'
import { faceHatches, facePaints, type DirectionColorOf } from './face-colors'
import type { ViewMode } from './view-mode'

export const directionPaletteColor = (index: number): number =>
  index < 0 ? UNANALYZED_ARROW_COLOR : directionColor(index)

export const paintPlan = ({
  coverage,
  setups,
  openId,
  colorOf,
  mode,
  notMachined,
  dfm,
  pickedFlag,
  pickedFeature,
  showReach,
  results,
  finish = (paints) => paints,
}: Omit<Parameters<typeof shownFaces>[0], 'everyFrame' | 'uncovered' | 'faces'> & {
  coverage: Parameters<typeof shownFaces>[0]['faces'] | null
  colorOf: DirectionColorOf
  mode: ViewMode
  notMachined: boolean
  dfm: ReadonlyArray<RegionHighlight>
  pickedFlag: DfmFlag | null
  pickedFeature: boolean
  showReach: boolean
  results: boolean
  /** What the faces' own paint is put through last: a setup shown from elsewhere, say. */
  finish?: (paints: Array<RegionHighlight>) => Array<RegionHighlight>
}): Array<RegionHighlight> => {
  if (!coverage) {
    return []
  }
  const uncovered: ReadonlyArray<Face> = coverage.notMachined
  if (mode === 'dfm') {
    return [...dfm, ...(results ? notMachinedPaint(uncovered, pickedFlag) : [])]
  }
  if (notMachined || mode === 'notMachined') {
    return notMachinedPaint(uncovered, null)
  }
  if (mode === 'selected' && (pickedFeature || openId === null)) {
    return []
  }
  const faces = shownFaces({
    faces: coverage,
    setups,
    openId,
    everyFrame: mode === 'directions',
    uncovered: false,
  })
  const painted =
    mode === 'selected'
      ? faces.filter((face) => face.kind === 'direction')
      : showReach
        ? faces.filter((face) => face.kind !== 'otherDirection')
        : faces
  return finish(facePaints(painted, colorOf, openId !== null))
}

export const hatchPlan = (
  painted: ReadonlyArray<ShownFace>,
  shared: ReadonlyArray<SharedFace>,
  colorOf: DirectionColorOf,
  covered?: ReadonlySet<number>,
) => faceHatches(shared, colorOf, painted).filter(({ region }) => !covered?.has(region))
