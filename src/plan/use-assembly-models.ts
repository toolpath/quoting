import { useEffect, useMemo, useRef, useState } from 'react'
import { modelOf, partMarked } from '@toolpath/quoting'
import type { PartModel } from '@toolpath/viewer'
import { displayMeshModel, normalizePartReport } from '@toolpath/viewer/engine'
import { fetchShapeMesh, shapeMeshPath, type AssemblyBody, type PartSummary } from '../api'
import {
  forgetPartReports,
  landedPartReport,
  readPartReport,
  reportKeyOf,
} from '../estimate/part-reports'
import { isRenderable } from '../estimate/report-ready'
import {
  bodyCopies,
  copiesOf,
  shapeCopiesOf,
  shapeItemId,
  type AssemblyModel,
} from '../viewer/assembly-items'
import { engineRead } from './read-queue'
import { shapeOfPart } from './shape-marks'

/*
  An assembly's parts as the viewer draws them: each part's own report, read as the Plan page reads
  a part's. Only a part whose model is ready is read — one still being analysed is drawn once the
  quote's stream says it is, and a part that failed is not drawn — so nothing here asks Toolpath
  for anything the page's watching of the quote does not already follow. The reads wait their turn
  behind the part open's (`readPartReport`), and are dropped as the viewer goes. A part whose read
  is refused, after the queue's own tries, is left out until the parts are next looked at: read
  again, or mounted again.

  A part whose shape's free display mesh is `ready` (its body's `meshStatus`) is drawn from that
  instead (`displayMeshModel`: each face a region, so it is picked as a report's is), whether or not
  its report could be: a part counted 0, never analysed, is drawn too. Its model is read by the
  shape's mesh path and job (`shapeMeshPath`, `meshJobId`), once, read again once its presigned
  link may have run out, and dropped as the viewer goes; the viewer's geometry cache keys its mesh
  by the artifact, as every Engine mesh. A mesh refused (gone, not meshed, Toolpath slowing us
  down past the queue's own tries) leaves its part drawn from its report, and is not asked for
  again until its shape's mesh is another.

  A shape of the file with no part is drawn from its display mesh too, once `ready`, keyed by its
  shape (`shapeItemId`): a body not quoted, as is a part not marked (`AssemblyModel.body`). One
  whose mesh is refused is not drawn: it has no report.
*/

/**
 * Each report's model, by the report read (`readPartReport`, shared with the part's own viewer).
 * Kept across the page's two modes, so moving between assembly mode and a part neither reads every
 * part's report again nor makes its model again.
 */
const models = new WeakMap<object, PartModel>()

const modelOfReport = (report: object): PartModel => {
  const held = models.get(report)
  if (held) {
    return held
  }
  const model = normalizePartReport(report)
  models.set(report, model)
  return model
}

/** The part's model, or null where its report can't be drawn; refused, `MISSING`. */
const readModel = (part: PartSummary, signal: AbortSignal): Promise<PartModel | null | Missing> =>
  readPartReport(part.id, reportKeyOf(part), { signal }).then(
    (report) => (isRenderable(report) ? modelOfReport(report) : null),
    () => MISSING,
  )

const MISSING = Symbol('missing')
type Missing = typeof MISSING

/**
 * A part's model as read, or a shape's with no part (`shapeIndex`): its copies, and whether it is a
 * body not quoted, are joined from the file's bodies as they land.
 */
type ReadModel = Omit<AssemblyModel, 'copies' | 'body'> & {
  /** A shape with no part, by its index; null for a part. */
  shapeIndex: number | null
  marked: boolean
}

const NONE: ReadonlyArray<ReadModel> = []

/**
 * How long a shape's display mesh model is drawn from before it is read again: inside the fifteen
 * minutes its presigned link is good for, so geometry the viewer let go is read from a live one.
 */
const SHAPE_MESH_FRESH_MS = 10 * 60_000

const isFresh = (at: number) => Date.now() - at < SHAPE_MESH_FRESH_MS

/**
 * A shape's display mesh to draw: where it is served (`shapeMeshPath`), and `key`, that and the job
 * that made it — what its model is kept by, so a mesh asked again is read afresh.
 */
interface ShapeMeshRef {
  path: string
  key: string
}

/** One read of a shape's mesh model, shared by those drawing it, and dropped once none is. */
interface ShapeRead {
  at: number
  readers: number
  settled: boolean
  controller: AbortController
  model: Promise<PartModel>
}

/** The shape mesh reads under way or landed, by key. */
const shapeReads = new Map<string, ShapeRead>()
/** The shape models landed, by key, and when: drawn at once as the page opens, while fresh. */
const shapeModels = new Map<string, { at: number; model: PartModel }>()
/**
 * The shape meshes refused, by key: their parts are drawn from their reports, and the mesh is not
 * asked for again until its shape's mesh is another (its job, or its status, changes).
 */
