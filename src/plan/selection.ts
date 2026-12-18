import { listsTag } from '@toolpath/plan/parts'
import { type PlanSetupView, rowsOf, tagKey } from '@toolpath/plan'
import type { FeatureHome } from './dfm-plan'
import type { PlanSelection } from './plan-tree'

/*
  What the Plan page has selected: a folder (or one of Toolpath's setups, in Results) and a feature,
  each on its own. The feature is what the right column's bottom section shows — the picker while
  which feature was meant is unknown, its details once chosen — and what the part lights.
*/

/** The feature selected: by tag, the face it was read from, and the other features read there. */
export interface SelectedFeature {
  /** Null for a face no feature includes. */
  tag: string | null
  /** The face clicked, where it was one. */
  region: number | null
  /** Every feature the click read, in the scope's order. */
  readings: ReadonlyArray<string>
  /** Whether `tag` is known to be the one meant: one reading, or one picked. */
  chosen: boolean
  /** Drawn alone on the part. */
  isolated: boolean
}

/** What is selected: a folder, a setup of Toolpath's (its index, in Results) or none, and a feature. */
export interface Selected {
  folder: string | number | null
  feature: SelectedFeature | null
}

/** The selection with `tag` picked among its readings. */
export const withChosen = (feature: SelectedFeature, tag: string): SelectedFeature => ({
  ...feature,
  tag,
  chosen: true,
})

/**
 * The tree's row for the selection: the selected feature in the selected folder where that folder
 * lists it, else in the folder it is pinned in (`homeOf`); none for a feature pinned nowhere.
 */
export const treeSelectionOf = (
  selected: Selected,
  folders: ReadonlyArray<PlanSetupView>,
  homeOf: (tag: string) => FeatureHome | null,
): PlanSelection | null => {
  const tag = selected.feature?.tag
  if (!tag) {
    return null
  }
  const folder = folders.find((each) => each.id === selected.folder)
  if (folder && listsTag(folder, tag)) {
    const row = rowsOf(folder).find((each) => tagKey(each.tag) === tagKey(tag))
    if (row) {
      return { setupId: folder.id, tag: row.tag }
    }
  }
  const home = homeOf(tag)
  return home ? { setupId: home.id, tag: home.tag } : null
}
