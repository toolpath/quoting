import { randomUUID } from 'node:crypto'
import type { EntityManager } from 'typeorm'
import { partMarked } from '@toolpath/quoting'
import type { Assembly } from '../data/entities/assembly'
import { AssemblyShape } from '../data/entities/assembly-shape'
import { Part } from '../data/entities/part'
import { writeAssembly, type AssemblyFailure } from './assemblies'
import { withdrawApproval } from './assembly-approvals'
import { linkShapes } from './assembly-shapes'
import { sendDetached } from './detached-sends'
import { findWorkspacePart } from './workspace-records'
import { shapeNameOf } from './part-files'
import { runForPart, shapeStock, startFirstRun } from './part-pipeline'
import { unsendForChange } from './revision-holds'
import { insertShapeParts } from './shape-parts'
import { fillPartSize, inTurns } from './shape-meshes'
import { recountWithMarks, writeRecount } from './stock-bodies'

/*
  Marking the shapes of an assembly's file (`docs/specs/assemblies.md`, Lifecycle): a shape is a
  body until the shop marks it a part, and nothing is billed for it until then. Marking a shape with
  no part makes its part, with the upload's inputs, and sends it its first run; marking a part the
  shop unmarked clears its flag (`unmarked`), and it is asked for the run its inputs need. Unmarking
  flags the part, keeping its inputs and plan, so it can be marked again; it is counted 0. Both in
  Plan Part only, under the revision's hold, as a count edit is.
*/

/** A mark or unmark refused for the shape itself. */
export interface MarkRefusal {
  error: 'not_found' | 'not_made'
  message: string
  status: 404 | 409
}

export const NO_SUCH_BODY: MarkRefusal = {
  error: 'not_found',
  message: 'No such assembly or body.',
  status: 404,
}

/** Why a shape Toolpath has made no part of can't be marked: there is nothing to plan. */
export const NOT_MADE_AT_TOOLPATH: MarkRefusal = {
  error: 'not_made',
  message: 'Toolpath has not made this body a part yet, so it can’t be marked.',
  status: 409,
}

/** How many parts made by a mark are sent their first runs at once. */
const FIRST_RUNS_AT_ONCE = 4

/** A part made by a mark, to be sent its first run once committed. */
interface Made {
  part: Part
  hold: string
  enginePartId: string
}

/** What a committed change of marks leaves to send: parts made, and parts counted again from 0. */
interface Marked {
  made: Array<Made>
  counted: Array<string>
}

/** A mark or unmark: done, or why not. */
export type MarkResult = true | AssemblyFailure | MarkRefusal | 'not_in_plan' | 'would_unsend'

/** The assembly's parts under the hold, in their order on the revision. */
const partsOf = (manager: EntityManager, assemblyId: string): Promise<Array<Part>> =>
  manager.find(Part, { where: { assemblyId }, order: { position: 'ASC', createdAt: 'ASC' } })

/** The shape's part among `parts`: the one it names, else the one of its index. */
const partOf = (
  shape: Pick<AssemblyShape, 'partId' | 'shapeIndex'>,
  parts: ReadonlyArray<Part>,
): Part | undefined =>
  parts.find((part) => part.id === shape.partId) ??
  parts.find((part) => part.shapeIndex === shape.shapeIndex)

/**
 * Flag or clear parts' `unmarked` (by part id) under the hold, the assembly's parts recounted as
 * that leaves them (`recountWithMarks`): a part marked takes its stock body's copies again, one
 * unmarked frees them. A part is added or taken off, so the approval is taken back. The parts
 * counted again from 0, but those in `made`, which are sent their first run from their hold.
 */
const writeMarks = async (
  manager: EntityManager,
  assemblyId: string,
  parts: ReadonlyArray<Part>,
  unmarked: ReadonlyMap<string, boolean>,
  made: ReadonlyArray<Made>,
): Promise<Marked> => {
  const counts = recountWithMarks(parts, unmarked)
  for (const [id, flag] of unmarked) {
    await manager.update(Part, { id }, { unmarked: flag })
  }
  const counted = await writeRecount(manager, counts)
  await withdrawApproval(manager, assemblyId)
  const madeIds = new Set(made.map((each) => each.part.id))
  return { made: [...made], counted: counted.filter((id) => !madeIds.has(id)) }
}

