import {
  applyDraftAction,
  frameDirectionsOf,
  frameIdOf,
  matchDirection,
  type DraftAction,
  type DraftSetup,
  type PlanDirection,
} from '@toolpath/plan'
import { plural, type AxisPick } from './region-session'

/*
  Add frames on a 3+2 setup's card: frames staged in a list, as Adopt stages features, and
  added on Confirm in one undo step. A click on a face stages a frame facing it: frames only, its
  features added in the frame (Paul: "a clear line"). A reachable 3 axis setup quick-added is moved
  in (`joinSetup`): its features into frames, the setup taken out.
*/

/** A frame staged on a 3+2 setup's card: a face's way, or a setup to move in. */
export type StagedFrame =
  | {
      kind: 'face'
      /** The face's axis snapped to the part's directions. */
      direction: PlanDirection
      pick: AxisPick
    }
  | { kind: 'setup'; setupId: string }
  /** A frame the setup has, removed with its features on Confirm. */
  | { kind: 'drop'; direction: PlanDirection }

type Rules = Parameters<typeof applyDraftAction>[2]
type Draft = Parameters<typeof applyDraftAction>[0]

/** A click on a face staged: a frame facing it listed, or, one listed that way already, taken off. */
export const stageFace = (
  staged: ReadonlyArray<StagedFrame>,
  click: { direction: PlanDirection; pick: AxisPick },
): Array<StagedFrame> => {
  const at = staged.findIndex(
    (each) => each.kind === 'face' && matchDirection([each.direction], click.direction).index >= 0,
  )
  return at >= 0
    ? staged.filter((_, index) => index !== at)
    : [...staged, { kind: 'face', direction: click.direction, pick: click.pick }]
}

/** A reachable setup quick-added, or, listed already, taken off the list. */
export const stageSetup = (
  staged: ReadonlyArray<StagedFrame>,
  setupId: string,
): Array<StagedFrame> =>
  staged.some((each) => each.kind === 'setup' && each.setupId === setupId)
    ? staged.filter((each) => !(each.kind === 'setup' && each.setupId === setupId))
    : [...staged, { kind: 'setup', setupId }]

/** A frame the setup has listed to go on Confirm, or, listed already, kept. */
export const stageDrop = (
  staged: ReadonlyArray<StagedFrame>,
  direction: PlanDirection,
): Array<StagedFrame> => {
  const at = staged.findIndex(
    (each) => each.kind === 'drop' && matchDirection([each.direction], direction).index >= 0,
  )
  return at >= 0
    ? staged.filter((_, index) => index !== at)
    : [...staged, { kind: 'drop', direction }]
}

/** Whether the frame facing `direction` is listed to go. */
export const dropping = (staged: ReadonlyArray<StagedFrame>, direction: PlanDirection): boolean =>
  staged.some(
    (each) => each.kind === 'drop' && matchDirection([each.direction], direction).index >= 0,
  )

/**
 * The staged frames' actions on 3+2 setup `setupId`: frames removed first, each with its features,
 * then empty frames added and setups moved in, in the order listed.
 */
export const stagedActions = (
  staged: ReadonlyArray<StagedFrame>,
  setupId: string,
): Array<DraftAction> => [
  ...staged.flatMap((frame): Array<DraftAction> =>
    frame.kind === 'drop' ? [{ kind: 'remove', ids: [frameIdOf(setupId, frame.direction)] }] : [],
  ),
  ...staged.flatMap((frame): Array<DraftAction> =>
    frame.kind === 'face'
      ? [{ kind: 'addFrame', setupId, direction: frame.direction }]
      : frame.kind === 'setup'
        ? [{ kind: 'joinSetup', id: frame.setupId, setupId }]
        : [],
  ),
]

/** `actions` tried on `draft` in turn: the draft after, or the first refusal. */
export const tryActions = <D extends Draft>(
  draft: D,
  actions: ReadonlyArray<DraftAction>,
  rules: Rules,
):
  | { draft: D }
  | { refused: Extract<ReturnType<typeof applyDraftAction>, { refused: unknown }>['refused'] } => {
  let tried = draft
  for (const action of actions) {
    const result = applyDraftAction(tried, action, rules)
    if ('refused' in result) {
      return { refused: result.refused }
    }
    tried = result.draft
  }
  return { draft: tried }
}

/** The direction a staged frame faces: its face's, or the setup's it moves in. */
export const stagedDirection = (
  frame: StagedFrame,
  setups: ReadonlyArray<DraftSetup>,
): PlanDirection | null =>
  frame.kind === 'setup'
    ? (setups.find((each) => each.id === frame.setupId)?.direction ?? null)
    : frame.direction

/** The name a frame facing `direction` has in `setup` once added: "Frame 3", or null. */
export const frameNameIn = (
  setup: DraftSetup | undefined,
  direction: PlanDirection,
): string | null => {
  if (!setup) {
    return null
  }
  const at = matchDirection(frameDirectionsOf(setup), direction).index
  return at >= 0 ? `Frame ${at + 1}` : null
}

/** What a quick-added setup brings, on its row: "19 features from Setup 1". */
export const setupBrings = (setup: DraftSetup): string =>
  `${plural(setup.features.length, 'feature')} from ${setup.name}`
