import { randomUUID } from 'node:crypto'
import {
  createToolpathClient,
  FetchError,
  ResponseError,
  uploadToPresignedUrl,
} from '@toolpath/api'
import type {
  FileBody,
  FileBodyBoundingBox,
  FileShape,
  FileShapePlacement,
  FileShapePlacementPlacement,
  PartResponse,
  PlanResponse,
  PlanSpec,
  ToolpathClient,
  UpdatePartRequest,
} from '@toolpath/api'
import { RotatingToolAssemblySchema, type RotatingToolAssembly } from '@toolpath/tool-support'
import {
  isViseGrip,
  isWorkholding,
  sameDirection,
  type EnginePlan,
  type PlanDirection,
  type SetupPlan,
  type TrimmedFeature,
  type Workholding,
} from '@toolpath/plan'
import { refusalWordsFor, type SentStock } from '@toolpath/quoting/inputs'
import type { OutsideCrib, ToolLibraryOf } from '../../src/estimate/adapter'
import { featureSheet, type FeatureSheet } from '@toolpath/dfm/model'
import type { FeatureGeometry, GeometryFeature } from '../../src/common/dfm-flags'
import type { ImplicitToolLibrarySettings } from '../../src/common/implicit-tool-libraries'
import type { KernelMaterial } from './materials'
import { config } from '../config'
import { failure, log } from '../log'
import { engineBudget, SLOWED_WAIT_MAX_MS } from './engine-budget'
import { glbBounds, stlBounds, type Dimensions } from './mesh-bounds'
import { isObject } from '../../src/common/is-record'

/**
 * A tool library as the Engine takes it: an implicit one is its name and families' settings (mm); a
 * Fusion one is the Engine's id for its uploaded file.
 */
export type EngineToolLibrary =
  | ({ kind: 'implicit'; name?: string } & ImplicitToolLibrarySettings)
  | { kind: 'fusion'; toolLibraryId: string }

/**
 * What a part is planned for: the material its tools are synthesized for, the tool crib they come
 * from — its tool libraries — and the machine it runs on. Sent as the body of a new plan.
 *
 * Always the whole crib: a new plan has only the crib sent, so a library taken out of a part's crib
 * stops shaping its tools on the next run.
 */
export interface PlanOptions {
  material: KernelMaterial
  /**
   * The crib a plan's setups take where they state none; left out where every setup of its plan
   * spec states its own.
   */
  toolCrib?: Array<EngineToolLibrary>
  /**
   * The machine it runs on, left out for none — the Engine takes no null here. It records the
   * machine with the plan, and holds every tool under its `maxRpm`.
   */
  machine?: EngineMachine
  /**
   * The plan as edited here, stated for Toolpath to extend (Engine API 1.19): its setups first, in
   * order, each machining at least the features pinned there. Null clears what a plan was told
   * before; absent leaves it — and is left out of the body, so an Engine that does not take it plans
   * as before.
   */
  setupPlan?: SetupPlan | null
  /**
   * Faces already at their final surface (near-net stock): indices into the part report's regions,
   * with the kernel version of the report they were marked on (Engine API 1.19). An index means
   * something only under that kernel, so a plan made by another fails as `stale_regions` rather
   * than leaving other faces uncut. Null clears them; absent leaves them.
   */
  doneRegions?: DoneRegions | null
  /**
   * The plan stated by region index (Engine API's experimental `planSpec`), in place of
   * `setupPlan` and `doneRegions`, which it is refused beside. Each of its setups may state its
   * own machine, crib and workholding (Engine API 1.53, experimental); one that leaves one out
   * takes this request's.
   */
  planSpec?: PlanSpec
  /**
   * Give every pass the crib's tools can't play a tool from past it, marked `outsideCrib` (Engine API
   * 1.21): the crib's tools first, always. Sent on every plan.
   */
  fallbackTools: boolean
  /**
   * How the part is held while it is planned (Engine API 1.24): `syntheticVise` grips the stock in
   * the first setup and the part after, so a jaw blocks the reach it would; `thinAir` holds it by
   * nothing; `vacuumTable` holds it from below. Left out where every setup of its plan spec says
   * how it is held.
   */
  workholding?: Workholding
  /**
   * Initial machining stock: the part's policy, or a body of its file by its index
   * (`SentBodyStock`, Engine API 1.35); left out for a legacy part with none saved.
   */
  stock?: SentStock
}

/** Done faces as the Engine takes them: region indices, and the kernel that numbered them. */
export interface DoneRegions {
  kernelVersion: string
  regions: Array<number>
}

/** A machine as the Engine takes it. */
export interface EngineMachine {
  name?: string
  /** The spindle's top speed, rev/min. */
  maxRpm?: number
  toolChangeSeconds?: number
  /**
   * How far it tilts its tool, degrees (Engine API 1.53, experimental): sent with a 3+2 setup's
   * machine only. Left out, none.
   */
  maxTiltDeg?: number
}

/**
 * Talking to the Toolpath Engine API about parts, through its own SDK.
 *
 * `@toolpath/api` is generated from the same OpenAPI document the API is served from, so the
 * request shapes and the response types here cannot drift from the service the way a hand-written
 * client does. It also ships `uploadToPresignedUrl`, which is the one step that does not go to the
 * API at all.
 *
 * All of it runs on the server rather than in the browser, for two reasons the SDK's own docs give:
 * a bearer key in client-side JavaScript is readable by anyone, and the Engine API's CORS is
 * per-key — a browser calling it directly would need every deployment's origin registered against
 * every customer's key. The browser talks to this app; this app talks to Toolpath.
 */
/** Where the Toolpath Engine API lives. */
export const TOOLPATH_API_URL = config.toolpath.apiUrl

/** What every Engine API request's URL starts with: a presigned artifact's does not. */
const ENGINE_PATHS = `${TOOLPATH_API_URL.replace(/\/+$/, '')}/`

/** A URL's path as the server reads it: dot segments resolved, repeated slashes as one. */
const pathOf = (url: string): string => new URL(url).pathname.replace(/\/{2,}/g, '/')

/**
 * Key validation (`POST /v1/keys/validate`) is in front of every request this app serves, so it
 * is never paced. Told by its normalised path, so a trailing slash in `TOOLPATH_API_URL` (or a
 * doubled one in the URL) does not matter, and no other path can pass for it.
 */
const KEY_VALIDATION_PATH = pathOf(`${ENGINE_PATHS}v1/keys/validate`)
const isKeyValidation = (url: string): boolean => pathOf(url) === KEY_VALIDATION_PATH

/** How long one request to Toolpath may take before it counts as unanswered. */
const ENGINE_TIMEOUT_MS = 30_000

/**
 * Send a request to the Engine API made with `apiKey` within the key's budget (`engine-budget.ts`):
 * once one of its requests is free, a 429 answered to it pausing the key for its `Retry-After` (at
 * most {@link SLOWED_WAIT_MAX_MS}, which the budget caps).
 * Nothing is resent here. Anything else — a presigned artifact's URL, a request with no key, a key's
 * validation — is sent as it is, outside the key's budget.
 */
const paced = async (
  url: string,
  init: RequestInit,
  apiKey: string | undefined,
  send: () => Promise<Response>,
): Promise<Response> => {
  if (!apiKey || !url.startsWith(ENGINE_PATHS) || isKeyValidation(url)) {
    return send()
  }
  await engineBudget.take(apiKey, init.signal ?? undefined)
  const response = await send()
  const wait = response.status === 429 ? retryAfterOf(response) : null
  if (wait !== null) {
    engineBudget.pause(apiKey, wait)
  }
  return response
}

/**
 * A request to Toolpath that gives up after {@link ENGINE_TIMEOUT_MS} rather than holding the
 * request that made it open for as long as Toolpath does — a quote read, a stream's poll, a plan
 * being sent. A signal of the caller's own still aborts it sooner. One to the Engine API made with
 * `apiKey` waits its turn in the key's budget first ({@link paced}); its timeout counts from when it
 * is sent.
 */
export const engineFetch = (
  url: string,
  init: RequestInit = {},
  apiKey?: string,
): Promise<Response> =>
  paced(url, init, apiKey, () => {
    const timeout = AbortSignal.timeout(ENGINE_TIMEOUT_MS)
    return fetch(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    })
  })

/**
 * The SDK client for a key: every call to the Engine API goes through it, under
 * {@link ENGINE_TIMEOUT_MS} and within the key's budget. The origin only — the SDK's generated
 * paths already carry `/v1`.
 */
export const engineClient = (apiKey: string): ToolpathClient => {
  const fetch: typeof globalThis.fetch = (input, init) =>
    engineFetch(input instanceof Request ? input.url : String(input), init, apiKey)
  return createToolpathClient({ apiKey, baseUrl: TOOLPATH_API_URL, fetch })
}
const clientFor = engineClient

/** The status Toolpath refused a call with, or null when it did not refuse it. */
export const refusedStatus = (error: unknown): number | null =>
  error instanceof ResponseError ? error.response.status : null

/** No answer came back — not a refusal, nor an answer the SDK could not read. */
export const unanswered = (error: unknown): boolean => error instanceof FetchError

/**
 * A billed call, sent once more when no answer came back. Toolpath may have taken it before the line
 * dropped; under the same `Idempotency-Key` the second answers with that job rather than billing a
 * second. An answer that could not be read is not resent: Toolpath took that request.
 */