const refusedMeshes = new Set<string>()

const startShapeRead = ({ path, key }: ShapeMeshRef): ShapeRead => {
  const controller = new AbortController()
  const read: ShapeRead = {
    at: Date.now(),
    readers: 0,
    settled: false,
    controller,
    model: engineRead((signal) => fetchShapeMesh(path, signal), {
      signal: controller.signal,
    })
      .then((mesh) => {
        const model = displayMeshModel(mesh)
        shapeModels.set(key, { at: read.at, model })
        return model
      })
      .finally(() => {
        read.settled = true
      }),
  }
  shapeReads.set(key, read)
  return read
}

/**
 * The shape's display mesh model, read once while fresh and shared, cut off once every reader's
 * `signal` has aborted; refused, `MISSING`, and remembered (`refusedMeshes`).
 */
const readShapeModel = (mesh: ShapeMeshRef, signal: AbortSignal): Promise<PartModel | Missing> => {
  const held = shapeReads.get(mesh.key)
  const read =
    held && isFresh(held.at) && !held.controller.signal.aborted ? held : startShapeRead(mesh)
  read.readers += 1
  const leave = () => {
    read.readers -= 1
    if (read.readers === 0 && !read.settled) {
      read.controller.abort()
      if (shapeReads.get(mesh.key) === read) {
        shapeReads.delete(mesh.key)
      }
    }
  }
  signal.addEventListener('abort', leave, { once: true })
  return read.model
    .then(
      (model): PartModel | Missing => model,
      (): Missing => {
        if (shapeReads.get(mesh.key) === read) {
          shapeReads.delete(mesh.key)
        }
        // Cut off as its readers went is no refusal: it is read again when next drawn.
        if (!read.controller.signal.aborted) {
          refusedMeshes.add(mesh.key)
        }
        return MISSING
      },
    )
    .finally(() => signal.removeEventListener('abort', leave))
}

/**
 * The part's shape's display mesh where it is drawn from that: its body's shape's mesh is `ready`,
 * and was not refused. Null to draw it from its report.
 */
const shapeMeshOf = (
  part: PartSummary,
  bodies: ReadonlyArray<AssemblyBody> | null,
): ShapeMeshRef | null => {
  const body = bodies?.find(
    (each) => each.partId === part.id && each.shapeIndex !== null && each.meshStatus === 'ready',
  )
  return body ? meshRefOf(part.assemblyId, body) : null
}

/**
 * A part to draw, and what from: its shape's display mesh, or its report; or a shape with no part
 * (`part` null), from its mesh.
 */
interface Drawn {
  id: string
  part: PartSummary | null
  shapeIndex: number | null
  count: number
  mesh: ShapeMeshRef | null
}

/** The mesh of a shape's display, where it is `ready` and not refused; else null. */
const meshRefOf = (
  assemblyId: string,
  body: Pick<AssemblyBody, 'shapeIndex' | 'meshStatus' | 'meshJobId'>,
): ShapeMeshRef | null => {
  if (body.shapeIndex === null || body.meshStatus !== 'ready') {
    return null
  }
  const path = shapeMeshPath(assemblyId, body.shapeIndex)
  const key = `${path}#${body.meshJobId ?? ''}`
  return refusedMeshes.has(key) ? null : { path, key }
}

/**
 * The file's shapes with no part, to draw from their display meshes: each with its copies counted
 * as the tree counts them (`bodyCopies`, every body of it), in shape order.
 */
const partlessShapes = (
  assemblyId: string | null,
  bodies: ReadonlyArray<AssemblyBody> | null,
): Array<Drawn> => {
  const shapes = new Map<number, Drawn>()
  for (const body of bodies ?? []) {
    if (assemblyId === null || body.partId !== null || body.shapeIndex === null) {
      continue
    }
    const held = shapes.get(body.shapeIndex)
    if (held) {
      held.count += bodyCopies(body)
      continue
    }
    const mesh = meshRefOf(assemblyId, body)
    if (mesh) {
      shapes.set(body.shapeIndex, {
        id: shapeItemId(body.shapeIndex),
        part: null,
        shapeIndex: body.shapeIndex,
        count: bodyCopies(body),
        mesh,
      })
    }
  }
  return [...shapes.values()].sort((a, b) => (a.shapeIndex ?? 0) - (b.shapeIndex ?? 0))
}

/** Forget every read: for tests, each of which serves its own reports and meshes. */
export const forgetAssemblyModels = () => {
  forgetPartReports()
  shapeReads.clear()
  shapeModels.clear()
  refusedMeshes.clear()
}

