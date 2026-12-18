import type { Axis2, PartCollectionItem, PartModel, ViewerTheme } from '@toolpath/viewer'
import type { AssemblyBody } from '../api'

/*
  How an assembly's parts look in the viewer, each one mesh of its own in a `PartCollection`. Pure
  and type-only toward the package, so it is tested without three.js; `assembly-parts.tsx` draws it.
*/

/**
 * One copy of a part where its file puts it: a body of the part's shape (`body`), placed the `n`th
 * time the file places that body. Null `body` for the one copy drawn at the identity while the
 * file's bodies are read, or where they could not be.
 */
export interface AssemblyCopy {
  body: number | null
  n: number
  placement: Axis2
  /**
   * The copy the part's own page draws, its own mesh: the first copy of the body the part was made
   * of (`ownPartId`), or its one copy while the bodies are read.
   */
  own: boolean
  /** The parts cut from this copy: its body's, on its body's first copy only. */
  stockFor: ReadonlyArray<string>
}

/**
 * A part of the assembly as the viewer is handed it, or a body of its file not quoted: its
 * analysis, count and copies.
 */
export interface AssemblyModel {
  /** The part's id; for a shape with no part, `shapeItemId` of it. */
  id: string
  model: PartModel
  /** Its count per assembly: 0 is a part not made, above 1 its copies. */
  count: number
  /** Where each copy of it is drawn, in body order: always at least one. */
  copies: ReadonlyArray<AssemblyCopy>
  /**
   * The shape of the file it is, null where the file's bodies don't say yet: what its colour is
   * given by, and what a pick on a body selects.
   */
  shapeIndex: number | null
  /** A body not quoted — a shape with no part, or a part not marked — drawn as a body. */
  body: boolean
}

/** The item id of a shape of the file with no part: drawn as a body. */
export const shapeItemId = (shapeIndex: number): string => `shape:${shapeIndex}`

/**
 * Where a body loaded: every copy before the Engine placed them. The server's `IDENTITY_PLACEMENT`
 * (`server/lib/engine.ts`) is the same: the server and the browser share no module, so each keeps
 * its own.
 */
export const IDENTITY: Axis2 = {
  location: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
}

/** A vector as text, each value rounded to `step` — and its zero unsigned. */
const vectorKey = ({ x, y, z }: Axis2['axis'], step: number): string =>
  [x, y, z].map((value) => Math.round(value / step) + 0).join(',')

/**
 * The placement as text, so two copies placed alike count as one: alike to a millionth of a
 * millimetre and a billionth of a direction, for the Engine's float noise (`-2.999999999999965`
 * for -3, `-4.16e-17` for 0).
 */
export const placementKey = ({ location, axis, refDirection }: Axis2): string =>
  [vectorKey(location, 1e-6), vectorKey(axis, 1e-9), vectorKey(refDirection, 1e-9)].join('|')

const IDENTITY_KEY = placementKey(IDENTITY)

/** Whether the copy sits where its body loaded: where the part's own page draws it. */
export const isIdentity = (placement: Axis2): boolean => placementKey(placement) === IDENTITY_KEY

/** A part's one copy at the identity, while its file's bodies are not read. */
const ALONE: ReadonlyArray<AssemblyCopy> = [
  { body: null, n: 0, placement: IDENTITY, own: true, stockFor: [] },
]

/**
 * The part's copies, from its file's bodies: each placement of each body of its shape, in body
 * order. Copies placed alike are one — so a file read before placements, whose copies all sit at
 * the identity, is drawn once — taking the stock of those they stand for, and being the part's own
 * copy where one of them is; where no body is the one the part was made of, its copy at the
 * identity is its own. One copy at the identity, its own, while the bodies are not read (`null`),
 * or where none is the part's.
 */
export const copiesOf = (
  partId: string,
  bodies: ReadonlyArray<AssemblyBody> | null,
): ReadonlyArray<AssemblyCopy> =>
  placedCopies(
    (bodies ?? []).filter((body) => body.partId === partId),
    (body) => body.ownPartId === partId,
    true,
  )

/**
 * The copies of a shape with no part, from its file's bodies, as `copiesOf` places a part's: none
 * its own, since no page draws it.
 */
export const shapeCopiesOf = (
  shapeIndex: number,
  bodies: ReadonlyArray<AssemblyBody> | null,
): ReadonlyArray<AssemblyCopy> => {
  const copies = placedCopies(
    (bodies ?? []).filter((body) => body.shapeIndex === shapeIndex),
    () => false,
    false,
  )
  return copies === ALONE ? [{ ...ALONE[0]!, own: false }] : copies
}

/**
 * Each placement of `bodies`, alike ones as one, `own` where its body is (`ownBody`) and it is the
 * body's first; with `identityOwn`, the copy at the identity where no body is.
 */
