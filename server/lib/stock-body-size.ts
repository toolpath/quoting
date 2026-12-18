import { In, type EntityManager, type FindManyOptions } from 'typeorm'
import { partMade, type PartCount } from '@toolpath/quoting'
import { bodyStockOf } from '@toolpath/quoting/inputs'
import { Part } from '../data/entities/part'
import { AssemblyShape, type MeshStatus } from '../data/entities/assembly-shape'
import { shapeNameOf } from './part-files'

/*
  What a part cut from another body of its file (`docs/specs/assemblies.md`, stock bodies) is priced
  from: a box the size of the assembly's part of that body's shape. Read from the parts alone — the
  shape is kept in the stock as the body is chosen (`BodyStock.shapeIndex`) — so pricing never
  reads the file.
  A shape with no part (a body never marked) is read from its stored display mesh's box
  (`partlessShapes`) instead. Until that size lands, the part cut from it is not priced: its
  material would be missing.
*/

/** A size in millimetres. */
interface Size {
  length: number
  width: number
  height: number
}

/** Three `numeric` columns as one box, or null unless all three have been measured. */
export const measuredSize = (part: Pick<Part, 'length' | 'width' | 'height'>): Size | null => {
  const [length, width, height] = [part.length, part.width, part.height].map((value) =>
    value === null ? null : Number(value),
  )
  return isMeasured(length) && isMeasured(width) && isMeasured(height)
    ? { length, width, height }
    : null
}

/** A side that has been measured: a number, and not 0 or NaN. */
const isMeasured = (side: number | null | undefined): side is number =>
  side !== null && side !== undefined && side !== 0 && !Number.isNaN(side)

/**
 * A part as a stock body's size is read off it, and named — or a shape with no part, read off its
 * display mesh (`partlessShapes`), which says where that mesh stands.
 */
export type Shaped = Pick<
  Part,
  'assemblyId' | 'shapeIndex' | 'name' | 'length' | 'width' | 'height'
> & { meshStatus?: MeshStatus | null }

/** Where no display mesh will size a shape: it is measured, billed, or, with no part, can't be. */
const MESH_WONT: ReadonlySet<MeshStatus | null> = new Set<MeshStatus>(['none', 'failed'])

/** A part as what it is cut from is read off it. */
type StockPart = Pick<Part, 'assemblyId' | 'machiningStock'>

/** Whether the part is cut from a body of its file rather than from its stock policy. */
const cutFromBody = (part: Pick<Part, 'machiningStock'>): boolean =>
  bodyStockOf(part.machiningStock) !== null

/**
 * The assembly's part of the part's stock body's shape, found among `parts`: what its material is
 * priced from. Undefined for a part priced from its policy, or that part not among `parts`.
 */
export const stockShapeOf = <Shape extends Shaped>(
  part: StockPart,
  parts: ReadonlyArray<Shape>,
): Shape | undefined => {
  const shapeIndex = bodyStockOf(part.machiningStock)?.shapeIndex ?? null
  return shapeIndex === null
    ? undefined
    : parts.find((other) => other.assemblyId === part.assemblyId && other.shapeIndex === shapeIndex)
}

/**
 * The size of the part a part's material is priced from where it is cut from a body of its file:
 * the assembly's part of the stock body's shape (`BodyStock.shapeIndex`), or that shape itself where
 * it has no part (`partlessShapes`), found among `parts`. Null for no stock body, or a shape not
 * measured yet.
 */
export const stockBodySizeOf = (part: StockPart, parts: ReadonlyArray<Shaped>): Size | null => {
  const shape = stockShapeOf(part, parts)
  return shape ? measuredSize(shape) : null
}

/**
 * Whether a part cut from a body of its file is not priced yet: the part its material is priced
 * from (`stockBodySizeOf`), found among `parts`, has no size. False for a part priced from its policy.
 */
export const awaitsStockSize = (part: StockPart, parts: ReadonlyArray<Shaped>): boolean =>
  cutFromBody(part) && stockBodySizeOf(part, parts) === null

/** Why a part is not priced yet for want of its stock body's size (`awaitsStockSize`); null if it is. */
export const stockSizePending = (
  part: StockPart & Pick<Part, 'name'>,
  parts: ReadonlyArray<Shaped>,
): string | null => {
  if (!awaitsStockSize(part, parts)) {
    return null
  }
  const shape = stockShapeOf(part, parts)
  const source = shape?.name ?? 'the part of its stock body'
  const pending = `${part.name} is cut from a body of ${source}, which has no size yet, so its material can’t be priced.`
  // A shape with no part says where its mesh stands: with none to be had, nothing will measure it.
  if (shape?.meshStatus !== undefined) {
    return MESH_WONT.has(shape.meshStatus)
      ? `${pending} Toolpath has no mesh for ${source}. Mark it as a part to measure it, or choose another body as stock.`
      : `${pending} Wait for ${source} to be measured: its mesh is being read.`
  }
  return `${pending} Wait for ${source} to be measured (its mesh may still be being read), or Try again on it.`
}

/** A part's sign-off refused while a part made waits on its stock body's size, saying why. */
export interface StockSizeRefusal {
  error: 'stock_size_pending'
  message: string
}

/**
 * The first of `parts` made that is not priced for want of its stock body's size
 * (`stockSizePending`), its shape's part found among `shapes`; null for none.
 */
export const stockSizeRefusal = (
  parts: ReadonlyArray<StockPart & PartCount & Pick<Part, 'name'>>,
  shapes: ReadonlyArray<Shaped>,
): StockSizeRefusal | null => {
  for (const part of parts) {
    const message = partMade(part) ? stockSizePending(part, shapes) : null
    if (message) {
      return { error: 'stock_size_pending', message }
    }
  }
  return null
}

