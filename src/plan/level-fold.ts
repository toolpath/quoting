import { useState } from 'react'
import { tagKey } from '@toolpath/plan'
import { PART_ROW } from './tree-rows'
import type { SelectedFeature } from './selection'

/** A fold's state and its toggle, as the box's header takes them. */
export interface LevelFold {
  open: boolean
  onToggle: () => void
}

/** A person's say over the box at a level, with nothing selected. */
interface LevelChoice {
  level: string
  open: boolean
}

/** The box opened over one feature: it stands for that feature, at that level. */
interface OpenOverFeature {
  level: string
  /** `featureKey` of the feature. */
  feature: string
  /** The face clicked to select it, or null: another reading of that click is no new selection. */
  region: number | null
}

/** The two apart, so opening the box over a feature does not change what it comes back to. */
interface LevelFoldChoices {
  atLevel: LevelChoice | null
  openOver: OpenOverFeature | null
}

/**
 * Which feature or bare face is selected, or null: another one is a new selection. In lower case, as
 * a flag and the report may spell a tag differently.
 */
export const featureKey = (feature: Pick<SelectedFeature, 'tag' | 'region'> | null) =>
  feature ? (feature.tag !== null ? tagKey(feature.tag) : `face:${String(feature.region)}`) : null

/**
 * Whether the top box is open at a level (`PART_ROW` or a folder's id) with a feature selected or
 * none. Left to itself: a folder open is being worked on, so it shows; the part, only once asked
 * for, unless `partOpen` says it has something to show at once; and any feature selected takes the
 * room, so the box folds. Opened over a feature, it stays open for that feature alone, and a new one
 * folds it again. Putting the feature down brings back what was there before it.
 */
export const levelOpen = (
  { atLevel, openOver }: LevelFoldChoices,
  level: string,
  feature: string | null,
  partOpen = false,
): boolean => {
  if (feature !== null) {
    return openOver?.level === level && openOver.feature === feature
  }
  return atLevel?.level === level ? atLevel.open : partOpen || level !== PART_ROW
}

const NO_CHOICES: LevelFoldChoices = { atLevel: null, openOver: null }

/**
 * The fold of the right column's top box. `held`, the box stays open and offers no fold: `fold` is
 * absent. `openLevel` is the part or a folder asked for, by its tree row or a refused input;
 * `keepOpen` is a feature about to be selected from a list in the box, which stays open to pick the
 * next; `reset` is the box as a page opening leaves it, for the part moving between Plan Part and
 * Review Plan.
 */
export const useLevelFold = ({
  level,
  feature,
  partOpen,
  held,
}: {
  level: string
  feature: Pick<SelectedFeature, 'tag' | 'region'> | null
  /** The part's box opens at once, with no feature selected: Review Plan, for its DFM flags. */
  partOpen: boolean
  held: boolean
}) => {
  const [choices, setChoices] = useState(NO_CHOICES)
  const key = featureKey(feature)
  const region = feature?.region ?? null
  // A say over a feature goes as the selection moves off it: selected again later, it folds as any
  // does. A reading picked among the same click's is the same selection, so the say follows it. A
  // say over a folder goes as the folder closes: opened again, it opens as any folder does.
  const over = choices.openOver
  const featureMoved = over !== null && over.feature !== key
  // The same face clicked again: a face, not none on both sides.
  const sameClick = region !== null && over?.region === region
  const folderGone =
    choices.atLevel !== null &&
    choices.atLevel.level !== PART_ROW &&
    choices.atLevel.level !== level
  if (featureMoved || folderGone) {
    setChoices({
      atLevel: folderGone ? null : choices.atLevel,
      openOver: !featureMoved ? over : sameClick && key !== null ? { ...over, feature: key } : null,
    })
  }
  const open = levelOpen(choices, level, key, partOpen)
  return {
    folded: !held && !open,
    fold: held
      ? undefined
      : ({
          open,
          onToggle: () =>
            setChoices((was) =>
              key === null
                ? { ...was, atLevel: { level, open: !open } }
                : { ...was, openOver: open ? null : { level, feature: key, region } },
            ),
        } satisfies LevelFold),
    // A folder opens left to itself, so only a fold chosen at that folder needs undoing; the part's
    // own choice stays while another folder opens.
    openLevel: (to: string) =>
      setChoices((was) =>
        to === PART_ROW || was.atLevel?.level === to
          ? { ...was, atLevel: { level: to, open: true } }
          : was,
      ),
    keepOpen: (tag: string) =>
      setChoices((was) => ({ ...was, openOver: { level, feature: tagKey(tag), region: null } })),
    reset: () => setChoices(NO_CHOICES),
  }
}