const resendUnanswered = <T>(send: () => Promise<T>): Promise<T> =>
  send().catch((error: unknown): Promise<T> => {
    if (unanswered(error)) {
      return send()
    }
    throw error
  })

/**
 * The longest wait for Toolpath slowing a key down (429) that a billed send sits out before trying
 * once more, and the longest a 429 pauses the key: a longer `Retry-After` is not one window
 * passing, and the refusal is said instead.
 */
export { SLOWED_WAIT_MAX_MS }

/** How long a refusal asks a send to wait before trying again: a 429 naming a wait within the cap. */
const slowedWaitMs = (error: unknown): number | null => {
  if (!(error instanceof ResponseError) || error.response.status !== 429) {
    return null
  }
  const seconds = retryAfterOf(error.response)
  return seconds !== null && seconds * 1000 <= SLOWED_WAIT_MAX_MS ? seconds * 1000 : null
}

/**
 * A billed send ({@link resendUnanswered}), tried once more after the wait Toolpath named when it
 * refused it for the key's request rate (429 `rate_limited`). A key may make only so many requests
 * a minute, and a file's parts marked at once each send an analysis and a plan: without the wait,
 * all but the first few were refused and failed for good, though a minute later Toolpath would
 * have taken them. The second send is under the same `Idempotency-Key`, and a 429 is refused
 * before anything is queued, so it is billed once. Once only: a second 429, one naming no wait or
 * one past {@link SLOWED_WAIT_MAX_MS}, and any other refusal, are answered as they came.
 */
const resendSlowed = <T>(send: () => Promise<T>): Promise<T> =>
  resendUnanswered(send).catch(async (error: unknown) => {
    const wait = slowedWaitMs(error)
    if (wait === null) {
      throw error
    }
    await new Promise((resolve) => setTimeout(resolve, wait))
    return resendUnanswered(send)
  })

/** What Toolpath called the uploaded file, and the job reading it for its solid bodies. */
export interface UploadedFile {
  engineFileId: string
  inspectJobId: string
}

/** A step of the upload that failed, phrased for the person who chose the file. */
export class UploadError extends Error {
  readonly status: number
  /**
   * Seconds Toolpath asked us to wait, on the one refusal that says so.
   *
   * Carried because a 429 is the only failure here with an answer attached: a caller that knows
   * when to come back can wait and try again rather than putting the refusal on the screen.
   */
  readonly retryAfter: number | null
  /**
   * Why: Toolpath refused (`refused`, its status), no answer came (`unanswered`), or one came this
   * app cannot read (`unreadable`).
   */
  readonly reason: 'refused' | 'unanswered' | 'unreadable'
  /** The problem's `code`, where Toolpath refused with one. */
  readonly code: string | null

  constructor(
    message: string,
    status: number,
    retryAfter: number | null = null,
    reason: 'refused' | 'unanswered' | 'unreadable' = 'refused',
    code: string | null = null,
  ) {
    super(message)
    this.name = 'UploadError'
    this.status = status
    this.retryAfter = retryAfter
    this.reason = reason
    this.code = code
  }
}

/**
 * Whether a failure may pass by itself: no answer, Toolpath slowing us down (429), or Toolpath
 * failing (5xx) — not a refusal of the request, nor an answer this app cannot read.
 */
export const isTransient = (error: UploadError): boolean =>
  error.reason === 'unanswered' ||
  (error.reason === 'refused' && (error.status === 429 || error.status >= 500))

/** The wait a response asked for, in seconds, or null when it named none. */
export const retryAfterOf = (response: Response): number | null => {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null
}

/**
 * Turn whatever the SDK threw into something worth showing.
 *
 * A failed call arrives as a `ResponseError` carrying the response, whose body is the API's
 * problem+json — its `detail` is the sentence to repeat and its status decides whether this was
 * the caller's fault or the service's. Except where the status alone says why (`refusalWordsFor`:
 * 402 out of credit, 429 slowed down): its words say all Toolpath's detail does.
 */
const toUploadError = async (error: unknown, step: string): Promise<UploadError> => {
  if (!(error instanceof ResponseError)) {
    if (!unanswered(error)) {
      // Not Toolpath refusing, nor silent: the SDK threw. Said here, or nobody can tell why.
      log.error('Reading Toolpath’s answer failed', { step, ...failure(error) })
    }
    return new UploadError(
      unanswered(error)
        ? `Could not reach Toolpath for the ${step}.`
        : `Toolpath answered the ${step} with something this app cannot read.`,
      502,
      null,
      unanswered(error) ? 'unanswered' : 'unreadable',
    )
  }
  const { response } = error
  const problem = recordOf(await response.json().catch(() => null))
  const detail = typeof problem.detail === 'string' ? problem.detail : null
  const title = typeof problem.title === 'string' ? problem.title : null
  const code = typeof problem.code === 'string' ? problem.code : null
  return new UploadError(
    // A status that says why (out of credit, slowed down) is said in the app's words, which
    // everything that records or answers the refusal then repeats; any other, in Toolpath's own.
    refusalWordsFor(response.status) ??
      detail ??
      title ??
      `Toolpath ${step} failed (${response.status}).`,
    response.status,
    retryAfterOf(response),
    'refused',
    code,
  )
}

/**
 * Put one CAD file through create → upload → inspect, and return what Toolpath called it.
 *
 * Every upload is a file (`POST /v1/files`), because a file may hold more than one solid body and
 * only inspecting it (`PATCH /v1/files/{id}`) says which. The parts — and with them the analysis and
 * the toolpaths, which are billed — come once its bodies are listed (`makeFileParts`), so an upload
 * itself is not billed: creating, inspecting and reading a file are all unmetered.
 *
 * No cleanup when a later step fails: a file Toolpath already knows about cannot be deleted, and
 * there is no call for it. What matters is that the caller stores nothing until the upload itself
 * has succeeded, so this app never holds a file id whose bytes did not arrive.
 */
export const uploadFile = async (apiKey: string, file: File): Promise<UploadedFile> => {
  let created
  try {
    created = await clientFor(apiKey).files.createFile({ filename: file.name })
  } catch (error) {
    throw await toUploadError(error, 'file creation')
  }

  try {
    // Straight at object storage. The presigned URL carries its own grant, so the API key must
    // not travel with it — which is exactly what this helper does not do.
    await uploadToPresignedUrl(created.uploadUrl, file)
  } catch (_error) {
    throw new UploadError('The file could not be uploaded.', 502)
  }

  const inspected = await inspectFile(apiKey, created.fileId)
  if ('status' in inspected) {
    throw new UploadError(inspected.message, inspected.status)
  }
  return { engineFileId: created.fileId, inspectJobId: inspected.jobId }
}

/** A Fusion tool library Toolpath made: its id, and where its file goes. */
export interface CreatedToolLibrary {
  toolLibraryId: string
  /** Presigned: a bearer grant to the object. Never logged or kept. */
  uploadUrl: string
}

/**
 * Make a Fusion tool library at Toolpath (`POST /v1/tool-libraries`, Engine API 1.46, experimental
 * and unmetered), named for its file: an id to name in a crib, and the URL its file goes to. Null
 * where Toolpath refused or did not answer, said in a warning by status alone. Sent once: a second
 * would make a second library, not answer for the first.
 */
export const createEngineToolLibrary = async (
  apiKey: string,
  filename: string,
): Promise<CreatedToolLibrary | null> => {
  try {
    const { toolLibraryId, uploadUrl } = await clientFor(apiKey).toolLibraries.createToolLibrary({
      filename,
    })
    return { toolLibraryId, uploadUrl }
  } catch (error) {
    log.warn('Toolpath did not make a tool library', {
      status: refusedStatus(error),
      ...failure(error),
    })
    return null
  }
}

/** How long a tool library's file may take to reach the URL Toolpath gave it: tens of megabytes. */
export const TOOL_LIBRARY_UPLOAD_TIMEOUT_MS = 120_000

/**
 * Put a tool library's file at the URL Toolpath gave it, within {@link TOOL_LIBRARY_UPLOAD_TIMEOUT_MS}:
 * false where it did not arrive in time, or at all.
 */
export const uploadEngineToolLibrary = async (
  uploadUrl: string,
  bytes: Uint8Array,
): Promise<boolean> => {
  try {
    await uploadToPresignedUrl(uploadUrl, new Uint8Array(bytes), {
      fetch: (input, init) =>
        fetch(input, { ...init, signal: AbortSignal.timeout(TOOL_LIBRARY_UPLOAD_TIMEOUT_MS) }),
    })
    return true
  } catch (error) {
    log.warn('A tool library could not be uploaded to Toolpath', failure(error))
    return false
  }
}

/**
 * Ask Toolpath to read a file for its solid bodies (`PATCH /v1/files/{id}`, unmetered): the job, or
 * why it would not start — a file read already among them (409 `file_already_inspected`), whose
 * bodies are there to be read instead. Sent once: a request that got no answer is said so.
 */
export const inspectFile = async (
  apiKey: string,
  engineFileId: string,
): Promise<{ jobId: string } | { status: number; message: string }> => {
  try {
    const queued = await clientFor(apiKey).files.updateFile({ id: engineFileId })
    return { jobId: queued.jobId }
  } catch (error) {
    const refused = await toUploadError(error, 'file inspection')
    return { status: refused.status, message: refused.message }
  }
}

