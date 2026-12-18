import { In, IsNull, type EntityManager } from 'typeorm'
import { partMade, type PartCount } from '@toolpath/quoting'
import { getDb } from '../data/db'
import { Assembly } from '../data/entities/assembly'
import { AssemblyShape, type MeshBounds } from '../data/entities/assembly-shape'
import { Part } from '../data/entities/part'
import type { MeshAsked } from './assembly-shapes'
import {
  getPartMesh,
  getPartMeshBounds,
  isTransient,
  readFile,
  requestPartMesh,
  UploadError,
  type DisplayMesh,
  type JobUpdate,
} from './engine'
import { findWorkspaceAssembly } from './workspace-records'
import { engineBudget } from './engine-budget'
import { coalesce } from './in-flight'
import { isFinal } from './job-stream'
import { bodyStockOf } from '@toolpath/quoting/inputs'
import { sizeWanted, type SizedPart } from './stock-body-size'
import { failure, log } from '../log'

/*
  Each shape's free display mesh (`docs/specs/assemblies.md`, Shapes): asked of its Toolpath part as
  the file's parts are made (`requestShapeMeshes`, unmetered), then followed — only while a quote
  stream watches its revision, as every job is — until it lands (`landShapeMeshes`): measured, its
  box kept on the shape and given to its part where that has no size yet, or failed with
  Toolpath's words. A file its inspection did not mesh has none to ask for (`none`).
*/

/** How many meshes are asked of Toolpath at once. */
const ASK_AT_ONCE = 4

export const MESH_FAILED = 'Toolpath could not make a display mesh of this body.'
export const MESH_UNMEASURED = 'Toolpath’s display mesh of this body could not be measured.'
export const MESH_GONE = 'Toolpath no longer has this body’s display mesh job.'

/** A display mesh to ask of a Toolpath part: under `idempotencyKey`, two asks start one job. */
export interface MeshAsk {
  enginePartId: string
  idempotencyKey?: string
}

/**
 * A display mesh asked of each Toolpath part, in order (`POST /v1/parts/{id}/mesh`, unmetered): its
 * job pending, failed with why it would not start, or — a refusal that may pass by itself (no
 * answer, 429, 5xx) — never asked (null), to be asked again (`sizingMesh`). None asked where the
 * file's inspection made no mesh (`hasMesh` false): each is `none`.
 */
export const requestShapeMeshes = async (
  apiKey: string,
  hasMesh: boolean,
  asks: ReadonlyArray<MeshAsk>,
): Promise<Array<MeshAsked>> => {
  if (!hasMesh) {
    return asks.map(() => ({ meshJobId: null, meshStatus: 'none', meshFailure: null }))
  }
  const asked: Array<MeshAsked> = []
  for (let start = 0; start < asks.length; start += ASK_AT_ONCE) {
    const batch = asks.slice(start, start + ASK_AT_ONCE)
    const answers = await Promise.all(
      batch.map((ask) => requestPartMesh(apiKey, ask.enginePartId, ask.idempotencyKey)),
    )
    asked.push(...answers.map(meshAskedOf))
  }
  return asked
}

/** A mesh ask's answer as its shape stores it: its job, failed, or — transient — never asked. */
const meshAskedOf = (answer: Awaited<ReturnType<typeof requestPartMesh>>): MeshAsked => {
  if ('jobId' in answer) {
    return { meshJobId: answer.jobId, meshStatus: 'pending', meshFailure: null }
  }
  return answer.transient
    ? { meshJobId: null, meshStatus: null, meshFailure: null }
    : { meshJobId: null, meshStatus: 'failed', meshFailure: answer.message }
}

/**
 * Give the part the size of its shape's display mesh, in the caller's transaction, where it has no
 * size yet — any of its three missing or zero (`measuredSize`) — along the file's axes, as a part
 * is measured. Whether it was given it.
 */
export const fillPartSize = async (
  manager: EntityManager,
  partId: string,
  box: MeshBounds,
): Promise<boolean> => {
  const written = await manager
    .createQueryBuilder()
    .update(Part)
    .set({
      length: box.length.toFixed(3),
      width: box.width.toFixed(3),
      height: box.height.toFixed(3),
    })
    .where('id = :partId', { partId })
    .andWhere(
      '("length" IS NULL OR "width" IS NULL OR "height" IS NULL OR "length" = 0 OR "width" = 0 OR "height" = 0)',
    )
    .execute()
  return (written.affected ?? 0) > 0
}

