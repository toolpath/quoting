import type { EntityManager } from 'typeorm'
import { stockBodiesTakenOf } from '@toolpath/quoting'
import type { BodyStock } from '@toolpath/quoting/inputs'
import { getDb } from '../data/db'
import { AssemblyShape } from '../data/entities/assembly-shape'
import type {
  BodyBoundingBox,
  BodyPlacement,
  EngineFileBody,
  FilePart,
  StoredFileBody,
} from './engine'
import { bodyShapes, shapesOf, type FileShape } from './part-files'
import { failure, log } from '../log'

/*
  An assembly's shapes (`docs/specs/assemblies.md`, Shapes): each distinct shape of its file, stored
  with its bodies as Toolpath read them when its parts are made, so they are served from here
  rather than read from Toolpath again. Where they are not all stored â shapes backfilled from
  their parts, with no bodies, or none for a shape whose part was gone â the file is read from
  Toolpath as before, and its shapes stored then (`fillShapes`).

  Both writers upsert by assembly and shape index. TypeORM's upsert overwrites, on a conflict, every
  column any row of the batch gives, and writes what a row leaves out as null: so each writer gives
  every row the same columns, and neither gives the part (`partId`), which is only ever set by
  `linkShapes`. Writing a shape again never unlinks its part.
*/

/** A shape's file data, as read: what both writers store. */
export type ShapeBodies = Pick<
  AssemblyShape,
  'shapeIndex' | 'bodyIndex' | 'name' | 'bodies' | 'count'
>

/** A shape as its part is made: its file data and the Toolpath part made of it. */
export type MadeShape = ShapeBodies & Pick<AssemblyShape, 'enginePartId'>

/** A body as its shape keeps it: all but its shape and count, which are the row's. */
const storedOf = ({
  index,
  name,
  faceCount,
  boundingBox,
  placements,
}: EngineFileBody): StoredFileBody => ({ index, name, faceCount, boundingBox, placements })

/**
 * Each of the file's shapes as it is stored: its bodies (`bodyShapes`) with their placements, its
 * first body's name as the file gives it (what `shapeNameOf` names it from), and the Toolpath part
 * made of it and its count (`made`, from `makeFileParts` in the shapes' order). With no part made of it, its count is Toolpath's for the
 * shape as the file was read (`shapeCount`), else the sum of its placements.
 */
export const shapeRowsOf = (
  bodies: ReadonlyArray<EngineFileBody>,
  shapes: ReadonlyArray<FileShape>,
  made: ReadonlyArray<FilePart>,
): Array<MadeShape> => {
  const shapeOf = bodyShapes(bodies)
  return shapes.map((shape, index) => {
    const own = bodies.filter((body) => shapeOf(body.index) === shape.shapeIndex)
    return {
      shapeIndex: shape.shapeIndex,
      bodyIndex: shape.bodyIndex,
      name: shape.name,
      bodies: own.map(storedOf),
      count:
        made[index]?.count ??
        own[0]?.shapeCount ??
        own.reduce((sum, body) => sum + body.placements.length, 0),
      enginePartId: made[index]?.partId ?? null,
    }
  })
}

const conflictPaths = ['assemblyId', 'shapeIndex']

/** The display mesh asked of a shape's Toolpath part as it is made (`requestShapeMeshes`). */
export type MeshAsked = Pick<AssemblyShape, 'meshJobId' | 'meshStatus' | 'meshFailure'>

/**
 * Store the shapes of a file whose parts are being made â its file data, Toolpath parts and the
 * display meshes asked of them â each in place of one stored at its index before (a shape
 * backfilled from the upload's part, or a file made parts of again), in the caller's transaction.
 * A mesh asked again has no box until it lands. Their parts are not written: name each with
 * `linkShapes`. Their ids, in order.
 */
export const writeShapes = async (
  manager: EntityManager,
  assemblyId: string,
  rows: ReadonlyArray<MadeShape & MeshAsked>,
): Promise<Array<string>> => {
  if (rows.length === 0) {
    return []
  }
  const written = await manager.upsert(
    AssemblyShape,
    rows.map(
      ({
        shapeIndex,
        bodyIndex,
        name,
        bodies,
        count,
        enginePartId,
        meshJobId,
        meshStatus,
        meshFailure,
      }) => ({
        assemblyId,
        shapeIndex,
        bodyIndex,
        name,
        bodies,
        count,
        enginePartId,
        meshJobId,
        meshStatus,
        meshBounds: null,
        meshFailure,
      }),
    ),
    { conflictPaths },
  )
  return written.identifiers.map((each) => String(each.id))
}

/**
 * Store shapes' file data alone â bodies, count, name and first body â over those stored at their
 * indices, or as new shapes of no part; their parts and Toolpath parts are left as they are.
 */