/** Where a copy of a body sits in its file (mm, file coordinates), as a STEP `axis2_placement_3d`. */
export type BodyPlacement = FileShapePlacementPlacement

/**
 * Where a body loaded: a body of a file from before placements, or one Toolpath placed nowhere
 * this app can draw. The browser's `IDENTITY` (`src/viewer/assembly-items.ts`) is the same: the
 * server and the browser share no module, so each keeps its own.
 */
export const IDENTITY_PLACEMENT: BodyPlacement = {
  location: { x: 0, y: 0, z: 0 },
  axis: { x: 0, y: 0, z: 1 },
  refDirection: { x: 1, y: 0, z: 0 },
}

/** A body's box as loaded (mm, file coordinates). */
export type BodyBoundingBox = FileBodyBoundingBox

/**
 * One body of a file, as this app reads it: where it is in the file, its shape, its name and its
 * size as loaded.
 */
export interface EngineFileBody {
  index: number
  /** The `index` of the lowest-indexed body of the file it matches: its own for the first. */
  shape: number
  name: string | null
  /** How many faces it has as loaded; null where Toolpath gave none this app can read. */
  faceCount: number | null
  /** Its box as loaded; null where Toolpath gave none this app can read. */
  boundingBox: BodyBoundingBox | null
  /**
   * How many of its shape the file needs (`FileShape.count`), the same for each body of the shape;
   * null where Toolpath listed no shape for it this app can read.
   */
  shapeCount: number | null
  /**
   * Every copy of it the file's assemblies place, in the file's order (`FileShape.placements`):
   * one at the identity for a body placed once, or a file read before placements were reported.
   */
  placements: Array<BodyPlacement>
}

/**
 * A body as its shape stores it (`AssemblyShape.bodies`): its shape and its shape's count are the
 * row's (`bodyIndex`, `count`), so they are not kept beside each.
 */
export type StoredFileBody = Omit<EngineFileBody, 'shape' | 'shapeCount'>

const isIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** A part the file-parts answer names, as sent: each field checked before it is used. */
interface CreatedPart {
  bodyIndex: unknown
  partId: unknown
  shape?: { count?: unknown } | null
}