/**
 * The shapes of these assemblies with no part — never marked, or their part deleted — each read as
 * a part is for its size (`Shaped`): named as its body is, among its assembly's shapes
 * (`shapeNameOf`), and sized by its display mesh's box once that is `ready` (`meshBounds`), else
 * not measured. What a part cut from a body of such a shape is priced from. Through `manager`
 * where given.
 */
export const partlessShapes = async (
  assemblyIds: ReadonlyArray<string>,
  manager?: EntityManager,
): Promise<Array<Shaped>> => {
  if (assemblyIds.length === 0) {
    return []
  }
  const options: FindManyOptions<AssemblyShape> = {
    select: {
      assemblyId: true,
      shapeIndex: true,
      name: true,
      partId: true,
      meshBounds: true,
      meshStatus: true,
      assembly: { id: true, name: true },
    },
    relations: { assembly: true },
    where: { assemblyId: In([...assemblyIds]) },
  }
  const shapes = manager
    ? await manager.find(AssemblyShape, options)
    : await AssemblyShape.find(options)
  // Named over every shape of its assembly, those with parts included.
  const shapesOfAssembly = (assemblyId: string) =>
    shapes.filter((shape) => shape.assemblyId === assemblyId)
  return shapes
    .filter((shape) => shape.partId === null)
    .map((shape) => ({
      assemblyId: shape.assemblyId,
      shapeIndex: shape.shapeIndex,
      name: shapeNameOf(shape, shapesOfAssembly(shape.assemblyId), shape.assembly.name),
      length: shape.meshBounds?.length.toFixed(3) ?? null,
      width: shape.meshBounds?.width.toFixed(3) ?? null,
      height: shape.meshBounds?.height.toFixed(3) ?? null,
      meshStatus: shape.meshStatus,
    }))
}

/**
 * Every part of the assemblies of `parts` cut from a stock body — those not made among them, since
 * a body taken as stock may leave its shape's part counted 0 — and their shapes with no part
 * (`partlessShapes`), for `stockBodySizeOf`. Through `manager` where given: a caller in a
 * transaction reads on its connection.
 */
export const stockBodyParts = async (
  parts: ReadonlyArray<Pick<Part, 'assemblyId' | 'machiningStock'>>,
  manager?: EntityManager,
): Promise<Array<Shaped>> => {
  const assemblyIds = [...new Set(parts.filter(cutFromBody).map((part) => part.assemblyId))]
  if (assemblyIds.length === 0) {
    return []
  }
  const options: FindManyOptions<Part> = {
    select: {
      id: true,
      assemblyId: true,
      shapeIndex: true,
      name: true,
      length: true,
      width: true,
      height: true,
    },
    where: { assemblyId: In(assemblyIds) },
  }
  const shaped: Array<Shaped> = manager
    ? await manager.find(Part, options)
    : await Part.find(options)
  return [...shaped, ...(await partlessShapes(assemblyIds, manager))]
}

/** A part (`part`) whose stock is a body of the shape `:shapeIndex`, as `IDX_parts_stock_body_shape` indexes it. */
export const CUT_FROM_SHAPE = `part."machiningStock"->>'mode' = 'body' AND (part."machiningStock"->>'shapeIndex')::integer = :shapeIndex`

/** A part counted 0 as whether its size is wanted for another is read off it. */
export type SizedPart = PartCount &
  Pick<Part, 'assemblyId' | 'shapeIndex' | 'length' | 'width' | 'height'>

/**
 * Whether a part counted 0 is wanted measured for another: a part made of its assembly is cut from
 * a body of its shape, and it has no size yet. Whether it is sized free, by its shape's display
 * mesh, or billed is `sizeNeeded`'s.
 */
export const sizeWanted = async (manager: EntityManager, part: SizedPart): Promise<boolean> => {
  const shapeIndex = part.shapeIndex ?? null
  if (partMade(part) || shapeIndex === null || measuredSize(part) !== null) {
    return false
  }
  const cut = await manager
    .createQueryBuilder(Part, 'part')
    .where('part."assemblyId" = :assemblyId', { assemblyId: part.assemblyId })
    .andWhere(CUT_FROM_SHAPE, { shapeIndex })
    .getMany()
  return cut.some(partMade)
}

/**
 * Whether a part counted 0 is still to be measured, billed, for another: its size is wanted
 * (`sizeWanted`) and no display mesh of its shape will give it one — no shape stored, no Toolpath
 * part to ask, the file has no mesh (`none`), or its mesh failed. A mesh being read (`pending`) or
 * read (`ready`) sizes the part as it lands (`landShapeMeshes`), or as it is next asked
 * (`sizingMesh`); one never asked (null) is asked by `sizingMesh`, never billed for. Its model is
 * read (billed) to measure it, and nothing is planned (`runDecision`'s `measure`). Queried only for
 * an unmeasured part of a file counted 0.
 */
export const sizeNeeded = async (manager: EntityManager, part: SizedPart): Promise<boolean> => {
  if (!(await sizeWanted(manager, part))) {
    return false
  }
  const shapeIndex = part.shapeIndex ?? undefined
  const shape = await manager.findOne(AssemblyShape, {
    select: { id: true, enginePartId: true, meshStatus: true },
    where: { assemblyId: part.assemblyId, ...(shapeIndex === undefined ? {} : { shapeIndex }) },
  })
  return !shape?.enginePartId || MESH_WONT.has(shape.meshStatus)
}