/**
 * Write a change of marks under the assembly's hold, in Plan Part only (`not_in_plan`), and answer
 * once it is committed; then send what it leaves, behind the answer: each part made its first run
 * (`startFirstRun`), a few at once, and each part counted again from 0 the run its inputs need
 * (`runForPart`), as a count edit asks.
 *
 * Behind the answer because the sends can take minutes: Toolpath limits a key to so many requests
 * a minute, and each billed send refused for that waits as long as it is told before trying again
 * (`SLOWED_WAIT_MAX_MS`), so marking every shape of a big file would hold the request open past
 * what a load balancer allows. Nothing is lost by not waiting: each part made already stands
 * `sending` under its hold, which `startFirstRun` stamps for every part still waiting as each turn
 * comes, so a long queue is not taken as a lost send (`SENDING_MS`); and the page follows the
 * parts on the quote's stream as it would any other. Neither send throws, by contract; one that did
 * is logged rather than left unhandled (`sendDetached`).
 */
const changeMarks = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  change: (
    manager: EntityManager,
    assembly: Assembly,
  ) => Promise<Marked | MarkRefusal | 'unchanged' | 'would_unsend'>,
): Promise<MarkResult> => {
  const written = await writeAssembly(workspaceId, assemblyId, async (manager, assembly) =>
    assembly.stage === 'setup' ? change(manager, assembly) : ('not_in_plan' as const),
  )
  if (written === 'unchanged') {
    return true
  }
  if (typeof written === 'string' || 'error' in written) {
    return written
  }
  sendDetached(
    () => sendMarked(workspaceId, apiKey, written),
    'Sending the parts marked in an assembly failed',
    { assemblyId },
  )
  return true
}

/** What a committed change of marks leaves to send: first runs, then runs counted again from 0. */
const sendMarked = async (workspaceId: string, apiKey: string, written: Marked): Promise<void> => {
  // A few at a time, each billed once from its hold; those not started yet stamped as waiting.
  const made = written.made
  await inTurns(made, FIRST_RUNS_AT_ONCE, ({ part, hold, enginePartId }) =>
    startFirstRun(
      workspaceId,
      apiKey,
      part,
      enginePartId,
      hold,
      made.slice(made.findIndex((each) => each.hold === hold) + 1).map((later) => later.hold),
    ),
  )
  for (const id of written.counted) {
    const after = await findWorkspacePart(workspaceId, id)
    if (after) {
      await runForPart(workspaceId, apiKey, after)
    }
  }
}

/**
 * Mark a shape of the assembly's file a part (`shapeIndex`), or every shape (`all`), in Plan Part
 * only. A shape whose part is flagged `unmarked` has the flag cleared. A shape with no part has
 * its part made (`insertShapeParts`), held for its first run: named as its shape among the
 * assembly's (`shapeNameOf`), with the upload's material, machine, crib, stock (`shapeStock`) and
 * DFM rule sets, placed in shape order (just before the first part of a later shape), linked to its
 * shape, and sized by its shape's display mesh where that landed.
 * A shape Toolpath made no part of is refused (`not_made`; with `all`, passed over), and one the
 * file has not, `not_found`. A shape marked already is left, and nothing to mark asks nothing.
 * Otherwise a sent revision is asked about first (`would_unsend`), and the approval taken back, as
 * a part added does. Answered once committed; behind the answer, each part made is sent its first
 * run (a few at once), and each part counted again from 0 asked for its run (`changeMarks`).
 */