/** A body's name, trimmed, or null for none or a blank one. */
const nameOrNull = (name: string | undefined): string | null => {
  const trimmed = name?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

type Vector = BodyPlacement['axis']

const isVector = (value: unknown): value is Vector => {
  if (!isObject(value)) {
    return false
  }
  const { x, y, z } = value
  return [x, y, z].every((each) => typeof each === 'number' && Number.isFinite(each))
}

const unit = ({ x, y, z }: Vector): Vector => {
  const length = Math.hypot(x, y, z)
  return { x: x / length, y: y / length, z: z / length }
}

/**
 * Whether a placement has a frame the viewer can draw (`placementMatrix` throws for one without):
 * finite, its axis and reference direction not zero, nor along each other.
 */
const isPlacement = (value: unknown): value is BodyPlacement => {
  if (!isObject(value)) {
    return false
  }
  const { location, axis, refDirection } = value
  if (!isVector(location) || !isVector(axis) || !isVector(refDirection)) {
    return false
  }
  if ([axis, refDirection].some(({ x, y, z }) => Math.hypot(x, y, z) === 0)) {
    return false
  }
  const a = unit(axis)
  const r = unit(refDirection)
  return Math.hypot(a.y * r.z - a.z * r.y, a.z * r.x - a.x * r.z, a.x * r.y - a.y * r.x) > 1e-9
}

const isBoundingBox = (value: unknown): value is BodyBoundingBox => {
  if (!isObject(value)) {
    return false
  }
  const { lower, upper } = value
  return isVector(lower) && isVector(upper)
}

/**
 * The file's bodies as `GET /v1/files/{id}` lists them — none until an inspection has succeeded —
 * checked rather than trusted: each body's index once, and its shape a body of the file. Null for
 * a list that is not that. Each carries its copies' placements, from its shape's (`shapes`): only
 * those with a frame (`isPlacement`), and the identity where none has; and its shape's count.
 * Exported for its tests.
 */
export const fileBodiesOf = (
  bodies: ReadonlyArray<FileBody>,
  shapes: ReadonlyArray<FileShape> = [],
): Array<EngineFileBody> | null => {
  const indices = new Set(bodies.map((body) => body.index))
  const valid =
    indices.size === bodies.length &&
    bodies.every((body) => isIndex(body.index) && isIndex(body.shape) && indices.has(body.shape))
  // A placement the API sent as null is skipped, not trusted.
  const placed: Array<FileShapePlacement | null> = shapes.flatMap((shape) =>
    Array.isArray(shape.placements) ? shape.placements : [],
  )
  const placementsOf = (index: number): Array<BodyPlacement> => {
    // A placement the viewer can't draw is left out; a body left with none is where it loaded.
    const own = placed
      .filter((each): each is FileShapePlacement => each?.body === index)
      .map((each): unknown => each.placement)
      .filter(isPlacement)
    return own.length > 0 ? own : [IDENTITY_PLACEMENT]
  }
  const countOf = (shape: number): number | null => {
    const count: unknown = shapes.find((each) => each.index === shape)?.count
    return isIndex(count) && count > 0 ? count : null
  }
  return valid
    ? bodies.map(({ index, shape, name, faceCount, boundingBox }) => ({
        index,
        shape,
        name: nameOrNull(name),
        faceCount: isIndex(faceCount) ? faceCount : null,
        boundingBox: isBoundingBox(boundingBox)
          ? { lower: boundingBox.lower, upper: boundingBox.upper }
          : null,
        shapeCount: countOf(shape),
        placements: placementsOf(index),
      }))
    : null
}

/** A file as this app reads it: its bodies, and whether its inspection meshed it. */
export interface EngineFile {
  bodies: Array<EngineFileBody>
  /**
   * Whether the inspection stored a display mesh of its bodies (`FileResponse.hasMesh`): meshing is
   * best-effort, and a file it failed for has no display mesh to make of its parts either.
   */
  hasMesh: boolean
}

/**
 * The file's solid bodies (`getFileBodies`), and whether it was meshed (`hasMesh`), from one read.
 */
export const readFile = async (apiKey: string, engineFileId: string): Promise<EngineFile> => {
  let file
  try {
    file = await clientFor(apiKey).files.getFile({ id: engineFileId })
  } catch (error) {
    throw await toUploadError(error, 'file read')
  }
  const bodies = Array.isArray(file.bodies)
    ? fileBodiesOf(file.bodies, Array.isArray(file.shapes) ? file.shapes : [])
    : null
  if (!bodies) {
    throw new UploadError(
      'Toolpath answered with file bodies this app cannot read.',
      502,
      null,
      'unreadable',
    )
  }
  // A parsed answer, not checked against the SDK's types: a missing field reads as not meshed.
  // oxlint-disable-next-line typescript/no-unnecessary-boolean-literal-compare -- see above
  return { bodies, hasMesh: file.hasMesh === true }
}

/**
 * The file's solid bodies (`GET /v1/files/{id}`, unmetered), read fresh. Its shapes keep a copy
 * once its parts are made (`AssemblyShape.bodies`, read by `storedFileBodies`). None until its
 * inspection has succeeded. A refusal — the file gone (404, 410) among them — throws an
 * {@link UploadError} carrying its status and Toolpath's words, as does a list this app cannot
 * read.
 */
export const getFileBodies = async (
  apiKey: string,
  engineFileId: string,
): Promise<Array<EngineFileBody>> => (await readFile(apiKey, engineFileId)).bodies

/** A part Toolpath made of a body, and how many of the file's bodies are its shape (`shape.count`). */
export interface FilePart {
  partId: string
  count: number
}

/**
 * Make a Toolpath part of each of a file's bodies named (`POST /v1/files/{id}/parts`, unmetered):
 * their parts, in the order named, each with its shape's count as Toolpath gives it. Toolpath
 * answers a body already made a part with that part, so asking again — Try again after a request
 * that got no answer — makes nothing twice. A refusal throws an {@link UploadError} carrying its
 * status and Toolpath's words, as does an answer missing a body or its count.
 */
export const makeFileParts = async (
  apiKey: string,
  engineFileId: string,
  bodies: ReadonlyArray<number>,
): Promise<Array<FilePart>> => {
  let made
  try {
    made = await clientFor(apiKey).files.createFileParts({
      id: engineFileId,
      createFilePartsRequest: { bodies: [...bodies] },
    })
  } catch (error) {
    throw await toUploadError(error, 'part creation')
  }
  const parts = new Map(
    (Array.isArray(made.parts) ? made.parts : []).flatMap(
      // Read as sent: a part without its shape is left out rather than trusted.
      ({ bodyIndex, partId, shape }: CreatedPart) => {
        const count: unknown = shape?.count
        return isIndex(bodyIndex) &&
          typeof partId === 'string' &&
          partId &&
          isIndex(count) &&
          count > 0
          ? [[bodyIndex, { partId, count }] as const]
          : []
      },
    ),
  )
  const answered = bodies.flatMap((body) => parts.get(body) ?? [])
  if (answered.length !== bodies.length) {
    throw new UploadError(
      'Toolpath answered with parts this app cannot read.',
      502,
      null,
      'unreadable',
    )
  }
  return answered
}

/**
 * Ask Toolpath to read a part's model (`PATCH /v1/parts/{id}`, billed), for a part just made of its
 * file or one whose analysis failed: the analysis job, or why it would not start. `featureDetails`
 * because a quoting app wants the machining data. Sent with an `Idempotency-Key` — the caller's,
 * one per thing it means to send, else a fresh one — and once more under it when no answer came,
 * or when Toolpath slowed the key down (`resendSlowed`).
 */
export const requeueAnalysis = async (
  apiKey: string,
  enginePartId: string,
  idempotencyKey: string = randomUUID(),
): Promise<{ jobId: string } | { status: number; message: string }> => {
  try {
    const queued = await resendSlowed(() =>
      clientFor(apiKey).parts.updatePart({
        id: enginePartId,
        featureDetails: 'true',
        idempotencyKey,
      }),
    )
    return { jobId: queued.jobId }
  } catch (error) {
    const refused = await toUploadError(error, 'analysis')
    return { status: refused.status, message: refused.message }
  }
}

/**
 * Ask Toolpath to facet a part into a display mesh, without analysing it
 * (`POST /v1/parts/{id}/mesh`, unmetered): the tessellation job, or why it would not start. Each
 * run replaces the part's display mesh; read it once the job succeeds (`getPartMeshBounds`). Under
 * `idempotencyKey`, two asks at once start one tessellation. A refusal says whether it may pass by
 * itself (`transient`: no answer, 429 or 5xx), and the wait Toolpath named (`retryAfter`, seconds).
 */
export const requestPartMesh = async (
  apiKey: string,
  enginePartId: string,
  idempotencyKey?: string,
): Promise<
  | { jobId: string }
  | { status: number; message: string; transient: boolean; retryAfter: number | null }
> => {
  try {
    const queued = await clientFor(apiKey).parts.createPartMesh({
      id: enginePartId,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    })
    return { jobId: queued.jobId }
  } catch (error) {
    const refused = await toUploadError(error, 'display mesh')
    return {
      status: refused.status,
      message: refused.message,
      transient: isTransient(refused),
      retryAfter: refused.retryAfter,
    }
  }
}

/**
 * Analyze the part from `directions` beyond those Toolpath chose — ones from its
 * `discoveredDirections`, passed back exactly as served — and so offer their features to a stated
 * plan (`PATCH /v1/parts/{id}`, Engine API 1.26). Toolpath adds them to the part for good: every
 * later analysis and plan of it is made from them too. The analysis job, or why it would not start.
 *
 * Billed as an analysis, so sent with an `Idempotency-Key` and once more under it when the first
 * answer never came back, or Toolpath slowed the key down (`resendSlowed`).
 */
export const analyzeDirections = (
  apiKey: string,
  enginePartId: string,
  directions: ReadonlyArray<PlanDirection>,
  idempotencyKey: string = randomUUID(),
): Promise<{ jobId: string } | { status: number; message: string }> =>
  analyzeWith(apiKey, enginePartId, { directions: [...directions] }, idempotencyKey)

/**
 * Analyze the part for a machine tilting its tool `maxTiltDeg` (`PATCH /v1/parts/{id}`, Engine API
 * 1.53, experimental): its report then also lists the features of the directions such a machine
 * tilts to (`tiltDirections`), which a 3+2 setup can state. Toolpath keeps the tilt on the part, so
 * every later analysis reads it too. The analysis job, or why it would not start. Billed as
 * `analyzeDirections` is, and sent as it is, under the caller's key.
 */
export const analyzeTilt = (
  apiKey: string,
  enginePartId: string,
  maxTiltDeg: number,
  idempotencyKey: string,
): Promise<{ jobId: string } | { status: number; message: string }> =>
  analyzeWith(apiKey, enginePartId, { maxTiltDeg }, idempotencyKey)

const analyzeWith = async (
  apiKey: string,
  enginePartId: string,
  updatePartRequest: UpdatePartRequest,
  idempotencyKey: string,
): Promise<{ jobId: string } | { status: number; message: string }> => {
  try {
    const queued = await resendSlowed(() =>
      clientFor(apiKey).parts.updatePart({
        id: enginePartId,
        featureDetails: 'true',
        idempotencyKey,
        updatePartRequest,
      }),
    )
    return { jobId: queued.jobId }
  } catch (error) {
    const refused = await toUploadError(error, 'analysis')
    return { status: refused.status, message: refused.message }
  }
}

/** What creating a plan answers with. The plan id is what every read afterwards is addressed by. */
export interface QueuedPlan {
  planJobId: string | null
  planId: string | null
  /** Why it was refused, when it was. Absent on success. */
  status?: number
  message?: string
  /** The problem's `code`, where Toolpath gave one (a stock body refused, say). */
  code?: string
}

/**
 * Plan a part and calculate its toolpaths, which is what machining times come from.
 *
 * The response carries the `planId` as well as the job id, so the reads can be addressed before
 * the job has finished — which is what lets the estimate poll rather than having to first go
 * looking for which plan was made.
 *
 * Failure is swallowed to nulls rather than thrown when this runs as part of an upload: by then
 * the file is stored and the analysis is running, so a queue that did not take is a missing
 * estimate to retry, not a reason to refuse the upload the person just made. Callers that want to
 * report the failure check for a null plan id.
 */
export const queueToolpaths = (
  apiKey: string,
  enginePartId: string,
  options: PlanOptions,
  idempotencyKey: string = randomUUID(),
): Promise<QueuedPlan> =>
  queued(() =>
    clientFor(apiKey).toolpaths.createToolpaths({
      id: enginePartId,
      idempotencyKey,
      partJobRequest: options,
    }),
  )

/**
 * Ask Toolpath for toolpaths: the job and plan it queued, or why it would not.
 *
 * Billed, so sent with an `Idempotency-Key` — the caller's, one per thing it means to send, else a
 * fresh one — and sent once more with the same key when the first answer never came back, or
 * Toolpath slowed the key down and said how long to wait (`resendSlowed`).
 *
 * Why it was refused, not just that it was. Calculating toolpaths is the metered call and the only
 * route to a machining time, so the refusals that matter are about money and permission: a quota
 * that has run out (402) is the organization's to fix in the Portal and will go on refusing until
 * somebody does. Swallowing the reason here is what turned "your account is out of credit" into a
 * part that says "analysing" for ever.
 */
const queued = async (
  send: () => Promise<{ jobId: string; planId: string }>,
): Promise<QueuedPlan> => {
  try {
    const { jobId, planId } = await resendSlowed(send)
    return { planJobId: jobId, planId }
  } catch (error) {
    const refused = await toUploadError(error, 'calculation')
    return {
      planJobId: null,
      planId: null,
      status: refused.status,
      message: refused.message,
      ...(refused.code ? { code: refused.code } : {}),
    }
  }
}

/**
 * The kernel's synthesized tool for an action — the "syntheticTool". Only the shape the tool
 * details panel shows; the rest of what the kernel emits is ignored. Every field but the first five
 * is optional, present only for the tool kinds that have it (a drill's tip angle, a tap's pitch).
 *
 * `key` identifies the tool *within one plan* — two actions with equal keys run in one tool — so it
 * is the handle used to store each distinct tool once rather than on every action. It is not a
 * cross-plan identity.
 */
export interface SyntheticTool {
  name: string
  key: string
  kind: string
  diameter: number
  fluteLength: number
  /** How many flutes it has (tp-kernel 0.14). Absent on tools read from an older plan. */
  fluteCount?: number
  /** How far it reaches below its holder, mm (tp-kernel 0.14). Absent on an older plan. */
  stickout?: number
  cornerRadius?: number
  roundingRadius?: number
  tipAngleDeg?: number
  threadPitch?: number
  undercutReach?: number
  /** Made past the tool crib (Engine API 1.21): see the browser's `SyntheticTool`. */
  outsideCrib?: OutsideCrib
  /** The uploaded tool library it came from: see the browser's `SyntheticTool`. */
  library?: ToolLibraryOf
  /** The tool as it is put in the spindle (Engine API 1.47): see the browser's `SyntheticTool`. */
  assembly?: RotatingToolAssembly
}

/** What a plan read yields beyond the machining times: how each setup is held, and its tools. */
export interface PlanDetails {
  /** Where the plan falls short, and why for what it left out (`PlanIssue.features`). */
  issues?: EnginePlan['issues']
  jobId?: string
  /** Per-setup tool direction, by setup `idx` — the way the part is held for that setup. */
  directions: Map<number, { x: number; y: number; z: number }>
  /**
   * The setup of the plan spec sent each setup was planned from, by setup `idx` (`statedSetup`,
   * Engine API 1.53): none for a setup Toolpath added, or a plan made before.
   */
  statedSetups?: Map<number, number>
  /** Each action's synthesized tool, by `actionId` — joined onto the baseline's actions. */
  actionTools: Map<string, SyntheticTool>
  /**
   * The direction each action's tool points from, by `actionId` (Engine API 1.53): its setup's, or in
   * a 3+2 setup one of its tilts — joined onto the baseline's actions. None on a plan that serves none.
   */
  actionDirections?: Map<string, { x: number; y: number; z: number }>
  /** Per setup `idx`, the features it was meant to machine and no pass in it does. */
  unmachined: Map<number, Array<string>>
  /** What ignored regions left of the report's features, under tags of their own. */
  trimmedFeatures: Array<TrimmedFeature>
  /**
   * The region space the plan's indices are in (`planSpec.preparationId`, Engine API 1.41): its
   * stock body's material-free regions mean the report's faces only where the report's is the same.
   * Null for a plan made before, or one that serves no `planSpec`.
   */
  preparationId: string | null
}

/** A number if it is one, otherwise undefined — for the tool's optional numeric fields. */
const numberOr = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** `{ [field]: num }` when the number is present, or nothing to spread when it is not. */
const maybe = (field: string, num: number | undefined): Record<string, number> =>
  num === undefined ? {} : { [field]: num }

/** Parse a plan action's `tool` into a {@link SyntheticTool}, or null when it is not well-formed. */
const parseTool = (value: unknown): SyntheticTool | null => {
  if (!isObject(value)) {
    return null
  }
  const tool = value
  const { name, key, kind, diameter, fluteLength } = tool
  if (
    typeof name !== 'string' ||
    typeof key !== 'string' ||
    typeof kind !== 'string' ||
    typeof diameter !== 'number' ||
    typeof fluteLength !== 'number'
  ) {
    return null
  }
  // Each optional field carried only when the tool actually has it — a drill's tip angle, a tap's
  // pitch — so the spec stays as sparse as the kernel reports it.
  return {
    name,
    key,
    kind,
    diameter,
    fluteLength,
    ...maybe('fluteCount', numberOr(tool.fluteCount)),
    ...maybe('stickout', numberOr(tool.stickout)),
    ...maybe('cornerRadius', numberOr(tool.cornerRadius)),
    ...maybe('roundingRadius', numberOr(tool.roundingRadius)),
    ...maybe('tipAngleDeg', numberOr(tool.tipAngleDeg)),
    ...maybe('threadPitch', numberOr(tool.threadPitch)),
    ...maybe('undercutReach', numberOr(tool.undercutReach)),
    ...outsideCribOf(tool.outsideCrib),
  }
}

/** A fallback tool's mark, kept as the Engine gave it; nothing to spread for a crib tool. */
const outsideCribOf = (value: unknown): { outsideCrib?: OutsideCrib } => {
  if (typeof value !== 'object' || value === null) {
    return {}
  }
  const { reasons } = value as { reasons?: unknown }
  return {
    outsideCrib: {
      reasons: Array.isArray(reasons)
        ? reasons.filter((reason): reason is string => typeof reason === 'string')
        : [],
    },
  }
}

/**
 * Each tool's assembly the plan states (Engine API 1.47, `tools`), by tool key: the library's own
 * statement of a library tool — its holder, stickout, T number, vendor and product — and the
 * Engine's of a synthesized one. Each is read with tool-support's schema, whose lists are closed
 * where the API's are open strings: a tool holding a value the schema does not know, or one it does
 * not read otherwise, has none, and is stored as a tool was before plans stated assemblies. None
 * from a plan whose `tools` is null. The action's own `tool` stays the tool as it was planned with;
 * this is only added beside it. A `tools` the SDK's reading throws on yields none: the tools are an
 * addition, never a reason the plan's read fails.
 */
const planAssemblies = (plan: PlanResponse): Map<string, RotatingToolAssembly> => {
  try {
    return new Map(
      Object.entries(plan.tools ?? {}).flatMap(([key, tool]) => {
        // Each entry read on its own: one the SDK passed through as null costs only its tool.
        const parsed = RotatingToolAssemblySchema.safeParse(
          (tool as { assembly?: unknown } | null)?.assembly,
        )
        return parsed.success ? [[key, parsed.data] as const] : []
      }),
    )
  } catch (_error) {
    return new Map()
  }
}

/** One Fusion tool library a plan's job read, by its id in Toolpath (Engine API 1.47). */
export interface EngineToolLibraryReport {
  toolLibraryId: string
}

/**
 * A plan's uploaded tool libraries in Toolpath's terms: the libraries its job read, in Toolpath's
 * order, and the library each of its Fusion library tools came from. Never served as it is: joined
 * to the app's libraries first (`planToolLibraries`).
 */
export interface EnginePlanToolLibraries {
  reports: Array<EngineToolLibraryReport>
  /**
   * The `toolLibraryId` of each tool in the plan's `tools` whose source is a Fusion library, by tool
   * key. A synthesized tool, or one whose source is missing or unreadable, has none.
   */
  fromLibrary: Map<string, string>
}

/** A plan as Toolpath answered it, its uploaded tool libraries still in Toolpath's terms. */
export type ParsedEnginePlan = EnginePlan & {
  toolLibraries: EnginePlanToolLibraries
}

/** How reading a landed plan went: read once for its details, its tree and its stored copy. */
export type PlanRead =
  | { state: 'read'; details: PlanDetails; plan: ParsedEnginePlan }
  /** Toolpath could not answer just now (no answer, 429, 5xx): read again, after `retryAfter` s. */
  | { state: 'waiting'; retryAfter: number | null }
  /** Refused otherwise, or answered unreadably: the times are as usable without it. */
  | { state: 'unread' }

/**
 * A plan whose times have landed, read once (`GET /v1/plans/{id}`): its geometry the condensed
 * machining-time response leaves out — how each setup is held, and the tool each action uses
 * (`details`) — and its tree as the Plan page reads it (`plan`, `parseEnginePlan`), kept as the
 * part's durable copy. One read rather than one for each, made seconds apart, for every part
 * landing.
 *
 * A separate read because the machining-time response carries times and not geometry — it says how
 * long each action takes, not which way the part is held or which tool cuts it. Turning the model to
 * a setup's orientation needs the directions; the tool details panel needs the tools. Both come from
 * the one plan read, so the caller merges them into the cached baseline together.
 *
 * A refusal that may pass by itself is `waiting`, carrying its `Retry-After`: landing then would
 * keep times with no tools or directions for good. Any other is `unread`: the estimate is still
 * usable without them, so it never fails the landing that calls it.
 */
export const readPlan = async (apiKey: string, planId: string): Promise<PlanRead> => {
  let plan
  try {
    plan = await clientFor(apiKey).plans.getPlan({ planId })
  } catch (error) {
    const status = refusedStatus(error)
    if (unanswered(error) || status === 429 || (status !== null && status >= 500)) {
      return {
        state: 'waiting',
        retryAfter: error instanceof ResponseError ? retryAfterOf(error.response) : null,
      }
    }
    return { state: 'unread' }
  }
  const directions = new Map<number, { x: number; y: number; z: number }>()
  const statedSetups = new Map<number, number>()
  const actionTools = new Map<string, SyntheticTool>()
  const actionDirections = new Map<string, { x: number; y: number; z: number }>()
  const unmachined = new Map<number, Array<string>>()
  const assemblies = planAssemblies(plan)
  for (const setup of plan.setups) {
    const uncut = [...new Set(setup.unmachined)]
    if (uncut.length > 0) {
      unmachined.set(setup.idx, uncut)
    }
    if (setup.direction) {
      const { x, y, z } = setup.direction
      directions.set(setup.idx, { x, y, z })
    }
    if (typeof setup.statedSetup === 'number') {
      statedSetups.set(setup.idx, setup.statedSetup)
    }
    for (const action of setup.actions) {
      const direction = parseVec3(action.direction)
      if (direction) {
        actionDirections.set(action.actionId, direction)
      }
      const summary = parseTool(action.tool)
      if (summary) {
        // The action names its tool (Engine API 1.47); an older Engine's only key is the summary's.
        const key = typeof action.toolKey === 'string' ? action.toolKey : summary.key
        const tool = { ...summary, key }
        const assembly = assemblies.get(tool.key)
        actionTools.set(action.actionId, assembly ? { ...tool, assembly } : tool)
      }
    }
  }
  const parsed = parseEnginePlan(planId, plan)
  return {
    state: 'read',
    details: {
      issues: parsed.issues,
      directions,
      statedSetups,
      actionTools,
      actionDirections,
      unmachined,
      trimmedFeatures: parseTrimmedFeatures(plan.trimmedFeatures),
      preparationId: plan.planSpec?.preparationId ?? null,
      jobId: plan.jobId,
    },
    plan: parsed,
  }
}

/**
 * One action's cut path, as the Engine stores it.
 *
 * `points` is a flat `[x0, y0, z0, x1, y1, z1, …]` in millimetres, in part coordinates — the same
 * space as the part mesh, so they are drawn as they are. `sections` tile the path in order — each
 * names the move kind (`Cutting`, `Approach`, `LeadIn`, `ConnectionNotClearanceArea`, `ConnectionClearanceArea`,
 * `LeadOut`, `Retract`; `RapidMove` in a file written before Engine API 1.38.0) of the points from index
 * `start` to `end`, so a renderer can colour the cut apart from the leads and the links. A kind
 * Engine adds later is a link.
 */
export interface ActionToolpath {
  points: Array<number>
  sections: Array<{ start: number; end: number; kind: string }>
}

interface Vec3 {
  x: number
  y: number
  z: number
}

const parseVec3 = (value: unknown): Vec3 | null => {
  if (!isObject(value)) {
    return null
  }
  const { x, y, z } = value
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number'
    ? { x, y, z }
    : null
}

const records = (value: unknown): Array<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter(isObject) : []

const strings = (value: unknown): Array<string> =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/**
 * The features a plan names that the report does not list — what its ignored regions left of a
 * report feature — validated; none for a plan with no ignored regions or from before Engine 1.30.
 */
const parseTrimmedFeatures = (value: unknown): Array<TrimmedFeature> =>
  records(value).flatMap(
    ({ featureTag, featureType, machiningDirection, regionIdxs, fromFeatureTag }) => {
      const direction = parseVec3(machiningDirection)
      return typeof featureTag === 'string' && typeof featureType === 'string' && direction
        ? [
            {
              featureTag,
              featureType,
              machiningDirection: direction,
              regionIdxs: Array.isArray(regionIdxs)
                ? regionIdxs.filter((idx): idx is number => typeof idx === 'number')
                : [],
              fromFeatureTag: typeof fromFeatureTag === 'string' ? fromFeatureTag : null,
            },
          ]
        : []
    },
  )

/** A plan's statement of itself, or null when the Engine serves none or it is malformed. */
const parseSetupPlan = (value: unknown): SetupPlan | null => {
  if (!isObject(value)) {
    return null
  }
  const setups = records(value.setups).map((setup) =>
    records(setup.orientations).flatMap((orientation) => {
      const direction = parseVec3(orientation.direction)
      return direction ? [{ direction, features: strings(orientation.features) }] : []
    }),
  )
  return setups.length > 0 && setups.every((orientations) => orientations.length > 0)
    ? { setups: setups.map((orientations) => ({ orientations })) }
    : null
}

/** Each Fusion library the plan's job read, validated; none from an Engine that does not say. */
const parseToolLibraryReports = (value: unknown): Array<EngineToolLibraryReport> =>
  records(value).flatMap(({ toolLibraryId }) =>
    typeof toolLibraryId === 'string' ? [{ toolLibraryId }] : [],
  )

/**
 * The library each of the plan's tools came from (`tools[key].source`, Engine API 1.47), by key:
 * only a Fusion source naming its `toolLibraryId`. None from a `tools` that is null or not a map.
 */
const parseToolSources = (value: unknown): Map<string, string> => {
  if (!isObject(value)) {
    return new Map()
  }
  return new Map(
    Object.entries(value).flatMap(([key, tool]) => {
      const source: unknown = isObject(tool) ? tool.source : null
      if (!isObject(source)) {
        return []
      }
      const { kind, toolLibraryId } = source
      return kind === 'fusion' && typeof toolLibraryId === 'string'
        ? [[key, toolLibraryId] as const]
        : []
    }),
  )
}

/**
 * A plan setup's machine by its name (API 1.53.0): null where it ran on none; none to say where the
 * Engine said nothing readable.
 */
const machineNameOf = (machine: unknown): { machineName?: string | null } => {
  if (machine === null) {
    return { machineName: null }
  }
  const { name } = (machine ?? {}) as { name?: unknown }
  return typeof name === 'string' ? { machineName: name } : {}
}

/** A direction where one is served, to spread: nothing where none is, or none can be read. */
const directionOf = (value: unknown): { direction?: { x: number; y: number; z: number } } => {
  const direction = parseVec3(value)
  return direction ? { direction } : {}
}

/** The plan tree as the Plan page reads it, validated here rather than trusted. */
export const parseEnginePlan = (planId: string, body: unknown): ParsedEnginePlan => {
  const plan = recordOf(body)
  return {
    planId,
    jobId: typeof plan.jobId === 'string' && plan.jobId ? plan.jobId : null,
    level: plan.level === 'planned' || plan.level === 'toolpathed' ? plan.level : null,
    kernelVersion: typeof plan.kernelVersion === 'string' ? plan.kernelVersion : null,
    issues: records(plan.issues).flatMap(
      ({ kind, area, regionCount, features, unattributedRegionCount }) =>
        typeof kind === 'string' && typeof area === 'number' && typeof regionCount === 'number'
          ? [
              {
                kind,
                area,
                regionCount,
                ...(Array.isArray(features)
                  ? {
                      features: records(features).flatMap((feature) =>
                        typeof feature.featureTag === 'string' && typeof feature.cause === 'string'
                          ? [
                              {
                                featureTag: feature.featureTag,
                                cause: feature.cause,
                                owed: strings(feature.owed),
                                rejections: strings(feature.rejections),
                              },
                            ]
                          : [],
                      ),
                    }
                  : {}),
                ...(typeof unattributedRegionCount === 'number' ? { unattributedRegionCount } : {}),
              },
            ]
          : [],
    ),
    setups: records(plan.setups)
      .flatMap((setup) =>
        typeof setup.idx === 'number'
          ? [
              {
                idx: setup.idx,
                direction: parseVec3(setup.direction),
                unmachined: strings(setup.unmachined),
                // What it was planned with, from API 1.53.0: the stated setup it came from (none for
                // one Toolpath added), how it held the part and the machine it ran on.
                ...(typeof setup.statedSetup === 'number'
                  ? { statedSetup: setup.statedSetup }
                  : {}),
                ...(isWorkholding(setup.workholding) ? { workholding: setup.workholding } : {}),
                ...(isViseGrip(setup.viseGrip)
                  ? { viseGrip: { min: setup.viseGrip.min, max: setup.viseGrip.max } }
                  : {}),
                ...machineNameOf(setup.machine),
                actions: records(setup.actions).flatMap((action) =>
                  typeof action.idx === 'number'
                    ? [
                        {
                          idx: action.idx,
                          toolName: typeof action.toolName === 'string' ? action.toolName : '',
                          featureTags: strings(action.featureTags),
                          // Its tool's direction (API 1.53): a 3+2 setup's tilt, grouping its rows.
                          ...directionOf(action.direction),
                        },
                      ]
                    : [],
                ),
                // Absent on plans made before Engine API 1.53.0: none.
                pinchPoints: records(setup.pinchPoints).flatMap(
                  ({ featureTag, point, diameter }) => {
                    const at = parseVec3(point)
                    return typeof featureTag === 'string' && at && typeof diameter === 'number'
                      ? [{ featureTag, point: at, diameter }]
                      : []
                  },
                ),
              },
            ]
          : [],
      )
      .sort((a, b) => a.idx - b.idx),
    setupPlan: parseSetupPlan(plan.setupPlan),
    trimmedFeatures: parseTrimmedFeatures(plan.trimmedFeatures),
    toolLibraries: {
      reports: parseToolLibraryReports(plan.toolLibraries),
      fromLibrary: parseToolSources(plan.tools),
    },
  }
}

/**
 * Toolpath's plan for the Plan page, or null when Toolpath has no plan by that id (404, or 409 while
 * it is still being made). Any other refusal throws an {@link UploadError} carrying its status.
 */
export const getEnginePlan = async (
  apiKey: string,
  planId: string,
): Promise<ParsedEnginePlan | null> => {
  try {
    return parseEnginePlan(planId, await clientFor(apiKey).plans.getPlan({ planId }))
  } catch (error) {
    const status = refusedStatus(error)
    if (status === 404 || status === 409) {
      return null
    }
    throw await toUploadError(error, 'plan read')
  }
}

/** A job's state as Toolpath reports it, or `gone` once Toolpath no longer has it. */
export type JobUpdate =
  | { status: 'queued' | 'running' | 'succeeded' | 'failed'; error: string | null }
  | { status: 'gone'; error: null }

/** A job as Toolpath sent it — `GET /v1/jobs/{id}`, or a `job` event — or null for one unreadable. */
export const jobUpdateOf = (job: { status?: unknown; error?: unknown }): JobUpdate | null => {
  const { status, error } = job
  if (
    status !== 'queued' &&
    status !== 'running' &&
    status !== 'succeeded' &&
    status !== 'failed'
  ) {
    return null
  }
  return { status, error: typeof error === 'string' ? error : null }
}

/**
 * Where a Toolpath job stands, through `GET /v1/jobs/{id}` — unmetered, read for a follower while no
 * stream of the job's events is open (`job-stream.ts`). A job Toolpath no longer has is `gone`;
 * anything else it refuses throws an {@link UploadError}.
 */
export const getJob = async (apiKey: string, jobId: string): Promise<JobUpdate> => {
  let job
  try {
    job = await clientFor(apiKey).jobs.getJob({ id: jobId })
  } catch (error) {
    const status = refusedStatus(error)
    if (status === 404 || status === 410) {
      return { status: 'gone', error: null }
    }
    throw await toUploadError(error, 'job read')
  }
  const update = jobUpdateOf(job)
  if (!update) {
    throw new UploadError('Toolpath answered with a job this app cannot read.', 502)
  }
  return update
}

/**
 * The client a job's watch (`job-stream.ts`) reads the job with, as `waitForJob` asks for one
 * before every stream and look. A request gives up after {@link ENGINE_TIMEOUT_MS} like any call,
 * but an event stream only until it opens: once open, it lasts until the job is final, Toolpath
 * ends it, or the watch lets go. Streams opened and looks alike are made within the key's budget.
 *
 * `onWait` is told the `Retry-After` (seconds) of each 429 or 503 answered through it: the wait
 * `waitForJob` sleeps at least, before it asks again. A client of its own each time, as each watch
 * hears its own waits.
 */
export const jobClient = (apiKey: string, onWait?: (seconds: number) => void): ToolpathClient =>
  createToolpathClient({
    apiKey,
    baseUrl: TOOLPATH_API_URL,
    fetch: async (input, init) => {
      const url = input instanceof Request ? input.url : String(input)
      const response = await (url.endsWith('/events')
        ? openWithin(url, init ?? {}, apiKey)
        : engineFetch(url, init, apiKey))
      const wait =
        response.status === 429 || response.status === 503 ? retryAfterOf(response) : null
      if (wait !== null) {
        onWait?.(wait)
      }
      return response
    },
  })

/**
 * A request that gives up after {@link ENGINE_TIMEOUT_MS} unless its response has arrived by then,
 * within the key's budget ({@link paced}).
 */
const openWithin = (url: string, init: RequestInit, apiKey: string): Promise<Response> =>
  paced(url, init, apiKey, async () => {
    const opening = new AbortController()
    const timer = setTimeout(() => opening.abort(), ENGINE_TIMEOUT_MS)
    try {
      return await fetch(url, {
        ...init,
        signal: init.signal ? AbortSignal.any([init.signal, opening.signal]) : opening.signal,
      })
    } finally {
      clearTimeout(timer)
    }
  })

/**
 * Parse a toolpath blob, or null when it is not the `{ points, sections }` shape we draw.
 *
 * A file carrying a `frame` was written before Engine API 1.18.0: its points are in the pass's tool
 * frame rather than on the part, so drawn as they are they would land off it. That shape is not
 * drawn — it is refused like any other file we cannot read, and the action shows no path.
 */
export const parseToolpath = (value: unknown): ActionToolpath | null => {
  if (!isObject(value)) {
    return null
  }
  // `segments` are the same ranges, every link a `RapidMove`: all a file written before Engine API
  // 1.38.0 has, and all every copy this app stored before it read sections has. Those copies
  // outlive Engine's retention, so this fallback stays when Engine 2.0 drops `segments`.
  const { frame, points, sections, segments } = value
  const ranges = sections ?? segments
  if (frame !== undefined || !Array.isArray(points) || !Array.isArray(ranges)) {
    return null
  }
  if (!points.every((n) => typeof n === 'number')) {
    return null
  }
  const parsedSections: Array<{ start: number; end: number; kind: string }> = []
  for (const section of ranges) {
    if (!isObject(section)) {
      continue
    }
    const { start, end, kind } = section
    if (typeof start === 'number' && typeof end === 'number' && typeof kind === 'string') {
      parsedSections.push({ start, end, kind })
    }
  }
  return { points: points, sections: parsedSections }
}

/**
 * The part's analysis report — mesh URLs, regions, features — as `@toolpath/viewer` wants it.
 *
 * Handed to the browser untouched. `EnginePart` takes a `PartResponse` exactly as the SDK returns
 * it and validates it itself, so reshaping anything here would only give it something to reject.
 * The SDK keeps only the fields it was generated with, so a field the API adds reaches this app
 * once the SDK is regenerated for it (`pnpm sdk:local` before it is published).
 * The mesh URLs inside are short-lived presigned links the browser fetches directly; they are the
 * reason this is proxied at all rather than the browser being given a key.
 *
 * Null when the part has not finished analysis — the API answers 404 until there is a report, which
 * is a state to render rather than an error to raise.
 */
export const getPartReport = async (
  apiKey: string,
  enginePartId: string,
): Promise<PartResponse | null> => {
  const report = await reportOf(apiKey, enginePartId)
  return typeof report === 'number' ? null : report
}

/**
 * The part's report, or what the API answered while there is none: 404 — none yet, or none any
 * more, since Toolpath drops a report after fifteen days — or 409, still being analysed.
 */
const reportOf = async (
  apiKey: string,
  enginePartId: string,
): Promise<PartResponse | 404 | 409> => {
  try {
    return await clientFor(apiKey).parts.getPart({ id: enginePartId })
  } catch (error) {
    const status = refusedStatus(error)
    if (status === 404 || status === 409) {
      return status
    }
    throw await toUploadError(error, 'part read')
  }
}

/** How many feature ids go in one datasheet request, and how many requests run at once. */
const DATASHEET_BATCH_SIZE = 50
const DATASHEET_BATCH_CONCURRENCY = 4

const recordOf = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {})