/** How a part's size is had free (`sizingMesh`). */
export type MeshSizing =
  /** Its shape's display mesh is being read: its job. */
  | { meshJobId: string }
  /** Its shape's mesh was read already, and its box given to the part now. */
  | 'sized'
  /** Toolpath could not be asked for the mesh just now (no answer, 429, 5xx): ask again later. */
  | 'later'

/**
 * How asking a shape its display mesh went: asked — or left, asked already — or not, Toolpath not
 * answering just now (no answer, 429, 5xx), with the wait it named (seconds) where it named one.
 */
type MeshAskOutcome = { asked: true } | { asked: false; retryAfter: number | null }

/** The shapes whose mesh is being asked here now, by id: two asks at once make one request. */
const asking = new Map<string, Promise<MeshAskOutcome>>()

/** A shape as its display mesh is asked of its Toolpath part. */
type AskedShape = Pick<AssemblyShape, 'id' | 'assemblyId' | 'enginePartId' | 'meshStatus'>

/**
 * Ask a shape never asked (`meshStatus` null) its display mesh, as `makeParts` asks, under the
 * shape's id as its idempotency key and once however many ask at once — none where the file's
 * inspection made no mesh (`hasMesh`, read by `readFile`; a file that can't be read is tried) —
 * claimed only while it is still unasked. Not asked where Toolpath could not be asked just now (no
 * answer, 429, 5xx), with the wait it named: it stays unasked. A shape asked already, or with no
 * Toolpath part, is left.
 */
const askShapeMesh = async (apiKey: string, shape: AskedShape): Promise<MeshAskOutcome> => {
  const { id, enginePartId } = shape
  if (shape.meshStatus !== null || !enginePartId) {
    return { asked: true }
  }
  return coalesce(asking, id, async (): Promise<MeshAskOutcome> => {
    // Read again: `shape` may predate an ask that settled here, or on another server, since.
    if (!(await AssemblyShape.existsBy({ id, meshStatus: IsNull() }))) {
      return { asked: true }
    }
    const assembly = await Assembly.findOne({
      select: { id: true, engineFileId: true },
      where: { id: shape.assemblyId },
    })
    const hasMesh = assembly?.engineFileId
      ? await readFile(apiKey, assembly.engineFileId).then(
          (file) => file.hasMesh,
          () => true,
        )
      : true
    const answer = hasMesh ? await requestPartMesh(apiKey, enginePartId, id) : null
    // One Toolpath could not be asked stays unasked, with the wait it named.
    if (answer && 'transient' in answer && answer.transient) {
      return { asked: false, retryAfter: answer.retryAfter }
    }
    const asked: MeshAsked = answer
      ? meshAskedOf(answer)
      : { meshJobId: null, meshStatus: 'none', meshFailure: null }
    // Claimed once: a shape another server asked meanwhile keeps its own job.
    await AssemblyShape.update({ id, meshStatus: IsNull() }, asked)
    return { asked: true }
  })
}

/**
 * How a part counted 0 whose size is wanted for another (`sizeWanted`) is given it free, by its
 * shape's display mesh: its job being read; a mesh read already whose box the part lacks — given
 * it now (`sized`); or a shape never asked asked now (`askShapeMesh`), and the quote's stream
 * lands it; `later` where Toolpath could not be asked just now. Null where the size is not wanted,
 * or no mesh will give it — no shape, no Toolpath part, `none` or `failed` — when it is measured,
 * billed (`sizeNeeded`).
 */
export const sizingMesh = async (apiKey: string, part: SizedPart): Promise<MeshSizing | null> => {
  const db = await getDb()
  if (part.shapeIndex === null || !(await sizeWanted(db.manager, part))) {
    return null
  }
  const where = { assemblyId: part.assemblyId, shapeIndex: part.shapeIndex }
  const read = () =>
    AssemblyShape.findOne({
      select: {
        id: true,
        assemblyId: true,
        enginePartId: true,
        partId: true,
        meshJobId: true,
        meshStatus: true,
        meshBounds: true,
      },
      where,
    })
  let shape = await read()
  if (!shape?.enginePartId) {
    return null
  }
  if (shape.meshStatus === 'ready' && shape.meshBounds && shape.partId) {
    const { partId, meshBounds } = shape
    const sized = await db.transaction((manager) => fillPartSize(manager, partId, meshBounds))
    return sized ? 'sized' : null
  }
  if (shape.meshStatus === null) {
    if (!(await askShapeMesh(apiKey, shape)).asked) {
      return 'later'
    }
    shape = await read()
  }
  return shape?.meshStatus === 'pending' && shape.meshJobId ? { meshJobId: shape.meshJobId } : null
}

