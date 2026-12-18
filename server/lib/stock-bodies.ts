import type { EntityManager } from 'typeorm'
import {
  bodyStockOf,
  STOCK_BODY_REFUSALS,
  stockBodyIndexOf,
  type BodyStock,
  type PlanStock,
} from '@toolpath/quoting/inputs'
import {
  countPerAssembly,
  countWithdrawsApproval,
  partMarked,
  STOCK_LEAVES_NONE_MADE,
  stockBodiesTakenOf,
  withCount,
} from '@toolpath/quoting'
import { toolpathHas } from '@toolpath/quoting/pipeline'
import { getDb } from '../data/db'
import type { Assembly } from '../data/entities/assembly'
import { AssemblyShape, type MeshStatus } from '../data/entities/assembly-shape'
import { Part } from '../data/entities/part'
import { getFileBodies, UploadError, type BodyPlacement, type EngineFileBody } from './engine'
import { fillShapes, storedFileBodies } from './assembly-shapes'
import { bodyShapes, shapeNameOf, shapesOf } from './part-files'
import { findWorkspaceAssembly, findWorkspacePart } from './workspace-records'
import { requestRun } from './part-pipeline'
import { askStockShapeMeshes, sizingMesh } from './shape-meshes'
import { sizeNeeded } from './stock-body-size'
import { failure, log } from '../log'

/*
  A part cut from another body of its file (`docs/specs/assemblies.md`, Plan page): the body is the
  part's stock (`BodyStock`, in place of a policy), held in Plan Part and saved by Apply as every
  stock is, and what is planned from is `effectiveStock`. The body chosen is stock only — a copy
  of it for each piece of the part comes off its shape's default count (`stockBodiesTaken`), so
  choosing or clearing one, or counting a part cut from one, is a count edit for the parts whose
  count it moves. A body is stock for one part at most:
  each part's plan roughs away the whole body, and each is priced the whole of it.
*/

/** A stock body refused: Toolpath's codes (`STOCK_BODY_REFUSALS`) and this app's own. */
export interface StockBodyRefusal {
  error: string
  message: string
  status: 400 | 409 | 502
}

const refusal = (
  error: string,
  message: string,
  status: StockBodyRefusal['status'],
): StockBodyRefusal => ({ error, message, status })

/** A refusal by Toolpath's code for it, in its words (`STOCK_BODY_REFUSALS`). */
const engineRefusal = (code: 'stock_body_requires_file' | 'unknown_body' | 'own_body') =>
  refusal(code, STOCK_BODY_REFUSALS[code]!, 400)

/**
 * Why a body another part of the assembly is cut from can't be chosen: each part's plan would rough
 * away the whole body, and each be priced the whole of it.
 */
export const stockBodyTaken = (holder: string): string =>
  `That body is already the stock for ${holder}. Choose another body, or clear ${holder}’s first.`

/**
 * Why a body of the part's own shape can't be chosen: a copy of the part is no stock for it, and
 * would take every copy of its shape.
 */
export const STOCK_BODY_OWN_SHAPE =
  'A part can’t be cut from another copy of itself. Choose a body of a different shape.'

/**
 * The assembly's file's bodies as its shapes store them (`storedFileBodies`), else read fresh
 * (unmetered) where they are not all stored — and stored for next time (`fillShapes`) — or why
 * they could not be.
 */
const readBodies = async (
  apiKey: string,
  assembly: Pick<Assembly, 'id' | 'name'>,
  engineFileId: string,
): Promise<Array<EngineFileBody> | StockBodyRefusal> => {
  try {
    const stored = await storedFileBodies(assembly.id)
    if (stored) {
      return stored
    }
    const bodies = await getFileBodies(apiKey, engineFileId)
    await fillShapes(assembly.id, bodies)
    return bodies
  } catch (error) {
    if (error instanceof UploadError) {
      return refusal('bodies_unavailable', error.message, 502)
    }
    throw error
  }
}

/** A part as its stock body is counted and changed. */
type Counted = Pick<
  Part,
  | 'id'
  | 'shapeIndex'
  | 'shapeCount'
  | 'countOverride'
  | 'unmarked'
  | 'machiningStock'
  | 'stockBodiesTaken'
>

/** What a change of stock bodies does to each part of the assembly: its count before and after. */
interface Recount {
  part: Counted
  taken: number
  before: number
  after: number
}

/**
 * Each part of the assembly recounted as `change` leaves it (its stock body, or its override):
 * how many of its shape's copies are taken (`stockBodiesTakenOf`), and its count before and after.
 */
