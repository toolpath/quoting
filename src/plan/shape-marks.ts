import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { markAllShapes, markShape, unmarkShape, type AssemblyBody } from '../api'
import { withUnsendRetry } from '../common/with-confirm-retry'
import { bodyCopies } from '../viewer/assembly-items'

/*
  Marking an assembly's shapes on its Plan page (`docs/specs/assemblies.md`, Lifecycle): a shape is
  a body until the shop marks it a part, and a part marked can be unmarked again, undoably. Each is
  written at once (`markShape`, `unmarkShape`, `markAllShapes`), the unsend question asked first on
  a sent quote, then the bodies and the quote read again for the parts and counts it moves.
*/

/** A shape of the file not quoted, as its row in the assembly's tree shows it. */
export interface BodyNotQuoted {
  shapeIndex: number
  /** Its shape's name, as the server names it (`AssemblyBody.name`). */
  name: string
  /** How many copies of it the file places: every body of its shape, at each of its placements. */
  copies: number
  /** Its first body: what is carried onto a part as its stock. */
  bodyIndex: number
  /** Its part, flagged not marked, where it has one (the upload's); null for none. */
  partId: string | null
  /** Toolpath made a part of it (`AssemblyBody.made`): else it is listed, but can't be marked. */
  made: boolean
}

/**
 * The shapes of the file not quoted, in shape order: those with no part, and those whose part is
 * not marked. A body of no shape can't be marked, and is not listed; nor is a shape a part marked is
 * cut from, which is that part's blank, not a body left off (as the server's
 * `assemblyBodiesUnmarked` counts them).
 */
export const bodiesNotQuoted = (bodies: ReadonlyArray<AssemblyBody>): Array<BodyNotQuoted> => {
  const markedParts = new Set(
    bodies.flatMap((body) => (body.marked && body.partId ? [body.partId] : [])),
  )
  const blanks = new Set(
    bodies.flatMap((body) =>
      body.shapeIndex !== null && body.stockFor.some((cutter) => markedParts.has(cutter))
        ? [body.shapeIndex]
        : [],
    ),
  )
  const shapes = new Map<number, BodyNotQuoted>()
  for (const body of bodies) {
    if (body.shapeIndex === null || body.marked || blanks.has(body.shapeIndex)) {
      continue
    }
    const copies = bodyCopies(body)
    const held = shapes.get(body.shapeIndex)
    if (held) {
      held.copies += copies
    } else {
      shapes.set(body.shapeIndex, {
        shapeIndex: body.shapeIndex,
        name: body.name,
        copies,
        bodyIndex: body.index,
        partId: body.partId,
        made: body.made,
      })
    }
  }
  return [...shapes.values()].sort((a, b) => a.shapeIndex - b.shapeIndex)
}

/** The shape of the file part `partId` is made of, or null where the bodies say none. */
export const shapeOfPart = (
  bodies: ReadonlyArray<AssemblyBody> | null,
  partId: string,
): number | null => bodies?.find((body) => body.partId === partId)?.shapeIndex ?? null

/** Which shapes a mark is of: one, by its index, or every shape of the file. */
export type MarkTarget = number | 'all'

/**
 * Mark a shape a part (`marked`), or unmark it, or mark them all, written at once, the unsend
 * question asked first on a sent quote (`withUnsendRetry`): true once written, null for a no. A
 * refusal is thrown as it came, in the server's words.
 */
export const writeMark = (
  assemblyId: string,
  target: MarkTarget,
  marked: boolean,
  askUnsend: () => Promise<boolean>,
): Promise<true | null> =>
  withUnsendRetry(async (unsend) => {
    if (target === 'all') {
      await markAllShapes(assemblyId, { unsend })
    } else if (marked) {
      await markShape(assemblyId, target, { unsend })
    } else {
      await unmarkShape(assemblyId, target, { unsend })
    }
    return true as const
  }, askUnsend)

/** Why a mark was refused: the server's words. */
export const markRefusalOf = (err: unknown): string =>
  err instanceof Error ? err.message : 'Could not change what is marked.'

/**
 * A mark refused, under the row it was asked from: a shape's — a body's for a mark, a part's for an
 * unmark (`marked`) — or the assembly's (`all`).
 */
export interface MarkRefusal {
  target: MarkTarget
  marked: boolean
  message: string
}

/** Why a mark asked of `target` (`marked`, or an unmark) was refused, if it was: else null. */
export const refusalFor = (
  refusal: MarkRefusal | null,
  target: MarkTarget,
  marked: boolean,
): string | null =>
  refusal?.target === target && refusal.marked === marked ? refusal.message : null

/**
 * The assembly tree's marks: a shape marked or unmarked, or every shape marked, one at a time.
 * Written, the bodies (`reload`) and the quote (`onChanged`) are read again; refused, why is held
 * for the row it was asked from until the file's `bodies` are read again. `change` is the same
 * function for the tree's life.
 */
export const useShapeMarks = (options: {
  assemblyId: string | null
  bodies: ReadonlyArray<AssemblyBody> | null
  askUnsend: () => Promise<boolean>
  reload: () => void
  onChanged: () => void
}): {
  busy: boolean
  refusal: MarkRefusal | null
  change: (target: MarkTarget, marked: boolean) => void
} => {
  const [busy, setBusy] = useState(false)
  // Held with the bodies it was refused over: read again, they let it go.
  const [refused, setRefused] = useState<{
    over: ReadonlyArray<AssemblyBody> | null
    refusal: MarkRefusal
  } | null>(null)
  const latest = useRef({ ...options, busy })
  useLayoutEffect(() => {
    latest.current = { ...options, busy }
  })
  const change = useCallback((target: MarkTarget, marked: boolean) => {
    const { assemblyId, askUnsend, reload, onChanged, busy: writing } = latest.current
    if (!assemblyId || writing) {
      return
    }
    latest.current.busy = true
    setBusy(true)
    setRefused(null)
    void writeMark(assemblyId, target, marked, askUnsend)
      .then((written) => {
        if (written) {
          reload()
          onChanged()
        }
      })
      .catch((err: unknown) =>
        setRefused({
          over: latest.current.bodies,
          refusal: { target, marked, message: markRefusalOf(err) },
        }),
      )
      .finally(() => {
        latest.current.busy = false
        setBusy(false)
      })
  }, [])
  const refusal = refused?.over === options.bodies ? refused.refusal : null
  return { busy, refusal, change }
}

/** Said of a mark that can't be changed outside Plan Part. */
export const MARK_IN_PLAN = 'Parts are marked in Plan Part'

/**
 * Said of a shape Toolpath made no part of (`AssemblyBody.made` false): the server's words for
 * marking one (`NOT_MADE_AT_TOOLPATH`, `not_made`).
 */
export const NOT_MADE_AT_TOOLPATH =
  'Toolpath has not made this body a part yet, so it can’t be marked.'
