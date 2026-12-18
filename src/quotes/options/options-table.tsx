import { useEffect, useMemo, useState, type FC } from 'react'
import type { QuoteFileSummary } from '../../api'
import { onlyUnspecified, optionKey } from '../offer'
import { AssemblyBlock, type OpenState } from './assembly-block'
import type { OptionsAssembly } from './options-view'
import type { TableUi } from './part-block'
import { BAR_GRID, LABEL } from './styles'
import type { OfferActions } from './use-part-offers'

const CLOSED: OpenState = {
  openParts: new Set(),
  foldedAssemblies: new Set(),
  popover: null,
  details: null,
}

/** Unfold the first quoted part and select its first offered matrix cell in display order. */
const initialOpenState = (assemblies: Array<OptionsAssembly>, locked: boolean): OpenState => {
  const part = assemblies.find(({ noQuote, parts }) => !noQuote && parts.length > 0)?.parts[0]
  if (!part) {
    return CLOSED
  }
  const { offer, partId } = part
  const offered = new Set(offer.options.map(optionKey))
  const key =
    locked || onlyUnspecified(offer)
      ? undefined
      : offer.quantities
          .flatMap(({ id: quantityId }) =>
            offer.deliveries.map(({ id: deliveryId }) => optionKey({ quantityId, deliveryId })),
          )
          .find((key) => offered.has(key))
  return {
    ...CLOSED,
    openParts: new Set([partId]),
    details: key === undefined ? null : { partId, key },
  }
}

const toggled = (ids: ReadonlySet<string>, id: string): Set<string> => {
  const next = new Set(ids)
  if (!next.delete(id)) {
    next.add(id)
  }
  return next
}

/** A part folded or unfolded. Folding closes its Qty field, its checklist and its details. */
const withPartToggled = (state: OpenState, partId: string): OpenState => {
  const folding = state.openParts.has(partId)
  return {
    ...state,
    openParts: toggled(state.openParts, partId),
    popover: folding && state.popover?.id === partId ? null : state.popover,
    details: folding && state.details?.partId === partId ? null : state.details,
  }
}

/**
 * What is open on the page: which lines are unfolded, the one Qty field or delivery checklist,
 * and the one details panel.
 */
const useOpenState = (assemblies: Array<OptionsAssembly>, locked: boolean) => {
  const [state, setState] = useState(() => initialOpenState(assemblies, locked))
  // The table can mount a render before its offers arrive.
  if (state === CLOSED) {
    const initial = initialOpenState(assemblies, locked)
    if (initial !== CLOSED) {
      setState(initial)
    }
  }
  const ui = useMemo<TableUi>(
    () => ({
      toggle: (partId) => setState((current) => withPartToggled(current, partId)),
      unfold: (partId) =>
        setState((current) =>
          current.openParts.has(partId)
            ? current
            : { ...current, openParts: new Set(current.openParts).add(partId) },
        ),
      toggleAssembly: (assemblyId) =>
        setState((current) => ({
          ...current,
          foldedAssemblies: toggled(current.foldedAssemblies, assemblyId),
          popover: null,
          details: null,
        })),
      showPopover: (id, kind) =>
        setState((current) => {
          if (kind) {
            return { ...current, popover: { id, kind } }
          }
          return current.popover?.id === id ? { ...current, popover: null } : current
        }),
      showDetails: (partId, key) =>
        setState((current) => ({ ...current, details: key ? { partId, key } : null })),
    }),
    [],
  )
  const closeAll = useMemo(
    () => () =>
      setState((current) =>
        current.popover || current.details ? { ...current, popover: null, details: null } : current,
      ),
    [],
  )
  return { state, ui, closeAll }
}

/** Escape closes the details panel, unless a field kept the key to drop its own typing. */
const useEscape = (active: boolean, onEscape: () => void) => {
  useEffect(() => {
    if (!active) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        onEscape()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [active, onEscape])
}

/**
 * Every part's options under one header (Parts · Qty · Delivery · Price ea. · Total). A part folds
 * to one bar; open, it is a plain table while priced only at Unspecified lead time, a matrix
 * otherwise. See docs/specs/quote-options.md § The quote page.
 */
export const OptionsTable: FC<{
  assemblies: Array<OptionsAssembly>
  currency: string
  locked: boolean
  /** Hidden behind Preview as customer: whatever was open closes. */
  hidden: boolean
  notice: string | null
  quoteId: string
  files: ReadonlyArray<QuoteFileSummary>
  actions: OfferActions
}> = ({ assemblies, currency, locked, hidden, notice, quoteId, files, actions }) => {
  const { state, ui, closeAll } = useOpenState(assemblies, locked)
  useEscape(state.details !== null, closeAll)
  useEffect(() => {
    if (hidden) {
      closeAll()
    }
  }, [hidden, closeAll])

  return (
    <div className={hidden ? 'hidden' : 'text-sm text-gray-600 dark:text-zinc-100'}>
      {notice ? (
        <p role="alert" className="mb-2 text-sm text-danger">
          {notice}
        </p>
      ) : null}
      <div className={`${BAR_GRID} border-b border-gray-300 pb-2 dark:border-zinc-600 ${LABEL}`}>
        <span>Parts</span>
        <span>Qty</span>
        <span>Delivery</span>
        <span className="text-right">Price ea.</span>
        <span className="text-right">Total</span>
      </div>
      {assemblies.map((assembly) => (
        <AssemblyBlock
          key={assembly.id}
          assembly={assembly}
          currency={currency}
          locked={locked}
          state={state}
          quoteId={quoteId}
          files={files}
          actions={actions}
          ui={ui}
        />
      ))}
    </div>
  )
}