const recount = (
  parts: ReadonlyArray<Counted>,
  change: (part: Counted) => Counted,
  shapeOf: (bodyIndex: number) => number | null,
): Array<Recount> => {
  const next = parts.map(change)
  const taken = stockBodiesTakenOf(
    next.map((part) => ({
      partId: part.id,
      shapeIndex: part.shapeIndex,
      shapeCount: part.shapeCount,
      countOverride: part.countOverride,
      unmarked: part.unmarked,
      stockBodyIndex: stockBodyIndexOf(part.machiningStock),
    })),
    shapeOf,
  )
  return parts.map((part, index) => {
    const now = taken.get(part.id) ?? 0
    return {
      part,
      taken: now,
      before: countPerAssembly(part),
      after: countPerAssembly({ ...next[index]!, stockBodiesTaken: now }),
    }
  })
}

/** Each stock body's shape as the parts' stocks keep it (`BodyStock.shapeIndex`): no file to read. */
const storedShapes = (parts: ReadonlyArray<Counted>) => {
  const shapes = new Map(
    parts.flatMap((part) => {
      const body = bodyStockOf(part.machiningStock)
      return body ? [[body.bodyIndex, body.shapeIndex] as const] : []
    }),
  )
  return (bodyIndex: number) => shapes.get(bodyIndex) ?? null
}

/**
 * The assembly's parts recounted with `partId` counted `count` (`withCount`), from the parts
 * alone: a part's count is how many copies of its stock body's shape it takes, so it moves that
 * shape's count.
 */
export const recountWithCount = (
  parts: ReadonlyArray<Counted>,
  partId: string,
  count: number,
): Array<Recount> =>
  recount(
    parts,
    (part) => (part.id === partId ? { ...part, ...withCount(part, count) } : part),
    storedShapes(parts),
  )

/**
 * The assembly's parts recounted with some marked or not (`unmarked`, by part id), from the parts
 * alone: a part not marked counts 0, and takes no copies of the body it is cut from.
 */
export const recountWithMarks = (
  parts: ReadonlyArray<Counted>,
  unmarked: ReadonlyMap<string, boolean>,
): Array<Recount> =>
  recount(
    parts,
    (part) => {
      const flag = unmarked.get(part.id)
      return flag === undefined ? part : { ...part, unmarked: flag }
    },
    storedShapes(parts),
  )

/**
 * A body of the part's file as its stock, as Apply sends it (`{ mode: 'body', bodyIndex }`), checked
 * before the revision is held and given the shape it is (`BodyStock.shapeIndex`), or why not.
 * Refused as Toolpath would refuse it: a part of no file (`stock_body_requires_file`), a body the
 * file does not list (`unknown_body`), the part's own body (`own_body`). The file's bodies are read
 * from its stored shapes, else from Toolpath (`GET /v1/files/{id}`, unmetered): an inspected
 * file's bodies do not change under a request, and the hold is never kept across a call to
 * Toolpath. What needs the assembly's parts as Apply leaves them is `stockBodyRecount`'s.
 */
export const resolveStockBody = async (
  apiKey: string,
  part: Pick<Part, 'bodyIndex' | 'engineFileId'> & {
    assembly: Pick<Assembly, 'id' | 'name' | 'engineFileId'>
  },
  bodyIndex: number,
): Promise<BodyStock | StockBodyRefusal> => {
  const engineFileId = part.assembly.engineFileId ?? part.engineFileId
  if (!engineFileId || part.bodyIndex === null) {
    return engineRefusal('stock_body_requires_file')
  }
  if (bodyIndex === part.bodyIndex) {
    return engineRefusal('own_body')
  }
  const bodies = await readBodies(apiKey, part.assembly, engineFileId)
  if (!Array.isArray(bodies)) {
    return bodies
  }
  if (!bodies.some((body) => body.index === bodyIndex)) {
    return engineRefusal('unknown_body')
  }
  // Its shape, kept with it: what the part's material is priced from, with no file to read.
  return { mode: 'body', bodyIndex, shapeIndex: bodyShapes(bodies)(bodyIndex) }
}

/** A stock body refused under the hold, and the part whose stock it is. */
export interface StockBodyRefused {
  refusal: StockBodyRefusal
  partId: string
}

/**
 * The assembly's parts (`parts`, as they stood) recounted with each part's stock as Apply leaves
 * it (`stocks`, by part id), under the revision hold — or why that can't stand. Null where no
 * part's stock body changed: nothing to recount.
 *
 * A body of the part's own shape is refused (`stock_body_own_shape`, 409), and so is a body
 * another part of the assembly is cut from, once every part's stock stands as applied
 * (`stock_body_taken`, 409): a body is stock for one part at most. The assembly's parts are then
 * recounted (`stockBodiesTakenOf`): stocks that leave no part made are refused
 * (`stock_leaves_none_made`, 409). Each stock body's shape is read from the stocks themselves.
 */
