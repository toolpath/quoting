import type { PartDebug, PartSummary } from '../api'
import type { PlanDirection, PlanSpecStatement } from '@toolpath/plan'
import type { PartStage } from '@toolpath/quoting'
import type { RegionFrameRequest } from '../estimate/part-viewer'
import type { Selected } from './selection'
import type { ViewMode } from './view-mode'

/** Everything the Plan page has picked, opened or turned on: its selection state, as the debug panel lists it. */
export interface PlanUiState {
  view: 'constraints' | 'results'
  /** The tree's active row: a folder's id, the part row, or Ignore. */
  openId: string
  openFolder: string | null
  heldId: string | null
  /** The folder (a setup's index, in Results) and the feature selected. */
  selected: Selected
  picked: ReadonlyArray<string>
  /** The zoom asked for, or null. */
  frame: RegionFrameRequest | null
  /** A reading the Feature section offers, lit while the pointer is on it. */
  hoveredReading: string | null
  notMachined: { open: boolean; index: number | null }
  ignoreOpen: boolean
  aiming: boolean
  tilting: string | null
  viewMode: ViewMode
  viewDirection: PlanDirection | null
  activeDirection: number | null
  openSetup: { idx: number; name: string } | null
  unsaved: boolean
  canUndo: boolean
  canRedo: boolean
  historyLength: number
  /** What Apply would send as the plan spec, staged work aside; null for a part with no preparationId. */
  planSpec: PlanSpecStatement | null
  applying: boolean
  saveError: string | null
  movedTo: PartStage | null
  locked: boolean
  lockedTip: string | null
  closed: boolean
}

/** What the debug panel shows: the part as the quote reads it, the server's facts, and the page's state. */
export interface DebugSnapshot {
  part: {
    id: string
    stage: PartStage
    state: PartSummary['state']
    plan: PartSummary['plan']
    estimate: PartSummary['estimate']
    planned: boolean
    directionsPending: boolean
    stockVersion: number
  }
  /** The server's facts, or null until read — with why, where the read failed. */
  server: PartDebug | { error: string } | null
  ui: PlanUiState
}

/** The debug panel's snapshot, as one plain object: copied as JSON, listed as it is. Pure. */
export const debugSnapshot = (
  part: PartSummary,
  server: DebugSnapshot['server'],
  ui: PlanUiState,
): DebugSnapshot => ({
  part: {
    id: part.id,
    stage: part.stage,
    state: part.state,
    plan: part.plan,
    estimate: part.estimate,
    planned: part.planned,
    directionsPending: part.directionsPending,
    stockVersion: part.stockVersion,
  },
  server,
  ui,
})