/** One feature's datasheet as the API sent it: null where it sent none. */
interface DatasheetEntry {
  featureTag: string
  datasheet: unknown
}

/**
 * `read` over these ids in URL-safe batches of {@link DATASHEET_BATCH_SIZE}, a few at a time: each
 * worker takes the next batch as it frees up, so one slow batch does not hold the rest.
 */
const inBatches = async <T>(
  ids: ReadonlyArray<string>,
  read: (batch: string) => Promise<Array<T>>,
): Promise<Array<T>> => {
  const batches: Array<string> = []
  for (let index = 0; index < ids.length; index += DATASHEET_BATCH_SIZE) {
    batches.push(ids.slice(index, index + DATASHEET_BATCH_SIZE).join(','))
  }
  const entries: Array<T> = []
  let next = 0
  const drain = async () => {
    while (next < batches.length) {
      const batch = batches[next]!
      next += 1
      entries.push(...(await read(batch)))
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(DATASHEET_BATCH_CONCURRENCY, batches.length) }, drain),
  )
  return entries
}

/**
 * `GET /v1/parts/{id}/features` for these features, in batches (`inBatches`). Read as the JSON sent
 * rather than through the SDK's models, which drop what they don't name: fields newer than the SDK
 * still reach `featureSheet` and the plan page's feature details. A refusal throws an
 * {@link UploadError} carrying its status and when to try again.
 */
