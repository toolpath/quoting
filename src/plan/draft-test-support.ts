import {
  type CustomFeature,
  type DraftFeature,
  type DraftPlan,
  type DraftSetup,
  framesOf,
  isTagFeature,
  type PlanDirection,
  sameDirection,
  type SetupProcess,
  type Workholding,
} from '@toolpath/plan'

/*
  Drafts as the plan tests build them: a 3 axis setup, the most common setup there is.
*/

/** A 3 axis setup, `id`, facing `direction` on the mill, stating `features`. */
export const threeAxisSetup = (
  id: string,
  direction: PlanDirection,
  features: Array<string> = [],
  name = id,
): DraftSetup => ({
  id,
  name,
  machineProfileId: 'mill',
  toolCrib: [],
  workholding: 'syntheticVise',
  process: '3axis',
  direction,
  features: features.map((tag) => ({ tag })),
})

/** The ids of some setups, in order. */
export const setupIdsOf = (setups: ReadonlyArray<DraftSetup> = []): Array<string> =>
  setups.map((setup) => setup.id)

/**
 * A setup as the older plan tests wrote one: a folder facing its way, its features, and the
 * frames inside it (`groups`, each a tilt with a way of its own; one with none follows the setup
 * and its features are the setup's). Read into setups by `setupsOfFolders`, and back by
 * `foldersOf`.
 */
export interface Folder {
  id: string
  name: string
  direction: PlanDirection
  features?: Array<string>
  custom?: Array<CustomFeature>
  process?: SetupProcess | null
  /** How it is held; absent, alternately a vise and a vacuum table (`setupsOfFolders`). */
  workholding?: Workholding
  groups?: Array<Partial<Folder> & { id: string; name: string }>
}

/**
 * Folders as setups, all on no machine with no crib: each 3 axis, or 3+2 where it says so or holds
 * tilts — held alternately in a vise and on a vacuum table, so no two are one run and any may face
 * a way another does. A tilt's features are stated from its direction.
 */
export const setupsOfFolders = (folders: ReadonlyArray<Folder>): Array<DraftSetup> =>
  folders.map((folder, at) => {
    const tilts = (folder.groups ?? []).filter((group) => group.direction)
    const following = (folder.groups ?? []).filter((group) => !group.direction)
    const process =
      folder.process && folder.process !== '3axis'
        ? folder.process
        : tilts.length > 0
          ? '3+2'
          : '3axis'
    const stated = (group: Partial<Folder>, direction?: PlanDirection): Array<DraftFeature> => [
      ...(group.features ?? []).map((tag) => (direction ? { tag, direction } : { tag })),
      ...(group.custom ?? []).map((custom) => (direction ? { custom, direction } : { custom })),
    ]
    return {
      id: folder.id,
      name: folder.name,
      machineProfileId: '',
      toolCrib: [],
      workholding: folder.workholding ?? (at % 2 === 0 ? 'syntheticVise' : 'vacuumTable'),
      process,
      direction: folder.direction,
      features: [
        ...stated(folder),
        ...following.flatMap((group) => stated(group)),
        ...tilts.flatMap((group) => stated(group, group.direction)),
      ],
    }
  })

/** Folders as a plan (`setupsOfFolders`), Toolpath free to add setups after them. */
export const planOfFolders = (folders: ReadonlyArray<Folder>): DraftPlan => ({
  setups: setupsOfFolders(folders),
  mayAddSetups: true,
})

/**
 * Folders as a plan (`planOfFolders`), every setup held in a vise on `machineProfileId`: one group,
 * as `setupGroupsOf` reads it — no two may face one way.
 */
export const planInAViseOf = (
  folders: ReadonlyArray<Folder>,
  machineProfileId = 'mill',
): DraftPlan => ({
  setups: setupsOfFolders(folders).map((setup) => ({
    ...setup,
    machineProfileId,
    workholding: 'syntheticVise',
  })),
  mayAddSetups: true,
})

/**
 * A draft's setups as folders (`Folder`): what the older plan tests read of what was saved — the
 * features cut from a setup's own direction, and each other direction's as a group, by frame.
 */
export const foldersOf = (
  draft: { setups: ReadonlyArray<DraftSetup> } | null | undefined,
): Array<Required<Pick<Folder, 'id' | 'name' | 'direction' | 'features' | 'groups'>> & Folder> =>
  (draft?.setups ?? []).map((setup) => {
    const own = setup.features.filter((feature) => !feature.direction)
    const tags = (features: ReadonlyArray<DraftFeature>) =>
      features.flatMap((feature) => (isTagFeature(feature) ? [feature.tag] : []))
    const custom = (features: ReadonlyArray<DraftFeature>) =>
      features.flatMap((feature) => (isTagFeature(feature) ? [] : [feature.custom]))
    const customOf = (features: ReadonlyArray<DraftFeature>) =>
      custom(features).length > 0 ? { custom: custom(features) } : {}
    return {
      id: setup.id,
      name: setup.name,
      direction: setup.direction,
      features: tags(own),
      ...customOf(own),
      ...(setup.process === '3axis' ? {} : { process: setup.process }),
      groups: framesOf(setup)
        .filter((frame) => !sameDirection(frame.direction, setup.direction))
        .map((frame) => ({
          id: frame.id,
          name: frame.name,
          direction: frame.direction,
          features: tags(frame.features),
          ...customOf(frame.features),
          groups: [],
        })),
    }
  })