export const writeShapeBodies = async (
  manager: EntityManager,
  assemblyId: string,
  rows: ReadonlyArray<ShapeBodies>,
): Promise<void> => {
  if (rows.length === 0) {
    return
  }
  await manager.upsert(
    AssemblyShape,
    rows.map(({ shapeIndex, bodyIndex, name, bodies, count }) => ({
      assemblyId,
      shapeIndex,
      bodyIndex,
      name,
      bodies,
      count,
    })),
    { conflictPaths },
  )
}

/**
 * Store the file's shapes, as just read from Toolpath, where the assembly has them without their
 * bodies or not at all, so the next read is served from the store (`storedFileBodies`): each with
 * its bodies, count and first body, and its first body's name where it has none (`shapeRowsOf`). A
 * shape added has no part. A shape whose bodies are stored is left, as is one at an index the file
 * has none of. Written to any revision's assembly, locked ones included: it is the file as Toolpath
 * reads it, not a quote's terms. Best-effort: a write that fails is logged, and the read stands.
 */
export const fillShapes = async (
  assemblyId: string,
  bodies: ReadonlyArray<EngineFileBody>,
): Promise<void> => {
  try {
    const stored = new Map(
      (
        await AssemblyShape.find({
          select: { shapeIndex: true, name: true, bodies: true },
          where: { assemblyId },
        })
      ).map((row) => [row.shapeIndex, row]),
    )
    const rows = shapeRowsOf(bodies, shapesOf(bodies), []).flatMap((row) => {
      const kept = stored.get(row.shapeIndex)
      return kept?.bodies ? [] : [{ ...row, name: kept?.name ?? row.name }]
    })
    await writeShapeBodies((await getDb()).manager, assemblyId, rows)
  } catch (error) {
    log.error('The bodies of an assembly could not be stored', { assemblyId, ...failure(error) })
  }
}

/** Each shape named the part made of it, in the caller's transaction. */
export const linkShapes = async (
  manager: EntityManager,
  links: ReadonlyArray<{ shapeId: string; partId: string }>,
): Promise<void> => {
  for (const { shapeId, partId } of links) {
    await manager.update(AssemblyShape, { id: shapeId }, { partId })
  }
}

/**
 * The assembly's file's bodies as its shapes store them, in the file's order and as
 * `getFileBodies` reads them; null, for the caller to read them from Toolpath, unless the shapes
 * stored are the file's whole run of them â indices 0 to the last, none missing â and each has
 * its bodies.
 */
export const storedFileBodies = async (
  assemblyId: string,
): Promise<Array<EngineFileBody> | null> => {
  const shapes = (
    await AssemblyShape.find({
      select: { shapeIndex: true, bodyIndex: true, bodies: true, count: true },
      where: { assemblyId },
    })
  ).sort((a, b) => a.shapeIndex - b.shapeIndex)
  const bodies = shapes.map(({ shapeIndex, bodyIndex, bodies, count }, index) =>
    shapeIndex === index
      ? bodies?.map((body): EngineFileBody => ({ ...body, shape: bodyIndex, shapeCount: count }))
      : undefined,
  )
  if (bodies.length === 0 || bodies.some((each) => !each)) {
    return null
  }
  return bodies.flatMap((each) => each ?? []).sort((a, b) => a.index - b.index)
}

/* ---------- Which shapes are marked parts as the file is read ---------- */

type Vector = BodyPlacement['location']

const dot = (a: Vector, b: Vector): number => a.x * b.x + a.y * b.y + a.z * b.z

const scaled = (a: Vector, by: number): Vector => ({ x: a.x * by, y: a.y * by, z: a.z * by })

const minus = (a: Vector, b: Vector): Vector => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })

const unit = (a: Vector): Vector => scaled(a, 1 / Math.hypot(a.x, a.y, a.z))

const cross = (a: Vector, b: Vector): Vector => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
})

/**
 * A body's box where its placement puts it, along the file's axes: the box as loaded, each corner
 * at `location + xÂ·refDirection + yÂ·(axis Ã refDirection) + zÂ·axis` (the viewer's frame, the
 * reference direction made square to the axis), and the box round the eight.
 */
export const placedBox = (
  { lower, upper }: BodyBoundingBox,
  { location, axis, refDirection }: BodyPlacement,
): BodyBoundingBox => {
  const z = unit(axis)
  const x = unit(minus(refDirection, scaled(z, dot(refDirection, z))))
  const y = cross(z, x)
  const corners = [lower.x, upper.x].flatMap((cx) =>
    [lower.y, upper.y].flatMap((cy) =>
      [lower.z, upper.z].map((cz) => ({
        x: location.x + cx * x.x + cy * y.x + cz * z.x,
        y: location.y + cx * x.y + cy * y.y + cz * z.y,
        z: location.z + cx * x.z + cy * y.z + cz * z.z,
      })),
    ),
  )
  const along = (pick: (corner: Vector) => number, bound: (...values: Array<number>) => number) =>
    bound(...corners.map(pick))
  return {
    lower: {
      x: along((c) => c.x, Math.min),
      y: along((c) => c.y, Math.min),
      z: along((c) => c.z, Math.min),
    },
    upper: {
      x: along((c) => c.x, Math.max),
      y: along((c) => c.y, Math.max),
      z: along((c) => c.z, Math.max),
    },
  }
}

