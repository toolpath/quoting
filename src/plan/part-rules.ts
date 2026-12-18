import {
  type DraftDefaults,
  type DraftSetup,
  type MachineProcess,
  type MaxTiltOf,
  type ProcessesOf,
  type PlanDirection,
  SETUP_PROCESSES,
  planFeaturesOf,
  type PlanRules,
  sameDirection,
  tagKey,
  type WithTrimmedFeatures,
} from '@toolpath/plan'
import { activeDirectionOf, directionIndexOf, type PartModel } from '@toolpath/viewer'

import type { AssemblyDefaults } from '../api'
import type { FaceGraph } from './face-path'
import { tiltTypesOf } from './region-view'

/** A feature's direction as the part's own candidate token: Toolpath compares directions bit for bit. */
export const candidateDirectionOf = (
  model: PartModel | null,
  direction: PlanDirection,
): PlanDirection => model?.candidateDirections[directionIndexOf(model, direction)] ?? direction

/**
 * Whether a direction is one of the part's tilt directions (`PartModel.tiltDirections`) and none
 * analyzed to hold it along: its features are offered to 3+2 setups alone, stated by their faces.
 * `model` is the report's own, its candidates not yet joined by the others detected
 * (`plannableDirections`).
 */
export const isTiltDirection = (model: PartModel | null, direction: PlanDirection): boolean =>
  model !== null && (activeDirectionOf(model, direction) ?? -1) >= model.candidateDirections.length

/**
 * The types of a draft's own features picked from tilt directions (`tiltTypesOf`): those stated
 * from a direction not among those `analyzed` to hold the part along (null before the report is
 * read), which the report read now may no longer list as a tilt direction — read for another tilt —
 * while the feature keeps its name.
 */
export const draftTiltTypes = (
  setups: ReadonlyArray<DraftSetup> | undefined,
  analyzed: ReadonlyArray<PlanDirection> | null,
): Map<string, string> =>
  tiltTypesOf(
    setups ?? [],
    (direction) =>
      analyzed !== null && directionIndexOf({ candidateDirections: [...analyzed] }, direction) < 0,
  )

/**
 * What a setup added first is made with (`PlanRules.defaults`): the assembly's defaults, a vise
 * where it holds no workholding and no machine where it holds none, and the first process its
 * machine runs (`processes`; 3 axis with no machine, or one not listed). A machine known to run
 * none of them is left out: no machine, 3 axis. A machine running 3+2 alone holds the part in a vise
 * where the defaults say a vacuum table, which tilts none.
 */
export const draftDefaultsOf = (
  defaults: AssemblyDefaults | null | undefined,
  processes: ReadonlyArray<MachineProcess> | null = null,
): DraftDefaults => {
  const process = SETUP_PROCESSES.find((each) => processes?.includes(each) ?? true)
  const held = defaults?.workholding ?? 'syntheticVise'
  return {
    machineProfileId: process ? (defaults?.machineProfileId ?? '') : '',
    toolCrib: defaults?.toolCrib ?? [],
    workholding: held === 'vacuumTable' && process === '3+2' ? 'syntheticVise' : held,
    process: process ?? '3axis',
  }
}

/** The defaults of an assembly that sets none. */
export const NO_DEFAULTS: DraftDefaults = draftDefaultsOf(null)

/**
 * What pins and ignored faces read of the part (`PlanRules`): each tag's faces, whatever its case,
 * the kernel they are numbered by, and the analysis its regions are (`preparationId`, the report's);
 * a setup added first takes `defaults`, its assembly's (`draftDefaultsOf`). A tag the plan trimmed (`planFeaturesOf`) names its own
 * faces, and is read from its candidate direction (`directionOf`). `unplannable` holds the features
 * no tool cuts, by lower-cased tag (`PlanRules.unplannable`). What's left of a feature that loses
 * regions is cut along the features the report reads from its folder's direction (`readingsFrom`)
 * and, once the viewer has handed over the part's face graph, into runs of faces that touch.
 * `maxTiltOf` is each machine's tilt, what a 3+2 setup on it reaches, and `processesOf` the
 * processes it runs. With no part read, no tag
 * names any face.
 */
export const partRulesOf = (
  model: PartModel | null,
  unplannable: ReadonlySet<string> = new Set(),
  plan: WithTrimmedFeatures = null,
  preparationId: string | null = null,
  faceGraph: FaceGraph | null = null,
  defaults: DraftDefaults = NO_DEFAULTS,
  maxTiltOf?: MaxTiltOf,
  processesOf?: ProcessesOf,
): PlanRules => {
  const features = new Map(
    planFeaturesOf(model?.features ?? [], plan).map(
      (feature) => [tagKey(feature.tag), feature] as const,
    ),
  )
  return {
    regionsOf: (tag) => features.get(tagKey(tag))?.regionIdxs ?? [],
    directionOf: (tag) => {
      const direction = features.get(tagKey(tag))?.machiningDirection
      return direction && candidateDirectionOf(model, direction)
    },
    kernel: model?.kernelVersion ?? null,
    preparationId,
    unplannable: (tag) => unplannable.has(tag),
    readingsFrom: (direction) =>
      (model?.features ?? [])
        .filter((feature) => sameDirection(feature.machiningDirection, direction))
        .map((feature) => feature.regionIdxs),
    ...(faceGraph ? { touching: (region: number) => faceGraph.get(region)?.keys() ?? [] } : {}),
    ...(maxTiltOf ? { maxTiltOf } : {}),
    ...(processesOf ? { processesOf } : {}),
    defaults,
  }
}