/** When each shape Toolpath could not be asked its mesh is asked again, by shape. */
const askAfter = new Map<string, number>()

/**
 * Ask the display mesh of each stock shape with no part that a part made of `parts` is cut from,
 * where it was never asked (`meshStatus` null, after a refusal that may pass by itself): with no
 * part, nothing else sizes it (`partlessShapes`), and the part cut from it is not priced until it
 * lands. Free. Best-effort and never raising: one Toolpath could not be asked just now is left
 * for an ask after the wait it named, else a while ({@link MEASURE_BACKOFF_MS}).
 */
export const askStockShapeMeshes = async (
  apiKey: string,
  parts: ReadonlyArray<Pick<Part, 'assemblyId' | 'machiningStock'> & PartCount>,
): Promise<void> => {
  const wanted = parts.flatMap((part) => {
    const shapeIndex = bodyStockOf(part.machiningStock)?.shapeIndex ?? null
    return shapeIndex !== null && partMade(part)
      ? [{ assemblyId: part.assemblyId, shapeIndex }]
      : []
  })
  if (wanted.length === 0) {
    return
  }
  try {
    await askStockShapes(apiKey, wanted)
  } catch (error) {
    log.error('The display meshes of stock bodies could not be asked', failure(error))
  }
}

const askStockShapes = async (
  apiKey: string,
  wanted: ReadonlyArray<{ assemblyId: string; shapeIndex: number }>,
): Promise<void> => {
  const shapes = await AssemblyShape.find({
    select: { id: true, assemblyId: true, shapeIndex: true, enginePartId: true, meshStatus: true },
    where: {
      assemblyId: In([...new Set(wanted.map((part) => part.assemblyId))]),
      partId: IsNull(),
      meshStatus: IsNull(),
    },
  })
  await askInTurns(
    apiKey,
    shapes.filter((shape) =>
      wanted.some(
        (part) => part.assemblyId === shape.assemblyId && part.shapeIndex === shape.shapeIndex,
      ),
    ),
  )
}

/**
 * Ask each of `shapes` never asked its display mesh (`askShapeMesh`), a few at once, but those
 * waiting to be asked again, and each only while `may` allows. One Toolpath could not be asked
 * just now waits to be asked again: the `Retry-After` it named, else {@link MEASURE_BACKOFF_MS}.
 */
const askInTurns = async (
  apiKey: string,
  shapes: ReadonlyArray<AskedShape>,
  may: () => boolean = () => true,
): Promise<void> => {
  const now = Date.now()
  const unasked = shapes.filter(
    (shape) =>
      shape.meshStatus === null &&
      shape.enginePartId !== null &&
      shape.enginePartId !== '' &&
      (askAfter.get(shape.id) ?? 0) <= now,
  )
  await inTurns(unasked, ASK_AT_ONCE, async (shape) => {
    if (!may()) {
      return
    }
    const outcome = await askShapeMesh(apiKey, shape)
    if (outcome.asked) {
      askAfter.delete(shape.id)
    } else {
      const wait = outcome.retryAfter === null ? MEASURE_BACKOFF_MS : outcome.retryAfter * 1000
      askAfter.set(shape.id, Date.now() + wait)
    }
  })
}

/**
 * Ask again, from a quote stream's look, the display mesh of each of its revisions' shapes that
 * Toolpath could not be asked for as its file's parts were made (`meshStatus` null, a refusal that
 * may pass by itself): nothing else asks a shape no part is sized from, and an assembly is drawn
 * from its shapes' meshes. Free, but each ask is a request or two of the key's: made only while it
 * has requests to spare (`engineBudget.spare`), and one Toolpath could not be asked again is left
 * for the wait it named, else a while. Best-effort and never raising.
 */