const readDatasheets = (
  apiKey: string,
  enginePartId: string,
  featureIds: ReadonlyArray<string>,
): Promise<Array<DatasheetEntry>> => {
  const engine = clientFor(apiKey)
  return inBatches(featureIds, async (batch) => {
    const body = await (async () => {
      try {
        const response = await engine.features.getPartFeaturesRaw({ id: enginePartId, ids: batch })
        return recordOf(await response.raw.json())
      } catch (error) {
        throw await toUploadError(error, 'feature datasheets')
      }
    })()
    // Unread, a sheet missing from an answer of another shape would be kept as never sent.
    if (!Array.isArray(body.datasheets)) {
      throw new UploadError('Toolpath sent feature datasheets in a shape we can’t read.', 502)
    }
    return records(body.datasheets).flatMap(({ featureTag, datasheet }) =>
      typeof featureTag === 'string' ? [{ featureTag, datasheet: datasheet ?? null }] : [],
    )
  })
}

/** A feature tag as Toolpath reads one in a query: lowercase hexadecimal. */
const ENGINE_TAG = /^[0-9a-f]{1,16}$/

/**
 * The datasheets Toolpath measured for features the part's report does not list, by tag (Engine API
 * 1.54 `GET /v1/parts/{id}/measured-features?tags=…`, experimental): a plan's stated and trimmed
 * features, and those measured on request. Each tag asked for is answered, lower-cased, with its
 * datasheet as sent (read as the JSON, as `readDatasheets` reads), or null where Toolpath has none —
 * none measured, refused, still measuring, or the part dropped. A tag that is no Toolpath tag is
 * not asked. A refusal but the part's absence throws an {@link UploadError}.
 */
