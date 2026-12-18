import { applyProcess, PROCESS_KEYS } from '@toolpath/quoting/inputs'
import type { StockProfileSummary } from '../api'
import { liveProcessSettings, type PartProfiles, type ProcessChoice } from '../profiles/part-inputs'
import { heldStockOf } from '../profiles/part-stock-editor'
import type { PartInputsHeld } from './plan-draft'

/** Stock a process never replaces: cut from a body of the file, or set to a fixed size. */
const keepsStock = (held: PartInputsHeld): boolean => {
  const mode = held.stock.policy?.mode
  return mode === 'body' || mode === 'fixedBox' || mode === 'fixedCylinder'
}

/**
 * A part's held inputs with a process picked in Plan Part: its material, machine, tool crib, stock
 * and DFM rule sets replaced by the process's (`applyProcess`), its crib entries and rule sets
 * first kept to those the workspace still has (`liveProcessSettings`); a setting the process leaves
 * unset (a null id, an empty crib) keeps the part's. The process's stock profile becomes the held
 * stock, its settings copied as any profile picked is (`heldStockOf`) — unless the part is cut from
 * a body or a fixed size, which stays. The process is recorded; nothing is saved until Apply.
 */
export const heldWithProcess = (
  held: PartInputsHeld,
  process: ProcessChoice,
  profiles: PartProfiles,
  stocks: ReadonlyArray<StockProfileSummary>,
): PartInputsHeld => {
  const keep = keepsStock(held)
  const settings = liveProcessSettings(process, profiles)
  const { stockProfileId, ...applied } = applyProcess(
    { ...held, stockProfileId: held.stock.profileId },
    settings,
    keep ? PROCESS_KEYS.filter((key) => key !== 'stockProfileId') : PROCESS_KEYS,
  )
  const stock =
    !keep && settings.stockProfileId
      ? heldStockOf({ profileId: stockProfileId ?? undefined }, held.stock, stocks)
      : held.stock
  return {
    ...applied,
    // A profile not among those loaded can't be copied: the stock stays as held.
    stock: typeof stock === 'string' ? held.stock : stock,
    processId: process.id,
  }
}
