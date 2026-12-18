import { type DraftSetup, holdsFor } from '@toolpath/plan'
import { estimateResponseOf } from '../../src/estimate/adapter'

/**
 * The baseline with Toolpath's setups grouped into the draft's holds (`holdsFor`): each of
 * Toolpath's setups belongs to the stated setup it came from, so a 3+2 setup is one hold — one
 * fixture to charge for — however many tilts it has, or setups Toolpath split it into; on a plan
 * made before Engine API 1.53, its setups match the draft's by direction, as they were sent then.
 * Without a draft there is nothing to group, and each of Toolpath's setups is its own.
 *
 * Each hold keeps the machine it runs on, whose tool-change time it is priced at: its setup's, or
 * for a setup Toolpath added, the last stated setup's, as the Engine plans it. One on no machine
 * names none, and is priced at the part's.
 */
export const withHolds = (
  baseline: Record<string, unknown>,
  setups: ReadonlyArray<DraftSetup> | null,
): Record<string, unknown> => {
  const { holds: _was, ...rest } = baseline
  const response = estimateResponseOf(baseline)
  if (!setups || !response) {
    return rest
  }
  const machineOf = new Map(setups.map((setup) => [setup.id, setup.machineProfileId]))
  const last = setups.at(-1)?.machineProfileId
  const holds = holdsFor(setups, response.setups).map((hold) => {
    const machineProfileId = machineOf.get(hold.key) ?? last
    return machineProfileId ? { ...hold, machineProfileId } : hold
  })
  return { ...rest, holds }
}

/** The machines a baseline's holds run on, none for one kept before holds named theirs. */
export const holdMachineIds = (
  baseline: Record<string, unknown> | null | undefined,
): Array<string> =>
  (estimateResponseOf(baseline)?.holds ?? []).flatMap((hold) => hold.machineProfileId ?? [])
