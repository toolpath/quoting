import type { DraftAction, DraftSetup, PlanDirection, PlanRules } from '@toolpath/plan'
import { tryActions, type DraftStep } from './edit-together'
import type { PlanDraft } from './plan-draft'

/*
  A new setup while its Z axis is picked (D-90): the settings changed on its card are held, not in
  the plan, and made with the setup once it is added. The page keeps them; what they make is here.
*/

/**
 * The way a new setup's card stands in for until its Z axis is picked: one no setup faces, so a
 * setting changed there is never refused for a direction not picked yet. Never shown or sent.
 */
export const STAND_IN: PlanDirection = {
  x: 1 / Math.sqrt(14),
  y: 2 / Math.sqrt(14),
  z: 3 / Math.sqrt(14),
}

/**
 * A setting changed on a setup's card: its edit, made of the setup as it is when it is made — on a
 * new setup's card, held till the setup is added (D-90).
 */
export type SetupSetting = (setupId: string, setup: DraftSetup | undefined) => DraftAction

/** A new setup: the id it is given, the setup it goes after, copying it (null, last), its settings. */
interface NewSetup {
  id: string
  afterId: string | null
  settings: ReadonlyArray<SetupSetting>
}

/** A held setting as a step of the edits adding setup `id`: made of the setup as it is then. */
const settingStep =
  (setting: SetupSetting, id: string): DraftStep<PlanDraft> =>
  (at) =>
    setting(
      id,
      at.setups.find((each) => each.id === id),
    )

/**
 * The edits that add a new setup to `setups`, in order. With settings held it is added facing
 * `STAND_IN`, given them, then turned to `direction`: a way is taken or not in the group of setups
 * its settings put it in (D-52). With none it is added facing `direction` outright. Without a
 * `direction`, none picked yet, it is left facing `STAND_IN`.
 */
export const newSetupSteps = (
  setups: ReadonlyArray<DraftSetup>,
  { id, afterId, settings, direction }: NewSetup & { direction?: PlanDirection },
): [DraftAction, ...Array<DraftStep<PlanDraft>>] => {
  const after = setups.findIndex((each) => each.id === afterId)
  const add = (facing: PlanDirection): DraftAction => ({
    kind: 'addSetup',
    direction: facing,
    id,
    ...(after >= 0 ? { index: after + 1 } : {}),
  })
  if (direction && settings.length === 0) {
    return [add(direction)]
  }
  return [
    add(STAND_IN),
    ...settings.map((setting) => settingStep(setting, id)),
    ...(direction ? [{ kind: 'setDirection' as const, setupId: id, direction }] : []),
  ]
}

/**
 * A new setup as its card shows it before its Z axis is picked, and the settings held that it takes
 * on `draft` as it is now: each made of the setup as the ones before leave it, one the plan refuses
 * there (an Undo since changed the setup it copies) left out. Null where no setup can be added.
 */
export const previewNewSetup = (
  draft: PlanDraft,
  made: NewSetup,
  rules: PlanRules,
): { setup: DraftSetup; settings: Array<SetupSetting> } | null => {
  const [add, ...steps] = newSetupSteps(draft.setups, made)
  const added = tryActions(draft, [add], rules)
  if ('refused' in added) {
    return null
  }
  let at = added.draft
  // A step for each setting, in order: no direction is picked yet.
  const settings = made.settings.filter((_, index) => {
    const tried = tryActions(at, steps.slice(index, index + 1), rules)
    if ('refused' in tried) {
      return false
    }
    at = tried.draft
    return true
  })
  const setup = at.setups.find((each) => each.id === made.id)
  return setup ? { setup, settings } : null
}