export const getMeasuredDatasheets = async (
  apiKey: string,
  enginePartId: string,
  tags: ReadonlyArray<string>,
): Promise<Array<DatasheetEntry>> => {
  const asked = [...new Set(tags.map((tag) => tag.toLowerCase()))]
  const engine = clientFor(apiKey)
  const measured = new Map<string, unknown>()
  try {
    const entries = await inBatches(
      asked.filter((tag) => ENGINE_TAG.test(tag)),
      async (batch) => {
        const response = await engine.features.getMeasuredFeaturesRaw({
          id: enginePartId,
          tags: batch,
        })
        const body = recordOf(await response.raw.json())
        if (!Array.isArray(body.features)) {
          throw new UploadError('Toolpath sent measured features in a shape we can’t read.', 502)
        }
        return records(body.features)
      },
    )
    for (const { featureTag, state, datasheet } of entries) {
      if (typeof featureTag === 'string' && state === 'measured' && isObject(datasheet)) {
        measured.set(featureTag.toLowerCase(), datasheet)
      }
    }
  } catch (error) {
    const status = error instanceof UploadError ? null : refusedStatus(error)
    if (status !== 404 && status !== 410) {
      throw error instanceof UploadError ? error : await toUploadError(error, 'feature datasheets')
    }
  }
  return asked.map((featureTag) => ({ featureTag, datasheet: measured.get(featureTag) ?? null }))
}

/**
 * A part's features and their datasheets: what the DFM rules measure, and what the plan page's
 * feature details show. The datasheets are asked for apart from the report, which leaves them out
 * to stay small. Carries the `reportId` it was read from. Null when the part has no report — none
 * yet, or none any more; `analyzing` while it is being analysed. A refusal throws an
 * {@link UploadError}.
 *
 * The features of its tilt directions (`tiltDirections`, read for a 3+2 machine's tilt) are kept
 * apart (`tiltFeatures`), their datasheets not read: no plan cuts one unless a setup states it, so
 * the rules and the coverage read the part as a report for no tilt does. Only one feature's details
 * read one's datasheet, by its id (`getFeatureDatasheet`).
 */
