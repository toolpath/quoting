import { planRunOf, type EnginePlan, type ResultsSetupView } from '@toolpath/plan'
import { machines, tagSet } from '@toolpath/plan/parts'
import type { ExplodePlan } from '../viewer/explode/input'
import type { DfmFlag } from '../common/dfm-flags'
import type { DirectionColorOf } from './face-colors'

/** Includes feature, operation and tool violations as evaluated, without reading display paint. */
export const ruleFeatureTagsOf = (flags: ReadonlyArray<Pick<DfmFlag, 'tags'>>): Array<string> => [
  ...tagSet(flags.flatMap((flag) => flag.tags)),
]

/** Reuses the calculated Results view, including every orientation in a 3+2 setup. */
export const explodePlanOf = (
  plan: EnginePlan | null,
  setups: ReadonlyArray<ResultsSetupView>,
  colorOf: DirectionColorOf,
): ExplodePlan | null =>
  plan
    ? {
        key: planRunOf(plan),
        orientations: setups.flatMap((setup) =>
          setup.orientations.map((orientation) => ({
            id: `${setup.idx}/${orientation.id}`,
            direction: orientation.direction,
            featureTags: orientation.features
              .filter((feature) => machines(setup, feature.tag))
              .map((feature) => feature.tag),
            color: colorOf({ ...orientation, setupId: setup.id }),
          })),
        ),
      }
    : null
