import { useMemo, useState } from 'react'
import { PART_ROW } from './tree-rows'
import { withChosen, type Selected, type SelectedFeature } from './selection'

/** A folder as the selection names it: a folder's id, or in Results a setup's index. */
type Folder = string | number

/**
 * The page's selection (`Selected`): the folder from what the page has open — `openId` in
 * Constraints (`PART_ROW` is none; Ignore's marker stays), the open setup in Results — and the one
 * feature the hook keeps. A feature keeps its tag as the report spells it, read through the model,
 * which may come after it is selected.
 *
 * A feature selected anywhere but on the part — a tree row, a list row, a DFM flag, the Feature
 * section's folder badge — is selected the one way (`selectFeature`), and the folder follows it:
 * the open one where it `holds` the feature, else the feature's `homeFolderOf`, else the folder
 * stays as it is. The page's views follow the selection.
 */
export const useSelection = ({
  featureOf,
  openId,
  openSetup,
  inResults,
  holds,
  homeFolderOf,
  selectionOf,
  openFolder,
  openResultSetup,
  clearFrame,
  isolable = () => true,
}: {
  /** A feature by tag in any case: the report's spelling of it. */
  featureOf: (tag: string) => { tag: string } | null
  openId: string
  openSetup: number | null
  inResults: boolean
  /** Whether a folder holds a feature: pins it, or in Results machines it. */
  holds: (folder: Folder, tag: string) => boolean
  /** Where a feature lives in the view: the folder it is pinned in, or the setup that machines it. */
  homeFolderOf: (tag: string) => Folder | null
  /** A feature selected by tag, nothing edited, as read from `folder`. */
  selectionOf: (tag: string, folder: Folder | null) => Omit<SelectedFeature, 'isolated'>
  /** Open a folder of the tree, or the part (`PART_ROW`). */
  openFolder: (id: string) => void
  /** Open one of Toolpath's setups in Results, or none. */
  openResultSetup: (idx: number | null) => void
  /** Put down the zoom asked for: a new feature is looked at as the part stands. */
  clearFrame: () => void
  /** Whether a feature can be drawn alone; one that cannot ends Isolate as it is selected. */
  isolable?: (tag: string) => boolean
}) => {
  const [kept, setFeature] = useState<SelectedFeature | null>(null)
  const folder = inResults ? openSetup : openId === PART_ROW ? null : openId
  const selected = useMemo(
    (): Selected => ({
      folder,
      feature: kept && {
        ...kept,
        tag: kept.tag === null ? null : (featureOf(kept.tag)?.tag ?? kept.tag),
      },
    }),
    [folder, kept, featureOf],
  )
  const open = (id: Folder | null) => {
    if (typeof id === 'number') {
      openResultSetup(id)
    } else if (id !== null) {
      openFolder(id)
    } else if (inResults) {
      openResultSetup(null)
    } else {
      openFolder(PART_ROW)
    }
  }
  /**
   * Take `next` as the feature, or none, the folder left as it is; Isolate stays as it was, but on
   * a feature that cannot be drawn alone (`isolable`).
   */
  const placeFeature = (next: Omit<SelectedFeature, 'isolated'> | null) => {
    clearFrame()
    setFeature(
      (was) =>
        next && {
          ...next,
          isolated: (was?.isolated ?? false) && (next.tag === null || isolable(next.tag)),
        },
    )
  }
  return {
    selected,
    /** Open a folder (a setup's index in Results), or none: its own row. The feature goes. */
    selectFolder: (id: Folder | null) => {
      setFeature(null)
      open(id)
    },
    /**
     * Select a feature by tag — at `region`, a face of it a list row names — or with null put it
     * down, the folder left. A feature takes the folder along: `in`, where the pick names one (a
     * tree row's); else the open one stays where it holds the feature, else the feature's home
     * opens; with none, the folder stays as it is. The feature selected already keeps its
     * selection — the face it was read from — and only the folder moves;
     * a `region` named still becomes its face, so the list row named opens.
     */
    selectFeature: (
      tag: string | null,
      { region, in: named }: { region?: number | null; in?: Folder | null } = {},
    ) => {
      if (tag === null) {
        placeFeature(null)
        return
      }
      const home =
        named !== undefined
          ? named
          : folder !== null && holds(folder, tag)
            ? folder
            : homeFolderOf(tag)
      const next = home ?? folder
      if (next !== folder) {
        open(next)
      }
      if (kept?.tag?.toLowerCase() === tag.toLowerCase()) {
        if (region !== undefined) {
          setFeature((was) => was && { ...was, region })
        }
        return
      }
      placeFeature({ ...selectionOf(tag, next), region: region ?? null })
    },
    /**
     * Take a feature as a click on the part reads it, or as an edit lands it — an Ignore click, a
     * pick re-targeting it, a drop arriving in its folder: the folder is left as it is.
     */
    placeFeature,
    /** Put back a feature as it was, Isolate and all — a tour ending — the folder left as it is. */
    restore: (feature: SelectedFeature | null) => setFeature(feature),
    /** Take `tag` as the feature meant among the readings. */
    chooseReading: (tag: string) => setFeature((was) => (was ? withChosen(was, tag) : was)),
    toggleIsolate: () => setFeature((was) => (was ? { ...was, isolated: !was.isolated } : was)),
  }
}
