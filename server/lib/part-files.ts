import type { EngineFileBody } from './engine'

/*
  An uploaded file's bodies, grouped by shape: each distinct shape is one part, made at Toolpath
  from its first body. Toolpath says which shape each body is (`shape`, the index of the first body
  it matches); this reads that and nothing else. How many of a shape the file needs is Toolpath's
  to say (`shape.count`, with the part made of it).
*/

/** One distinct shape of a file, as a part is made of it. */
export interface FileShape {
  /** Which of the file's shapes it is, from 0, in the order of their first bodies. */
  shapeIndex: number
  /** Its lowest-indexed body: the one its part is made from. */
  bodyIndex: number
  /** The name the file gives that body, if any, as it gives it (`shapeNameOf` names the shape). */
  name: string | null
}

/** The file's bodies grouped by shape, in the order of each shape's lowest body. */
export const shapesOf = (bodies: ReadonlyArray<EngineFileBody>): Array<FileShape> => {
  const groups = new Map<number, Array<EngineFileBody>>()
  for (const body of bodies) {
    groups.set(body.shape, [...(groups.get(body.shape) ?? []), body])
  }
  return [...groups.values()]
    .map((group) => {
      const first = group.reduce((lowest, body) => (body.index < lowest.index ? body : lowest))
      return { bodyIndex: first.index, name: first.name }
    })
    .sort((a, b) => a.bodyIndex - b.bodyIndex)
    .map((shape, shapeIndex) => ({ shapeIndex, ...shape }))
}

/**
 * The name an upload gives its part, unless one is typed with it: the file's, without its
 * extension. A part named otherwise has been renamed, and keeps that name as its file is read.
 */
export const uploadName = (filename: string): string => filename.replace(/\.[^.]+$/, '')

/** A name a CAD tool gives a body by default: `Body1`, `Solid_3`, `Part:1`, `Körper2` and the like. */
const DEFAULT_BODY_NAME = /^(?:body|solid|part|shape|component|körper)(?:[\s_.:-]*\d+)?$/iu

/**
 * Whether a body's name is one its CAD tool gave it by default (`DEFAULT_BODY_NAME`), compared
 * trimmed and in any case: `Body`, `Solid`, `Part`, `Shape`, `Component` or `Körper`, optionally
 * followed by spaces, `_`, `-`, `.` or `:` and a number.
 */
export const isDefaultBodyName = (name: string): boolean => DEFAULT_BODY_NAME.test(name.trim())

/** A name as compared with the file's others: trimmed, in any case. */
const nameKey = (name: string): string => name.trim().toLocaleLowerCase()

/**
 * A shape's name, as its body is labelled and its part named, over all of its file's shapes
 * (`shapes`): a file of one shape is the upload (`uploadName`), whatever its body is called. In a
 * file of more, a shape whose lowest body's name is its own keeps it, trimmed: one given, not a
 * CAD tool's default (`isDefaultBodyName`), and no other shape's (compared trimmed, in any case).
 * Every other — nameless, a default, or a name shared — is `Body N`, its shape's place in the file
 * (`shapeIndex` + 1), never the upload's. So a Fusion 360 or SolidWorks export, whose every body
 * is `Body1` (the names it gives are its components', which Toolpath does not read), is Body 1 to
 * Body N. The stored shape keeps its body's name as the file gives it; this derives from it.
 */
export const shapeNameOf = (
  { shapeIndex, name }: Pick<FileShape, 'shapeIndex' | 'name'>,
  shapes: ReadonlyArray<Pick<FileShape, 'name'>>,
  uploadName: string,
): string => {
  if (shapes.length <= 1) {
    return uploadName
  }
  const own =
    name !== null &&
    name.trim() !== '' &&
    !isDefaultBodyName(name) &&
    shapes.filter((other) => other.name !== null && nameKey(other.name) === nameKey(name))
      .length === 1
  return own ? name.trim() : `Body ${shapeIndex + 1}`
}

/**
 * Which of the file's shapes each body is, as `shapesOf` numbers them: null for an index the file
 * has no body at.
 */
export const bodyShapes = (
  bodies: ReadonlyArray<EngineFileBody>,
): ((bodyIndex: number) => number | null) => {
  const byLowest = new Map(shapesOf(bodies).map((shape) => [shape.bodyIndex, shape.shapeIndex]))
  const shapeOfBody = new Map(bodies.map((body) => [body.index, byLowest.get(body.shape) ?? null]))
  return (bodyIndex) => shapeOfBody.get(bodyIndex) ?? null
}
