import {
  type DraftSetup,
  type DropAt,
  featureIndex,
  type FeatureRef,
  framesOf,
  type PlanSetupView,
} from '@toolpath/plan'
import { locate } from '@toolpath/plan/parts'
import { workholdingLabel } from '../profiles/workholding'
import { PROCESS_WORDS } from './plan-words'
import { plural } from './region-session'

/**
 * The tree's part row: its key, its drop target's id, and as the page's open id the part active, its
 * summary shown. No setup or frame has it as an id.
 */
export const PART_ROW = 'part'

/**
 * What `openId` holds while the part row itself is selected, its part-level details shown: as Plan
 * Part opens (D-28). `PART_ROW` stays nothing open: the empty Inspect state.
 */
export const PART_INFO = 'partInfo'

/**
 * What the page's `openId` holds while Ignore (Mark done) is open: in Plan Part nothing of the plan,
 * but held for its Save as a frame is, and left the same way; in Review Plan only to see what is
 * ignored, nothing held (D-65). No setup or frame has it as an id.
 */
export const MARK_DONE = 'markDone'

/**
 * What `openId` holds while a part alone has its assembly's row pressed: its Defaults shown. No
 * setup or frame has it as an id.
 */
export const ASSEMBLY_INFO = 'assemblyInfo'

/** What `openId` holds while Toolpath Decides' panel (Open, in the code) is up: like Ignore's. */
export const OPEN_REGIONS = 'openRegions'

/** What `openId` holds while the Holes box is up (D-11): a tray box, like Ignore's. */
export const HOLES = 'holes'

/** A drop at the top of the tree, first or last among the setups: the part row's. */
type TopDrop = Exclude<DropAt, { id: string }>

/** Whether a drop is on the part row: at the top of the tree, with no row named. */
export const isTopDrop = (at: DropAt): at is TopDrop => !('id' in at)

/** The tree row a drop is on: the one it names, or the part row for a drop at the top. */
export const dropRowOf = (at: DropAt): string => (isTopDrop(at) ? PART_ROW : at.id)

/*
  The plan's tree as the page shows it: setups, each 3+2 setup holding its frames, stored in order
  with their features (`framesOf`), an empty one too. A 3 axis setup has no frames: its features are its own. Every
  row is a `PlanSetupView`, so the tree, the drag and the page read any of them alike; its depth is
  its level.
*/

/** The levels of the tree, by depth. */
export type TreeLevel = 'setup' | 'frame'

/** A row's level: a setup at the top, then its frames. */
export const levelOf = (row: Pick<PlanSetupView, 'depth'>): TreeLevel =>
  row.depth === 0 ? 'setup' : 'frame'

/**
 * The row a setup's feature is listed under: a 3 axis setup itself, a 3+2 setup's frame that holds
 * it (`framesOf`), a pin by its tag, one of the setup's own by its place (`FeatureRef`).
 */
export const rowOfFeature = (
  setups: ReadonlyArray<DraftSetup>,
  setupId: string,
  feature: FeatureRef,
): string => {
  const setup = setups.find((each) => each.id === setupId)
  if (setup?.process !== '3+2') {
    return setupId
  }
  const held = setup.features[featureIndex(setup, feature)]
  return framesOf(setup).find((frame) => held && frame.features.includes(held))?.id ?? setupId
}

/** The setup a row is in: a setup's own id, or a frame's setup. */
export const setupOfRow = (setups: ReadonlyArray<DraftSetup>, rowId: string): string =>
  locate(setups, rowId)?.setup.id ?? rowId

/** What the rows' summaries name that the draft does not hold: a machine's name, by its id. */
export interface SummaryNames {
  machine: (machineProfileId: string) => string | null
}

/**
 * Each row's one-line summary, by id: a setup's machine ("No machine"), workholding and process where
 * it is not 3 axis — "DMU 50 · Vise · 3+2"; a frame's features — "4 features".
 */
export const treeSummaries = (
  setups: ReadonlyArray<DraftSetup>,
  names: SummaryNames,
): Map<string, string> => {
  const summaries = new Map<string, string>()
  for (const setup of setups) {
    const named = setup.machineProfileId === '' ? null : names.machine(setup.machineProfileId)
    const machine = named === null || named === '' ? 'No machine' : named
    const process = setup.process === '3axis' ? [] : [PROCESS_WORDS[setup.process]]
    summaries.set(setup.id, [machine, workholdingLabel(setup.workholding), ...process].join(' · '))
    for (const frame of framesOf(setup)) {
      summaries.set(
        frame.id,
        frame.features.length === 0 ? 'No features' : plural(frame.features.length, 'feature'),
      )
    }
  }
  return summaries
}