export const askUnaskedShapeMeshes = async (
  apiKey: string,
  shapes: ReadonlyArray<ShapeMesh>,
): Promise<void> => {
  const spare = () => engineBudget.spare(apiKey)
  if (!shapes.some((shape) => shape.meshStatus === null) || !spare()) {
    return
  }
  try {
    await askInTurns(apiKey, shapes, spare)
  } catch (error) {
    log.error('The display meshes of bodies could not be asked again', failure(error))
  }
}

/** A shape as its display mesh is followed and said on the quote's stream. */
export type ShapeMesh = Pick<
  AssemblyShape,
  'id' | 'assemblyId' | 'shapeIndex' | 'enginePartId' | 'partId' | 'meshJobId' | 'meshStatus'
>

/** The shapes of these revisions' assemblies, this workspace's only, read afresh. */
export const revisionShapeMeshes = async (
  workspaceId: string,
  revisionIds: ReadonlyArray<string>,
): Promise<Array<ShapeMesh>> =>
  revisionIds.length === 0
    ? []
    : AssemblyShape.createQueryBuilder('shape')
        .select([
          'shape.id',
          'shape.assemblyId',
          'shape.shapeIndex',
          'shape.enginePartId',
          'shape.partId',
          'shape.meshJobId',
          'shape.meshStatus',
        ])
        .innerJoin('shape.assembly', 'assembly')
        .innerJoin('assembly.revision', 'revision')
        .innerJoin('revision.quote', 'quote')
        .where('quote.workspaceId = :workspaceId', { workspaceId })
        .andWhere('assembly.revisionId IN (:...revisionIds)', { revisionIds })
        .getMany()

/** What a mesh's landing writes: where it stands, its box, and why it failed. */
type Landing = Pick<AssemblyShape, 'meshStatus' | 'meshBounds' | 'meshFailure'>

/** How long to leave a mesh Toolpath could not be read for, where it named no wait. */
const MEASURE_BACKOFF_MS = 20_000

/** When each mesh job whose read may pass by itself is read again, by job. Pruned as it lands. */
const measureAfter = new Map<string, number>()

/** Forget every wait and ask under way: for tests, each of which answers its own. */
export const forgetShapeMeshWaits = () => {
  measureAfter.clear()
  asking.clear()
  askAfter.clear()
}

/**
 * How a mesh job that ended landed: measured, or failed saying why; null to look again. A job gone
 * from Toolpath's list is read all the same: the mesh it made may still be there.
 */
const landingOf = async (
  apiKey: string,
  shape: ShapeMesh & { meshJobId: string; enginePartId: string },
  job: JobUpdate,
): Promise<Landing | null> => {
  const failed = (meshFailure: string): Landing => ({
    meshStatus: 'failed',
    meshBounds: null,
    meshFailure,
  })
  if (job.status !== 'succeeded' && job.status !== 'gone') {
    const said = job.error?.trim() ?? ''
    return failed(said === '' ? MESH_FAILED : said)
  }
  if ((measureAfter.get(shape.meshJobId) ?? 0) > Date.now()) {
    return null
  }
  try {
    const box = await getPartMeshBounds(apiKey, shape.enginePartId, shape.meshJobId)
    measureAfter.delete(shape.meshJobId)
    if (!box) {
      return failed(job.status === 'gone' ? MESH_GONE : MESH_UNMEASURED)
    }
    const meshBounds: MeshBounds = { length: box.x, width: box.y, height: box.z }
    return { meshStatus: 'ready', meshBounds, meshFailure: null }
  } catch (error) {
    // A read Toolpath may get past by itself is read again once the wait it asked for, else a while.
    if (error instanceof UploadError && isTransient(error)) {
      const wait = error.retryAfter === null ? MEASURE_BACKOFF_MS : error.retryAfter * 1000
      measureAfter.set(shape.meshJobId, Date.now() + wait)
      return null
    }
    measureAfter.delete(shape.meshJobId)
    return failed(error instanceof UploadError ? error.message : MESH_UNMEASURED)
  }
}

/** How many pending meshes are followed at once: a job whose stream hangs holds up no others. */
const FOLLOW_AT_ONCE = 4

