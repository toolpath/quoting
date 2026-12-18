import { createContext, useContext } from 'react'

/*
  A split assembly's tree on its Plan page, as its shell (`PlanShell`) keeps it: one tree for as
  long as the assembly is shown, in both modes, with a place in it for every part. Each part's page
  — every one mounted, one active at most — draws its own subtree into its part's place; the active
  page draws its messages and coverage bar over the tree and its folder buttons under it, in the
  panel's head and foot, and assembly mode its messages in the head. Absent for a part alone ×1 and
  a page on its own, which draw their tree themselves.
*/

/** The part an assembly's Apply was refused for, and why: its row in the tree marked. */
export interface PartRefusal {
  partId: string
  reason: string
}

export interface TreeSlots {
  /** Where each part's subtree goes, by part id, once the tree is laid out. */
  slots: ReadonlyMap<string, HTMLElement>
  /** Over the tree, under the panel's top: the page's messages, and the active part's coverage bar. */
  head: HTMLElement | null
  /** Under the tree: the active part's folder buttons. */
  foot: HTMLElement | null
  /**
   * Make part `partId` the active one, at once: the reads' first, the viewer's part and the
   * address's (`?part=`). From another part its place in history is taken; from assembly mode a
   * place is added. Nothing for the part already active, or where the active part's leave rule
   * holds (`setLeaveRule`). Whether `partId` is the active part now.
   */
  activate: (partId: string) => boolean
  /**
   * The active part's leave rule (D-34), set by its page while it is active: true where it holds a
   * move to another part, as it holds opening another folder.
   */
  setLeaveRule: (rule: (() => boolean) | null) => void
  refused: PartRefusal | null
  setRefused: (refused: PartRefusal | null) => void
  /** Each part's mark, for its row's checkbox and Unmark: null before the file's bodies are read. */
  marking: TreeMarking | null
}

/**
 * Marking the assembly's shapes from its tree (`useShapeMarks`), as a part's row asks it, and a
 * body picked on the model shown in it.
 */
export interface TreeMarking {
  /** The shape part `partId` is made of, or null where it can't be told: no Unmark for it. */
  shapeOf: (partId: string) => number | null
  /** Why a mark can't be changed now — the revision closed, not in Plan Part, one under way — or null. */
  lockedTip: string | null
  /** Mark the shape (`marked`), or unmark it. */
  change: (shapeIndex: number, marked: boolean) => void
  /**
   * Select a body not quoted, by its shape, as it is picked on the model: its row brought into
   * view, lit a moment and its checkbox focused. Nothing is marked: that is its checkbox's.
   */
  reveal: (shapeIndex: number) => void
}

const TreeSlotsContext = createContext<TreeSlots | null>(null)

export const TreeSlotsProvider = TreeSlotsContext.Provider

/** The assembly's tree around this page, or null: a part alone ×1, or a page on its own. */
export const useTreeSlots = (): TreeSlots | null => useContext(TreeSlotsContext)

/** Said on what is carried over another part's subtree: it can't be dropped there. */
export const OTHER_PART = 'Setups and pins belong to one part'

/**
 * Whether `at`, a point in the window, is over another part's place in the assembly's tree than
 * the one `own` — an element of a part's subtree — is in. False outside an assembly's tree.
 */
export const overOtherPart = (own: Element | null, at: { x: number; y: number }): boolean => {
  const home = own?.closest('[data-part-id]') ?? null
  const tree = home?.closest('[data-assembly-tree]') ?? null
  if (!home || !tree) {
    return false
  }
  return [...tree.querySelectorAll('[data-part-id]')].some((place) => {
    if (place === home) {
      return false
    }
    const box = place.getBoundingClientRect()
    return at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom
  })
}
