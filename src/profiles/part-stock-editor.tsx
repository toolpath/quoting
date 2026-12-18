import { Button } from '@toolpath/ui'
import { useEffect, useRef, useState, type FC } from 'react'
import { parseStock, sameStock, stockBodyIndexOf } from '@toolpath/quoting/inputs'
import type { PartInputsHeld, StockProfileSummary } from '../plan/plan-draft'
import type { StockSize } from '../estimate/adapter'
import { Note } from '../common/note'
import { StockBodyPicker, stockBodyChoices, type StockBodies } from '../plan/stock-body-picker'
import { fallbackStockProfile } from './part-inputs'
import { StockInputFields, type StockSelection } from './stock-input-fields'

/** A part's stock as the Plan page holds it: the policy, and the profile it was copied from. */
export type HeldStock = PartInputsHeld['stock']

/** Whether two stocks are the same: the policy compared whatever its key order, and its profile. */
export const sameHeldStock = (a: HeldStock, b: HeldStock): boolean =>
  sameStock(a.policy, b.policy) && a.profileId === b.profileId

/**
 * The fields' selection for the stock held. An automatic stock as applied reads as the part's saved
 * settings (`savedPolicy`), kept though its profile has changed or gone; one chosen since reads as
 * its profile.
 */
export const stockSelectionOf = (held: HeldStock, applied: HeldStock): StockSelection => {
  const { policy } = held
  if (policy?.mode === 'fixedBox' || policy?.mode === 'fixedCylinder') {
    return { stock: policy }
  }
  return {
    profileId: held.profileId ?? undefined,
    ...(policy && policy.mode !== 'body' && sameHeldStock(held, applied)
      ? { savedPolicy: policy }
      : {}),
  }
}

/**
 * The stock profile a part naming none takes (`fallbackStockProfile`: the workspace's first by
 * name), its settings copied, as a new part takes them; null before they are read.
 */
export const defaultHeldStock = (
  profiles: ReadonlyArray<StockProfileSummary>,
): HeldStock | null => {
  const profile = fallbackStockProfile(profiles)
  return profile ? { policy: profile.settings, profileId: profile.id } : null
}

/** The kind of stock a selection is: what its mode reads. */
const kindOf = (selection: StockSelection) => selection.stock?.mode ?? 'automatic'

/**
 * The stock a selection asks for, or why it can't be held: a fixed blank as given, the saved
 * settings as applied, or a profile's settings copied as they are now.
 */
export const heldStockOf = (
  selection: StockSelection,
  applied: HeldStock,
  profiles: ReadonlyArray<StockProfileSummary>,
): HeldStock | string => {
  if (selection.stock) {
    const parsed = parseStock(selection.stock)
    return typeof parsed === 'string' ? parsed : { policy: parsed, profileId: null }
  }
  if (selection.savedPolicy) {
    return applied
  }
  const profile = profiles.find((each) => each.id === selection.profileId)
  return profile ? { policy: profile.settings, profileId: profile.id } : 'Choose stock settings.'
}

/**
 * The part's stock, edited inline in the Plan page's part details. Each change that makes a stock is
 * held at once (`onChange`) — previewed on the part, sent with the plan's Apply; one that does not is
 * said here and never held, and `onProblem` says so to the page, which greys Apply until it is put
 * right. Done closes it; there is nothing of its own to save or cancel.
 *
 * Where the part can be cut from another body of its file (`bodies`, offered), From body is one of
 * its modes: chosen, the body picker stands in for the inputs, and the stock held is the body once
 * one is picked. Another mode chosen from a body starts from what a new part's stock is.
 */
export const PartStockEditor: FC<{
  /** The stock as held, and as applied. */
  held: HeldStock
  applied: HeldStock
  /** The workspace's stock profiles, a chosen one's settings copied from. */
  profiles: ReadonlyArray<StockProfileSummary>
  sizeMm: StockSize | null
  disabled: boolean
  onChange: (stock: HeldStock) => void
  onProblem: (problem: string | null) => void
  onDone: () => void
  /** The file's bodies, for a part of a split assembly; absent, From body is not offered. */
  bodies?: StockBodies
}> = ({ held, applied, profiles, sizeMm, disabled, onChange, onProblem, onDone, bodies }) => {
  /** A selection that makes no stock, shown as given until it is put right. */
  const [invalid, setInvalid] = useState<{ selection: StockSelection; problem: string } | null>(
    null,
  )
  /** The stock this editor last held, and how many times the stock moved under it since. */
  const mine = useRef(held)
  const [moved, setMoved] = useState(0)
  /** From body chosen, no body picked yet: the stock held stays as it was until one is. */
  const [choosingBody, setChoosingBody] = useState(false)
  const heldBody = stockBodyIndexOf(held.policy)
  // Moved from outside — Undo, Discard, the plan taken from another tab — the fields show the stock
  // as held now, and what was typed that made none is let go.
  useEffect(() => {
    if (!sameHeldStock(held, mine.current)) {
      mine.current = held
      setInvalid(null)
      onProblem(null)
      setChoosingBody(false)
      setMoved((n) => n + 1)
    }
  }, [held, onProblem])
  const hold = (next: HeldStock) => {
    setInvalid(null)
    onProblem(null)
    mine.current = next
    onChange(next)
  }
  const choose = (selection: StockSelection) => {
    if (choosingBody) {
      setChoosingBody(false)
      // Back to the mode held, no body picked: nothing changes. A body held is no such mode.
      if (heldBody === null && kindOf(selection) === kindOf(stockSelectionOf(held, applied))) {
        return
      }
    }
    const next = heldStockOf(selection, applied, profiles)
    if (typeof next === 'string') {
      setInvalid({ selection, problem: next })
      onProblem(next)
      return
    }
    hold(next)
  }
  const offered =
    bodies !== undefined &&
    (heldBody !== null ||
      (bodies.offered &&
        bodies.bodies !== null &&
        stockBodyChoices(bodies.bodies, bodies.partId, bodies.parts).some(
          (choice) => !choice.disabled,
        )))
  return (
    <form
      aria-label="Edit stock"
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        onDone()
      }}
    >
      <StockInputFields
        key={moved}
        compact
        value={invalid?.selection ?? stockSelectionOf(held, applied)}
        onChange={choose}
        sizeMm={sizeMm}
        disabled={disabled}
        fromBody={
          offered
            ? {
                // Another mode chosen that makes no stock yet shows as chosen, not the body held.
                active: choosingBody || (heldBody !== null && invalid === null),
                // What was typed that made no stock is let go: the stock held, never invalid, stands.
                onChoose: () => {
                  setChoosingBody(true)
                  setInvalid(null)
                  onProblem(null)
                },
                children: (
                  <StockBodyPicker
                    stockBodies={bodies}
                    value={heldBody}
                    disabled={disabled}
                    onChoose={(policy) => {
                      setChoosingBody(false)
                      hold({ policy, profileId: null })
                    }}
                  />
                ),
              }
            : undefined
        }
      />
      {invalid ? (
        <Note kind="hint" role="alert" className="text-xs">
          {invalid.problem}
        </Note>
      ) : null}
      <div className="flex justify-end border-t border-gray-100 pt-3 dark:border-zinc-800">
        <Button type="submit" variant="secondary">
          Done
        </Button>
      </div>
    </form>
  )
}