/** How far a box may stand past another and still be inside it: the Engine's float noise, in mm. */
const CONTAINS_MM = 1e-6

/** Whether `outer` holds `inner`, each face of it within or on outer's. */
const holds = (outer: BodyBoundingBox, inner: BodyBoundingBox): boolean =>
  (['x', 'y', 'z'] as const).every(
    (axis) =>
      inner.lower[axis] >= outer.lower[axis] - CONTAINS_MM &&
      inner.upper[axis] <= outer.upper[axis] + CONTAINS_MM,
  )

/** A shape as the marking rules read it: its index and its bodies as stored. */
export type MarkedShape = Pick<AssemblyShape, 'shapeIndex' | 'bodies'>

/** A two-body file read as a part and its stock: which shape is the part, and which its stock. */
export interface TwoBodyLayout {
  /** The shape marked the part: the inner body. */
  part: number
  /** The shape it is cut from: the outer body, which has no part. */
  stock: number
  /** The outer shape's body, the part's stock (`BodyStock.bodyIndex`). */
  stockBodyIndex: number
}

/**
 * A file of two bodies, each placed once, read as a part and the stock it is cut from (the
 * two-body rule): where one body's box, as placed, holds the other's and the inner one has more
 * faces, the inner is the part and the outer its stock. Null for any other file, or where either
 * body lacks its box or face count: it is not guessed at.
 */
export const twoBodyLayout = (shapes: ReadonlyArray<MarkedShape>): TwoBodyLayout | null => {
  if (shapes.length !== 2) {
    return null
  }
  const [a, b] = shapes.map((shape) => {
    const [body, ...more] = shape.bodies ?? []
    const [placement, ...elsewhere] = body?.placements ?? []
    if (!body?.boundingBox || body.faceCount === null || !placement) {
      return null
    }
    return more.length === 0 && elsewhere.length === 0
      ? {
          shapeIndex: shape.shapeIndex,
          index: body.index,
          faces: body.faceCount,
          box: placedBox(body.boundingBox, placement),
        }
      : null
  })
  if (!a || !b) {
    return null
  }
  for (const [outer, inner] of [
    [a, b],
    [b, a],
  ] as const) {
    if (holds(outer.box, inner.box) && inner.faces > outer.faces) {
      return { part: inner.shapeIndex, stock: outer.shapeIndex, stockBodyIndex: outer.index }
    }
  }
  return null
}

/** Whether a shape starts marked as the file is read, and what it is cut from. */
export interface ShapeMark {
  shapeIndex: number
  marked: boolean
  /** The body it is cut from (the two-body rule), its stock in place of its policy, else null. */
  stockBody: BodyStock | null
  /** Its copies taken as stock for a part marked (`stockBodiesTakenOf`). */
  stockBodiesTaken: number
}

/**
 * Which of a file's shapes start marked as its parts are made, each with its count (`count`):
 * one shape is the file's part; two are the two-body rule's part, cut from the other, which is
 * left a body (`twoBodyLayout`), else both bodies; three or more are all bodies, for the shop to
 * mark. Marking is free: only a part marked is sent a run.
 */
export const defaultMarks = (
  shapes: ReadonlyArray<MarkedShape & Pick<AssemblyShape, 'count'>>,
): Array<ShapeMark> => {
  const layout = shapes.length === 2 ? twoBodyLayout(shapes) : null
  const marked = (shapeIndex: number) => shapes.length === 1 || layout?.part === shapeIndex
  const taken = stockBodiesTakenOf(
    shapes.map((shape) => ({
      partId: String(shape.shapeIndex),
      shapeIndex: shape.shapeIndex,
      shapeCount: shape.count,
      countOverride: null,
      unmarked: !marked(shape.shapeIndex),
      stockBodyIndex: layout?.part === shape.shapeIndex ? layout.stockBodyIndex : null,
    })),
    (bodyIndex) => (layout?.stockBodyIndex === bodyIndex ? layout.stock : null),
  )
  return shapes.map((shape) => {
    const cut = layout?.part === shape.shapeIndex
    return {
      shapeIndex: shape.shapeIndex,
      marked: marked(shape.shapeIndex),
      stockBody: cut
        ? { mode: 'body', bodyIndex: layout.stockBodyIndex, shapeIndex: layout.stock }
        : null,
      stockBodiesTaken: taken.get(String(shape.shapeIndex)) ?? 0,
    }
  })
}
