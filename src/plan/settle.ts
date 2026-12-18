import type { DraftSetup, DropAt } from '@toolpath/plan'
import { assignmentOf } from '@toolpath/plan/parts'
import type { PlanSelection } from './plan-tree'
import { dropRowOf, isTopDrop, rowOfFeature, setupOfRow } from './tree-rows'
import type { Carried } from './use-folder-drag'

/**
 * Where a drop lands, as the page opens it: the moved setup (FLD29), or the 3+2 setup it became
 * frames of, or a moved row's setup — its frame, in a 3+2 setup — with the row selected. `landed`
 * is the plan the drop made.
 */
export const dropArrival = (
  carried: Carried,
  landed: ReadonlyArray<DraftSetup>,
  at: DropAt,
): { target: string; selection: PlanSelection | null } => {
  if (carried.kind === 'folder') {
    // A setup that became frames of the setup it was dropped in is gone: that setup opens.
    const joined = !landed.some((setup) => setup.id === carried.id) && !isTopDrop(at)
    return { target: joined ? setupOfRow(landed, at.id) : carried.id, selection: null }
  }
  const home = assignmentOf(landed, carried.tag)
  const target =
    home === null ? dropRowOf(at) : rowOfFeature(landed, home.setupId, { tag: home.tag })
  return { target, selection: { setupId: target, tag: carried.tag } }
}