const placedCopies = (
  bodies: ReadonlyArray<AssemblyBody>,
  ownBody: (body: AssemblyBody) => boolean,
  identityOwn: boolean,
): ReadonlyArray<AssemblyCopy> => {
  const copies = new Map<string, AssemblyCopy>()
  for (const body of bodies) {
    body.placements.forEach((placement, n) => {
      // A stock body is one copy taken off its shape's count: its first.
      const stockFor = n === 0 ? body.stockFor : []
      const own = n === 0 && ownBody(body)
      const key = placementKey(placement)
      const held = copies.get(key)
      copies.set(
        key,
        held
          ? { ...held, own: held.own || own, stockFor: [...held.stockFor, ...stockFor] }
          : { body: body.index, n, placement, own, stockFor },
      )
    })
  }
  // No body the part was made of: its copy at the identity is its own, as its page draws it.
  const atIdentity = copies.get(IDENTITY_KEY)
  if (identityOwn && atIdentity && !Array.from(copies.values()).some(({ own }) => own)) {
    copies.set(IDENTITY_KEY, { ...atIdentity, own: true })
  }
  return copies.size > 0
    ? Array.from(copies.values()).sort((a, b) => {
        const byBody = (a.body ?? 0) - (b.body ?? 0)
        return byBody !== 0 ? byBody : a.n - b.n
      })
    : ALONE
}

/**
 * A copy's item id: the part's own id for its own copy, before the bodies are read and after, so
 * it is not drawn afresh as they land; its body and its number among the body's copies for the rest.
 */
export const copyId = (partId: string, { body, n, own }: AssemblyCopy): string =>
  own ? partId : `${partId}:${String(body)}:${n}`

/** What an item takes beside its id, model and mesh: how it looks and whether it answers. */
type Appearance = Omit<PartCollectionItem, 'id' | 'model' | 'geometry'>

/** A part not made (count 0), in assembly mode: among the parts, but plainly not one of those made. */
export const NOT_MADE_OPACITY = 0.35

/**
 * The stock body's copy in the assembly round the part planned: more solid than the rest of it, and
 * amber, so the stock body stands out among them.
 */
export const STOCK_OPACITY = 0.6
const STOCK_THEME: Partial<ViewerTheme> = { part: 0xf59e0b, edgeOpacity: 0.5 }

/**
 * The copy the part being planned is cut from: of the assembly round it — behind, uncut and taking
 * no pick — but more solid than the rest of it, and amber, so the stock body stands out among them.
 */
export const STOCK_APPEARANCE: Appearance = { opacity: STOCK_OPACITY, theme: STOCK_THEME }

/**
 * Another copy while a part is planned (part mode): of the assembly round the part, which the
 * viewer draws faded, solid, behind it and uncut (`ASSEMBLY_APPEARANCE`), takes no hover or pick,
 * and leaves out of framing. In its part's `color`, as in assembly mode, keeping the assembly's
 * opacity — or the stock body, in amber, where it is that (`STOCK_APPEARANCE`).
 */
export const partModeAppearance = (stock: boolean, color: number): Appearance =>
  stock ? STOCK_APPEARANCE : { theme: { part: color } }

/**
 * A part in assembly mode: in its own colour, lit under the pointer, and picked to plan it. A part
 * not made is shown faded among them. Where two share a surface the earlier in the list is drawn.
 */
export const overviewAppearance = (
  { count }: Pick<AssemblyModel, 'count'>,
  color: number,
  index: number,
): Appearance => ({
  theme: { part: color },
  opacity: count === 0 ? NOT_MADE_OPACITY : 1,
  display: 'solid',
  depthLayer: index,
  hover: true,
})

/**
 * A body of the file not quoted (`AssemblyModel.body`): a pale neutral grey, whatever the parts'
 * colours, with dark edges drawn strong, so it reads as a body to mark rather than a part — and,
 * nearly solid, not as a part not made, which is faded in its own colour.
 */
export const BODY_OPACITY = 0.85
export const BODY_THEME: Partial<ViewerTheme> = { part: 0xd4d4d8, edge: 0x3f3f46, edgeOpacity: 0.9 }

/** A body not quoted in assembly mode: lit under the pointer, and picked to mark it a part. */
export const bodyAppearance = (index: number): Appearance => ({
  theme: BODY_THEME,
  opacity: BODY_OPACITY,
  display: 'solid',
  depthLayer: index,
  hover: true,
})

/** A body not quoted round the part planned: of the assembly, in the body's grey and edges. */
export const BODY_PART_MODE: Appearance = { theme: BODY_THEME }

/**
 * How many copies of a body its file places: each of its placements, one at least. A shape's are
 * its bodies' summed, wherever its copies are counted — the tree's ×N and the viewer's label alike.
 */
export const bodyCopies = (body: Pick<AssemblyBody, 'placements'>): number =>
  Math.max(1, body.placements.length)

/** A part's count as its name is followed by it, in the tree and the toolbar: above 1 only. */
export const countLabel = (count: number): string | null => (count > 1 ? `×${count}` : null)

/**
 * A part's label in the viewer, over its first copy: its count, where its copies drawn don't
 * show it — a count the shop set over the file's, say. None for a part not made, or one whose
 * every copy is drawn.
 */
export const copiesLabel = (count: number, copies: number): string | null =>
  count > 0 && count !== copies ? `×${count}` : null