export const markShapes = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  which: number | 'all',
  unsend: boolean,
): Promise<MarkResult> => {
  // The upload's row (shape 0's) holds the inputs a part made by a mark starts with; its stock for
  // another body is read before the hold, as `makeParts` reads it.
  const upload = await Part.findOne({
    where: { assemblyId },
    order: { shapeIndex: 'ASC', position: 'ASC', createdAt: 'ASC' },
  })
  const stock = upload ? await shapeStock(workspaceId, upload) : null
  return changeMarks(workspaceId, apiKey, assemblyId, async (manager, assembly) => {
    const shapes = await manager.find(AssemblyShape, {
      where: { assemblyId },
      order: { shapeIndex: 'ASC' },
    })
    const chosen = which === 'all' ? shapes : shapes.filter((shape) => shape.shapeIndex === which)
    let parts = await partsOf(manager, assemblyId)
    const base = parts.find((part) => part.id === upload?.id)
    if (chosen.length === 0 || !base || !stock) {
      return NO_SUCH_BODY
    }
    const flagged = chosen.flatMap((shape) => {
      const part = partOf(shape, parts)
      return part && !partMarked(part) ? [part.id] : []
    })
    const missing = chosen.filter((shape) => !partOf(shape, parts))
    if (which !== 'all' && missing.some((shape) => !shape.enginePartId)) {
      return NOT_MADE_AT_TOOLPATH
    }
    const toMake = missing.flatMap((shape) =>
      shape.enginePartId ? [{ shape, enginePartId: shape.enginePartId }] : [],
    )
    if (flagged.length === 0 && toMake.length === 0) {
      return 'unchanged' as const
    }
    const unsent = await unsendForChange(manager, assembly.revisionId, unsend)
    if (unsent !== true) {
      return unsent
    }
    const made: Array<Made> = []
    for (const { shape, enginePartId } of toMake) {
      // In the file's order: just before the first part of a later shape, else after them all.
      const later = parts.find(
        (part) => part.shapeIndex !== null && part.shapeIndex > shape.shapeIndex,
      )
      const after = later ? later.position - 1 : Math.max(...parts.map((part) => part.position))
      const hold = randomUUID()
      const [part] = await insertShapeParts(
        manager,
        base,
        [
          {
            name: shapeNameOf(shape, shapes, assembly.name),
            enginePartId,
            bodyIndex: shape.bodyIndex,
            shapeIndex: shape.shapeIndex,
            shapeCount: shape.count,
            shapeId: shape.id,
            hold,
          },
        ],
        stock,
        after,
      )
      if (part) {
        await linkShapes(manager, [{ shapeId: shape.id, partId: part.id }])
        // Sized by its shape's display mesh where that has landed, as a landing sizes a part: a
        // part cut from its body stays priced.
        if (shape.meshBounds) {
          await fillPartSize(manager, part.id, shape.meshBounds)
        }
        made.push({ part, hold, enginePartId })
      }
      parts = await partsOf(manager, assemblyId)
    }
    return writeMarks(manager, assemblyId, parts, new Map(flagged.map((id) => [id, false])), made)
  })
}

/**
 * Unmark the shape's part (`shapeIndex`), in Plan Part only: flagged `unmarked`, so counted 0 and
 * sent nothing, its inputs, plan and stock body kept for when it is marked again. The last part
 * marked may be unmarked: an assembly with none quoted can't be approved (`NO_PART_MADE`). A shape
 * with no part, or one unmarked already, is left as it is. A part taken off is a change to the
 * offer: a sent revision is asked about first (`would_unsend`), as a delete is, and the approval
 * taken back. A body it was cut from counts again, a part counted again from 0 asked for its run
 * behind the answer, once committed (`changeMarks`).
 */
export const unmarkShape = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  shapeIndex: number,
  unsend: boolean,
): Promise<MarkResult> =>
  changeMarks(workspaceId, apiKey, assemblyId, async (manager, assembly) => {
    const shape = await manager.findOneBy(AssemblyShape, { assemblyId, shapeIndex })
    if (!shape) {
      return NO_SUCH_BODY
    }
    const parts = await partsOf(manager, assemblyId)
    const part = partOf(shape, parts)
    if (!part || !partMarked(part)) {
      return 'unchanged' as const
    }
    const unsent = await unsendForChange(manager, assembly.revisionId, unsend)
    if (unsent !== true) {
      return unsent
    }
    return writeMarks(manager, assemblyId, parts, new Map([[part.id, true]]), [])
  })