/** The shape's mesh model landed, while fresh. */
const landedShapeModel = (key: string): PartModel | undefined => {
  const landed = shapeModels.get(key)
  return landed && isFresh(landed.at) ? landed.model : undefined
}

/** A part's or shape's model, as read. */
const readModelOf = ({ id, part, shapeIndex, count }: Drawn, model: PartModel): ReadModel => ({
  id,
  model,
  count,
  shapeIndex,
  marked: part !== null && partMarked(part),
})

/** What the parts' models are, so far as they have landed: undefined until all have. */
const landedModels = (drawn: ReadonlyArray<Drawn>): ReadonlyArray<ReadModel> | undefined => {
  const landed: Array<ReadModel> = []
  for (const each of drawn) {
    const { part, mesh } = each
    const report = mesh || !part ? null : landedPartReport(part.id, reportKeyOf(part))
    const model = mesh ? landedShapeModel(mesh.key) : report ? modelOfReport(report) : undefined
    if (!model) {
      return undefined
    }
    landed.push(readModelOf(each, model))
  }
  return landed
}

/**
 * The models of `parts` that can be drawn — from its shape's display mesh where that is `ready`
 * (`bodies` say), else its report — with each part's count and its copies where its file places
 * them (`bodies`; one at the identity until they are read), in the order given; then the file's
 * shapes with no part whose meshes are `ready`, as bodies not quoted, as is a part not marked. Parts
 * already read are drawn at once, as the page opens; otherwise the models last read stay while
 * the parts change, until every part ready to read has been read again, so the assembly is shown
 * whole; `reading` until then.
 */
export const useAssemblyModels = (
  parts: ReadonlyArray<PartSummary>,
  bodies: ReadonlyArray<AssemblyBody> | null = null,
): { models: ReadonlyArray<AssemblyModel>; reading: boolean } => {
  const drawn = [
    ...parts.flatMap((part): Array<Drawn> => {
      const mesh = shapeMeshOf(part, bodies)
      return mesh || modelOf(part.state) === 'ready'
        ? [{ id: part.id, part, shapeIndex: null, count: part.count, mesh }]
        : []
    }),
    ...partlessShapes(parts[0]?.assemblyId ?? null, bodies),
  ]
  // What the models depend on: which parts and shapes, what each is drawn from, their counts and marks.
  const key = drawn
    .map(
      ({ id, part, mesh, count }) =>
        `${id}:${mesh?.key ?? (part ? reportKeyOf(part) : '')}:${count}:${String(part ? partMarked(part) : false)}`,
    )
    .join('\n')
  const [read, setRead] = useState<{
    key: string
    models: ReadonlyArray<ReadModel>
    /** A part's read was refused: it is left out, and read again on the next look. */
    missing: boolean
  }>(() => {
    const landed = landedModels(drawn)
    return landed
      ? { key, models: landed, missing: false }
      : { key: '', models: NONE, missing: false }
  })
  // Each look again at the parts (`parts`, read anew) while one is missing: it is read again.
  const looked = useRef({ parts, look: 0 })
  if (looked.current.parts !== parts) {
    looked.current = { parts, look: looked.current.look + (read.missing ? 1 : 0) }
  }
  const { look } = looked.current
  useEffect(() => {
    if (key === read.key && !read.missing) {
      return
    }
    const controller = new AbortController()
    void Promise.all(
      drawn.map(async (each) => {
        const { part, mesh } = each
        const fromMesh = mesh ? await readShapeModel(mesh, controller.signal) : MISSING
        // Its mesh refused, a part Toolpath has a model of is drawn from its report as before; a
        // shape with no part has none, and is not drawn.
        const model =
          fromMesh !== MISSING
            ? fromMesh
            : part && (!mesh || modelOf(part.state) === 'ready')
              ? await readModel(part, controller.signal)
              : null
        return model === MISSING || model === null ? model : readModelOf(each, model)
      }),
    ).then((models) => {
      if (!controller.signal.aborted) {
        setRead({
          key,
          models: models.filter((each): each is ReadModel => each !== null && each !== MISSING),
          missing: models.includes(MISSING),
        })
      }
    })
    return () => controller.abort()
    // `drawn` is read through `key`, which is everything taken from it; `read.key` is what it was.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, look])
  const models = useMemo(
    () =>
      read.models.map(({ shapeIndex, marked, ...model }): AssemblyModel => ({
        ...model,
        copies:
          shapeIndex === null ? copiesOf(model.id, bodies) : shapeCopiesOf(shapeIndex, bodies),
        shapeIndex: shapeIndex ?? shapeOfPart(bodies, model.id),
        body: !marked,
      })),
    [read.models, bodies],
  )
  return { models, reading: read.key !== key }
}
