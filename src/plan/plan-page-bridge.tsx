import { createContext, useContext, useEffect, useRef, type FC, type ReactNode } from 'react'
import type { ApplyResult } from './use-plan-draft'

/**
 * What the Plan page, while it is open, lends a status control moving its part on: whether edits
 * are held there, not yet applied, its Apply, and the confirm checklist. Moving a part forward
 * from the list or the bar with its Plan page open would otherwise confirm a plan not yet
 * applied, without the checklist's look (QF33–35); moved on to Review Plan, its edits are applied.
 */
export interface PlanPageHandle {
  partId: string
  /** Why the part can't move on yet, said to the person: edits not yet applied. Else null. */
  held: string | null
  /** The page's Apply of the edits held — as its button — while there are any to apply. Else null. */
  apply: (() => Promise<ApplyResult>) | null
  /** Show the confirm checklist. True to confirm; false when it was put away. */
  beforeConfirm: () => Promise<boolean>
}

/** Why the part can't be moved on yet: edits held are not the plan until they are applied. */
export const UNAPPLIED = 'Apply or discard your plan changes first.'

type Slot = { current: PlanPageHandle | null }

const Bridge = createContext<Slot | null>(null)

/** Where the open Plan page leaves its handle, for the status controls beside it. */
export const PlanPageBridge: FC<{ children: ReactNode }> = ({ children }) => {
  const slot = useRef<PlanPageHandle | null>(null)
  return <Bridge.Provider value={slot}>{children}</Bridge.Provider>
}

/**
 * The Plan page's side: lend the handle while mounted — the latest one, each render. Null lends
 * nothing: a part's page that is not the active one, whose handle the active page's replaces.
 */
export const useLendPlanPage = (handle: PlanPageHandle | null) => {
  const slot = useContext(Bridge)
  if (slot && handle) {
    slot.current = handle
  }
  const partId = handle?.partId ?? null
  useEffect(
    () => () => {
      if (partId !== null && slot?.current?.partId === partId) {
        slot.current = null
      }
    },
    [slot, partId],
  )
}

/** A status control's side: the open Plan page's handle for this part, or null, read when moving. */
export const usePlanPage = (): ((partId: string) => PlanPageHandle | null) => {
  const slot = useContext(Bridge)
  return (partId) => (slot?.current?.partId === partId ? slot.current : null)
}