export const getFeatureGeometry = async (
  apiKey: string,
  enginePartId: string,
): Promise<FeatureGeometry | 'analyzing' | null> => {
  const report = await reportOf(apiKey, enginePartId)
  if (report === 409) {
    return 'analyzing'
  }
  if (report === 404) {
    return null
  }
  const tilts = report.tiltDirections
  const isTilt = (feature: PartResponse['features'][number]) =>
    tilts.some((tilt) => sameDirection(tilt, feature.machiningDirection))
  const listed = report.features.filter((feature) => !isTilt(feature))
  const geometryOf = (feature: PartResponse['features'][number]): Array<GeometryFeature> => {
    const direction = parseVec3(feature.machiningDirection)
    return typeof feature.featureTag === 'string' && direction
      ? [
          {
            tag: feature.featureTag,
            featureId: feature.featureId,
            featureType: typeof feature.featureType === 'string' ? feature.featureType : 'feature',
            machiningDirection: direction,
            regionIdxs: feature.regionIdxs,
          },
        ]
      : []
  }
  const features = listed.flatMap(geometryOf)
  const tiltFeatures = report.features.filter(isTilt).flatMap(geometryOf)
  const regions = report.regions.map(({ idx, area, shapeKind }) => ({ idx, area, shapeKind }))
  const entries = await readDatasheets(
    apiKey,
    enginePartId,
    listed.map((feature) => feature.featureId),
  )
  const sheets: Record<string, FeatureSheet> = {}
  for (const { featureTag, datasheet } of entries) {
    if (datasheet !== null) {
      sheets[featureTag.toLowerCase()] = featureSheet(datasheet)
    }
  }
  return {
    features,
    tiltFeatures,
    sheets,
    regions,
    reportId: report.reportId,
    preparationId: report.preparationId,
  }
}

/**
 * One feature's datasheet as the API sent it (null where it sent none), by the feature's id in the
 * part's report. Null when the part has no report now: Toolpath dropped it, or is analysing the
 * part again. A refusal throws an {@link UploadError}.
 */
export const getFeatureDatasheet = async (
  apiKey: string,
  enginePartId: string,
  featureId: string,
): Promise<{ datasheet: unknown } | null> => {
  try {
    const [entry] = await readDatasheets(apiKey, enginePartId, [featureId])
    return { datasheet: entry?.datasheet ?? null }
  } catch (error) {
    if (error instanceof UploadError && (error.status === 404 || error.status === 409)) {
      return null
    }
    throw error
  }
}

/** A part's display mesh as `GET /v1/parts/{id}/mesh` gives it: where to fetch it, and its counts. */
export interface DisplayMesh {
  meshGlbUrl: string
  meshPointCount: number
  meshTriangleCount: number
  /** How many triangles each face of the body became, in mesh order; null without face spans. */
  faceTriangleCounts: Array<number> | null
}

/**
 * `GET /v1/parts/{id}/mesh` — where to fetch the part's display mesh.
 *
 * Tessellation is its own job and a much shorter one than the analysis, so this answers while a
 * part is still being planned. That is the whole point of it here: a person who opens a part the
 * moment it finishes uploading can be shown the part itself while the machining times are still
 * being worked out, rather than a spinner standing in for both.
 *
 * The URL is handed to the browser rather than the bytes proxied through, as the report's mesh
 * links are: a GLB is megabytes and the browser can fetch it from object storage directly. It is
 * good for fifteen minutes, which is far longer than the wait it covers.
 *
 * Null while there is no mesh yet — the API answers 404 until the tessellation lands, which is a
 * state to wait through rather than an error to raise. `jobId` names the tessellation whose mesh
 * is meant, where a later one may have replaced it. With the URL, the mesh's counts and each face's
 * triangles, which the viewer draws and picks it by (`displayMeshModel`).
 */
export const getPartMesh = async (
  apiKey: string,
  enginePartId: string,
  jobId?: string,
): Promise<DisplayMesh | null> => {
  try {
    const { meshGlbUrl, meshPointCount, meshTriangleCount, faceTriangleCounts } = await clientFor(
      apiKey,
    ).parts.getPartMesh({ id: enginePartId, ...(jobId === undefined ? {} : { jobId }) })
    return { meshGlbUrl, meshPointCount, meshTriangleCount, faceTriangleCounts }
  } catch (error) {
    const status = refusedStatus(error)
    if (status === 404 || status === 409) {
      return null
    }
    throw await toUploadError(error, 'mesh read')
  }
}

/**
 * How much of a GLB to read before giving up on finding its bounding box in there.
 *
 * The JSON chunk of a display mesh is a few kilobytes — a list of accessors and their extents.
 * A quarter of a megabyte is far more than one needs and far less than a mesh weighs.
 */
const GLB_PREFIX_BYTES = 262_144

/** A rendered picture of the part, as bytes and whatever the API said they are. */
export interface PartThumbnail {
  body: ArrayBuffer
  contentType: string
}

/**
 * `GET /v1/parts/{id}/thumbnail` — the rendered PNG of a part.
 *
 * Fetched rather than taken from the report's `thumbnailUrl`, which is a presigned link good for
 * fifteen minutes: a URL that expires is no use to a list of thumbnails a browser is meant to
 * cache. This endpoint is stable, so what it answers can be cached properly.
 *
 * Null when there is no thumbnail — a part that has not finished analysis, or one whose render
 * failed. Neither is an error to raise; a part with no picture draws its placeholder.
 */
export const getPartThumbnail = async (
  apiKey: string,
  enginePartId: string,
): Promise<PartThumbnail | null> => {
  try {
    // The API answers with a presigned link to the render, which fetch follows: the browser is
    // never handed a URL that has minutes to live.
    const image = await clientFor(apiKey).parts.getPartThumbnail({ id: enginePartId })
    return { body: await image.arrayBuffer(), contentType: image.type || 'image/png' }
  } catch (error) {
    const status = refusedStatus(error)
    if (status === 404 || status === 409) {
      return null
    }
    throw await toUploadError(error, 'thumbnail read')
  }
}

/**
 * A display mesh's box (mm, along the file's axes), read from its GLB; null for one that can't be
 * fetched or read.
 */
const glbUrlBounds = async (meshGlbUrl: string): Promise<Dimensions | null> => {
  /*
    The first slice of the file, not the file.

    A GLB states its own bounding box in the JSON chunk at its head, so the answer is in the
    first few kilobytes of something that is usually megabytes. Object storage serves byte
    ranges, and a server that ignores the header sends the whole thing instead — which still
    parses, just less cheaply. The full download below is the fallback for a mesh whose JSON
    chunk runs past the slice, which no display mesh does.
  */
  const ranged = await engineFetch(meshGlbUrl, {
    headers: { range: `bytes=0-${GLB_PREFIX_BYTES - 1}` },
  })
  if (ranged.ok) {
    const bounds = glbBounds(await ranged.arrayBuffer())
    if (bounds) {
      return bounds
    }
  }
  const whole = await engineFetch(meshGlbUrl)
  return whole.ok ? glbBounds(await whole.arrayBuffer()) : null
}

/**
 * The box of the display mesh a tessellation job made of a part (`requestPartMesh`), measured from
 * its GLB: a part's mesh is one body, so its box is the body's, along the file's axes. Null where
 * the mesh is not there to read, or can't be measured; a refusal throws an {@link UploadError}.
 */
export const getPartMeshBounds = async (
  apiKey: string,
  enginePartId: string,
  jobId: string,
): Promise<Dimensions | null> => {
  const mesh = await getPartMesh(apiKey, enginePartId, jobId)
  return mesh ? glbUrlBounds(mesh.meshGlbUrl) : null
}

/**
 * The part's overall size in millimetres, measured from the mesh the analysis produced.
 *
 * The mesh is downloaded and thrown away — a few hundred kilobytes to read six numbers off. That
 * is only worth doing once per part, so the caller stores the result; see {@link stlBounds} for
 * why the report itself cannot answer this.
 *
 * Null whenever the size cannot be established: no report yet, no mesh on it, an expired link, or
 * bytes that do not parse. A part with no size renders without one.
 */
export const getPartDimensions = async (
  apiKey: string,
  enginePartId: string,
): Promise<Dimensions | null> => {
  /*
    The display mesh first, because it exists first. Tessellation finishes long before planning, so
    a part's size can be known while its machining times are still being calculated — which is the
    difference between a part whose size appears with its price and one that has said how big it is
    since the moment it could be looked at.

    A GLB states its own bounding box in its JSON chunk, so this reads a few kilobytes of a
    multi-megabyte file. The STL below is measured vertex by vertex, which is the fallback and not
    the preference.
  */
  const mesh = await getPartMesh(apiKey, enginePartId)
  const measured = mesh ? await glbUrlBounds(mesh.meshGlbUrl) : null
  if (measured) {
    return measured
  }

  // No display mesh, or one this could not read: the analysis makes an STL of its own.
  const report = await getPartReport(apiKey, enginePartId)
  if (!report?.meshStlUrl) {
    return null
  }
  const response = await engineFetch(report.meshStlUrl)
  if (!response.ok) {
    return null
  }
  const bounds = stlBounds(await response.arrayBuffer())
  return bounds
}