export const stockBodyRecount = (
  parts: ReadonlyArray<Counted & Pick<Part, 'name'>>,
  stocks: ReadonlyMap<string, PlanStock | null>,
): Array<Recount> | StockBodyRefused | null => {
  const next = parts.map((part) =>
    stocks.has(part.id) ? { ...part, machiningStock: stocks.get(part.id) ?? null } : part,
  )
  const changed = next.filter(
    (part, index) =>
      stockBodyIndexOf(part.machiningStock) !== stockBodyIndexOf(parts[index]!.machiningStock),
  )
  if (changed.length === 0) {
    return null
  }
  for (const part of changed) {
    const body = bodyStockOf(part.machiningStock)
    if (!body) {
      continue
    }
    if (part.shapeIndex !== null && body.shapeIndex === part.shapeIndex) {
      return {
        refusal: refusal('stock_body_own_shape', STOCK_BODY_OWN_SHAPE, 409),
        partId: part.id,
      }
    }
    const holder = next.find(
      (each) => each.id !== part.id && stockBodyIndexOf(each.machiningStock) === body.bodyIndex,
    )
    if (holder) {
      return {
        refusal: refusal('stock_body_taken', stockBodyTaken(holder.name), 409),
        partId: part.id,
      }
    }
  }
  const counts = recount(
    parts,
    (part) => next.find((each) => each.id === part.id) ?? part,
    storedShapes(next),
  )
  return counts.every((each) => each.after === 0)
    ? {
        refusal: refusal('stock_leaves_none_made', STOCK_LEAVES_NONE_MADE, 409),
        partId: changed[0]!.id,
      }
    : counts
}

/**
 * Once an Apply that chose stock bodies has committed: each body's shape whose part has no size
 * and was never analysed is sized (`measureStockShape`) — from its free display mesh where it has
 * one — so the part cut from it can be priced, and the display mesh of a body with no part, never
 * asked, is asked now, free. Never raising: the stock body stood whether or not it could be sized.
 */
export const measureStockBodies = async (
  workspaceId: string,
  apiKey: string,
  partIds: ReadonlyArray<string>,
): Promise<void> => {
  for (const partId of partIds) {
    const cutter = await findWorkspacePart(workspaceId, partId)
    const shapeIndex = bodyStockOf(cutter?.machiningStock)?.shapeIndex ?? null
    if (!cutter || shapeIndex === null) {
      continue
    }
    await measureStockShape(workspaceId, apiKey, cutter.assemblyId, shapeIndex)
    await askStockShapeMeshes(apiKey, [cutter])
  }
}

/**
 * Size the assembly's part of a stock body's shape, where it has no size and was never analysed:
 * counted 0 now its body is stock, nothing else sizes it, and the part cut from it is not priced
 * until it has one. Its shape's free display mesh sizes it where that is being read or read, or
 * can be asked now — a shape never asked (`sizingMesh`); the quote's stream lands it. Only where
 * no mesh will (`sizeNeeded`: the file has none, or it failed) is it sent its analysis alone, as Try
 * again's `measure` does (`requestRun`). Billed. One analysed already was measured as it landed, or
 * waits for a person to try again; one Toolpath has now (`toolpathHas`) is left to it. Never
 * raising: the stock body stood whether or not it could be sized.
 */
const measureStockShape = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  shapeIndex: number,
): Promise<void> => {
  try {
    const shape = await Part.findOne({ select: { id: true }, where: { assemblyId, shapeIndex } })
    const source = shape ? await findWorkspacePart(workspaceId, shape.id) : null
    if (
      source?.analysisJobId !== null ||
      toolpathHas(source.pipeline) ||
      (await sizingMesh(apiKey, source)) !== null ||
      !(await sizeNeeded((await getDb()).manager, source))
    ) {
      return
    }
    const result = await requestRun(workspaceId, apiKey, source)
    if (typeof result === 'object' && 'error' in result) {
      log.warn('A part was not sent to be measured', { partId: source.id, status: result.status })
    }
  } catch (err) {
    log.error('The part of a shape could not be sent to be measured', {
      assemblyId,
      shapeIndex,
      ...failure(err),
    })
  }
}

/**
 * Each part's copies taken as stock written, where the recount moved it, in the caller's
 * transaction under its revision hold. Answers the parts counted again from 0
 * (`countWithdrawsApproval`): each a part added, to be asked for its run.
 */
export const writeRecount = async (
  manager: EntityManager,
  counts: ReadonlyArray<Recount>,
): Promise<Array<string>> => {
  for (const { part, taken } of counts) {
    if (part.stockBodiesTaken !== taken) {
      await manager.update(Part, { id: part.id }, { stockBodiesTaken: taken })
    }
  }
  return counts
    .filter((each) => countWithdrawsApproval(each.before, each.after))
    .map((each) => each.part.id)
}