/** Each of `items` through `run`, at most `limit` at once, the answers in their order. */
export const inTurns = async <T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<Array<R>> => {
  const answers: Array<R> = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const index = next
      next += 1
      answers[index] = await run(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return answers
}

/**
 * Move each pending shape's display mesh on to wherever its job has got to, from what its event
 * stream last said (`follow`), several at once: one still running is left for the next look; one
 * that ended is measured and `ready`, its box given to the shape's part where that has no size yet
 * (`measuredSize`; along the file's axes, as a part is measured) in the same transaction, or
 * `failed` with Toolpath's words. Written only from the job it names, so a mesh asked again since
 * is not moved by the old one. The shapes as they now stand.
 */
export const landShapeMeshes = async (
  shapes: ReadonlyArray<ShapeMesh>,
  apiKey: string,
  follow: (jobId: string) => Promise<JobUpdate | null>,
): Promise<Array<ShapeMesh>> =>
  inTurns(shapes, FOLLOW_AT_ONCE, async (shape): Promise<ShapeMesh> => {
    const { meshJobId, enginePartId, partId } = shape
    if (shape.meshStatus !== 'pending' || !meshJobId || !enginePartId) {
      return shape
    }
    const job = await follow(meshJobId)
    const landing =
      job && isFinal(job)
        ? await landingOf(apiKey, { ...shape, meshJobId, enginePartId }, job)
        : null
    if (!landing) {
      return shape
    }
    const landed = await (
      await getDb()
    ).transaction(async (manager) => {
      const written = await manager.update(
        AssemblyShape,
        { id: shape.id, meshJobId, meshStatus: 'pending' },
        landing,
      )
      if ((written.affected ?? 0) === 0) {
        return false
      }
      if (landing.meshBounds && partId) {
        await fillPartSize(manager, partId, landing.meshBounds)
      }
      return true
    })
    return landed ? { ...shape, meshStatus: landing.meshStatus } : shape
  })

/** The mesh jobs still followed for these shapes: those pending. */
export const meshJobsWaitedOn = (shapes: ReadonlyArray<ShapeMesh>): Array<string> =>
  shapes.flatMap((shape) =>
    shape.meshStatus === 'pending' && shape.meshJobId ? [shape.meshJobId] : [],
  )

/** Why a shape's display mesh can't be had: no such shape, or none landed to draw. */
export type ShapeMeshRefusal =
  | { error: 'not_found'; message: string; status: 404 }
  | { error: 'not_meshed'; message: string; status: 404 }
  | { error: 'mesh_unavailable'; message: string; status: 410 | 429 | 502 }

export const NO_SUCH_SHAPE: ShapeMeshRefusal = {
  error: 'not_found',
  message: 'No such assembly or body.',
  status: 404,
}

const NOT_MESHED: ShapeMeshRefusal = {
  error: 'not_meshed',
  message: 'This body has no display mesh yet.',
  status: 404,
}

/**
 * Where to fetch the display mesh of the workspace's assembly's shape (`GET /v1/parts/{id}/mesh`,
 * unmetered), the mesh its job made: drawn whether or not the shape has a part. A URL, not the
 * bytes, as a part's mesh is (`/api/parts/:id/mesh`), with the counts and face spans the viewer
 * draws and picks it by. Only once it is `ready`.
 */
export const shapeMeshUrl = async (
  workspaceId: string,
  apiKey: string,
  assemblyId: string,
  shapeIndex: number,
): Promise<DisplayMesh | ShapeMeshRefusal> => {
  const assembly = await findWorkspaceAssembly(workspaceId, assemblyId)
  const shape = assembly
    ? await AssemblyShape.findOne({
        select: { enginePartId: true, meshJobId: true, meshStatus: true },
        where: { assemblyId, shapeIndex },
      })
    : null
  if (!shape) {
    return NO_SUCH_SHAPE
  }
  if (shape.meshStatus !== 'ready' || !shape.enginePartId || !shape.meshJobId) {
    return NOT_MESHED
  }
  try {
    return (await getPartMesh(apiKey, shape.enginePartId, shape.meshJobId)) ?? NOT_MESHED
  } catch (error) {
    return {
      error: 'mesh_unavailable',
      message: 'Could not read this body’s mesh.',
      // Gone past Toolpath's window, or asked to slow down, said so; anything else Toolpath's fault.
      status:
        error instanceof UploadError && (error.status === 410 || error.status === 429)
          ? error.status
          : 502,
    }
  }
}