/**
 * The assembly's parts left once `partId` is deleted, recounted from the parts alone (each stock
 * body keeps its shape, `BodyStock.shapeIndex`), so the file is not read under the hold. A body
 * the deleted part was cut from is no longer taken: its shape's part counts it again.
 *
 * A part cut from a body of the deleted part's shape keeps it: the body is still in the file, and
 * a shape with no part is priced from its display mesh's box (`partlessShapes`), its size pending
 * where it has none (`stockSizePending`).
 */
export const recountWithout = (parts: ReadonlyArray<Counted>, partId: string): Array<Recount> => {
  const left = parts.filter((part) => part.id !== partId)
  return recount(left, (part) => part, storedShapes(left))
}

/** One body of an assembly's file, as a stock body picker lists it. */
export interface AssemblyBody {
  index: number
  /**
   * Its shape's name among the file's (`shapeNameOf`), as its part is named: every body of a shape
   * shares it. `Body N`, its place in the file, for a body of no shape.
   */
  name: string
  /** Which of the file's shapes it is, as the parts number them (`shapeIndex`). */
  shapeIndex: number | null
  /** The part of its shape, if the assembly has one. */
  partId: string | null
  /**
   * Its shape marked a part by the shop (`partMarked`): it has a part, not flagged `unmarked`. A
   * shape not marked is a body, not quoted; it may still be another part's stock.
   */
  marked: boolean
  /**
   * Toolpath made a part of its shape (`AssemblyShape.enginePartId`), or it has one already: it can
   * be marked. One it made none of is listed, but can't be (`NOT_MADE_AT_TOOLPATH`).
   */
  made: boolean
  /** The part made from this very body: it can't be its own stock. */
  ownPartId: string | null
  /** The part cut from it: one at most (`stockBodyRecount` refuses a second), or none. */
  stockFor: Array<string>
  /** Where each copy of it sits in the file, in the file's order: at least one. */
  placements: Array<BodyPlacement>
  /**
   * Where its shape's display mesh stands (`AssemblyShape.meshStatus`): drawn from
   * `/api/assemblies/:id/shapes/:shapeIndex/mesh` once `ready`. Null for a shape never asked.
   */
  meshStatus: MeshStatus | null
  /** The job its shape's display mesh was asked as: a mesh asked again is another mesh. */
  meshJobId: string | null
}

/**
 * The bodies of the workspace's assembly's file, each with its shape and the parts it is to the
 * assembly: what a stock body is chosen from. Served from its stored shapes where every one has its
 * bodies, else read fresh (`GET /v1/files/{id}`, unmetered), the same either way. None for an
 * assembly of no file.
 */
export const assemblyBodies = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
): Promise<Array<AssemblyBody> | 'not_found' | StockBodyRefusal> => {
  const assembly = await findWorkspaceAssembly(workspaceId, assemblyId)
  if (!assembly) {
    return 'not_found'
  }
  if (!assembly.engineFileId) {
    return []
  }
  const bodies = await readBodies(apiKey, assembly, assembly.engineFileId)
  if (!Array.isArray(bodies)) {
    return bodies
  }
  const parts = await Part.find({
    select: { id: true, shapeIndex: true, bodyIndex: true, machiningStock: true, unmarked: true },
    where: { assemblyId },
  })
  const shapeOf = bodyShapes(bodies)
  const stored = new Map(
    (
      await AssemblyShape.find({
        select: {
          shapeIndex: true,
          name: true,
          meshStatus: true,
          meshJobId: true,
          enginePartId: true,
        },
        where: { assemblyId },
      })
    ).map((shape) => [shape.shapeIndex, shape]),
  )
  // Named over the file's shapes by the names they store, as a shape marked names its part.
  const shapes = shapesOf(bodies).map((shape) => {
    const kept = stored.get(shape.shapeIndex)
    return kept ? { ...shape, name: kept.name } : shape
  })
  const names = new Map(
    shapes.map((shape) => [shape.shapeIndex, shapeNameOf(shape, shapes, assembly.name)]),
  )
  return bodies.map((body) => {
    const shapeIndex = shapeOf(body.index)
    const shape = shapeIndex === null ? undefined : stored.get(shapeIndex)
    const shapePart = parts.find((part) => shapeIndex !== null && part.shapeIndex === shapeIndex)
    return {
      index: body.index,
      name: (shapeIndex === null ? undefined : names.get(shapeIndex)) ?? `Body ${body.index + 1}`,
      shapeIndex,
      partId: shapePart?.id ?? null,
      marked: shapePart !== undefined && partMarked(shapePart),
      made: shapePart !== undefined || Boolean(shape?.enginePartId),
      ownPartId: parts.find((part) => part.bodyIndex === body.index)?.id ?? null,
      stockFor: parts
        .filter((part) => stockBodyIndexOf(part.machiningStock) === body.index)
        .map((part) => part.id),
      placements: body.placements,
      meshStatus: shape?.meshStatus ?? null,
      meshJobId: shape?.meshJobId ?? null,
    }
  })
}
