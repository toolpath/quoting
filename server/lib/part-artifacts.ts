import { getDb } from '../data/db'
import { In } from 'typeorm'
import { PartArtifact, type ArtifactKind } from '../data/entities/part-artifact'
import { getObjectStore } from './storage'
import { failure, log } from '../log'

/**
 * Storing and reading a part's durable Engine artifacts — the bytes in the object store, the record
 * of them in `part_artifacts`, kept in step.
 *
 * Every route that fetches something from Engine which Engine will later expire — the report, the
 * meshes, the thumbnail, the source CAD — tees it through here so a copy survives the fifteen-day
 * window. Reads are the mirror: ask here first, fall back to Engine on a miss. The store keeps
 * opaque bytes and the manifest keeps what they are; this module is the only place that knows both.
 */

/** The bytes plus what to serve them as, as a reader wants them. */
export interface StoredArtifact {
  body: ArrayBuffer
  contentType: string
}

const prefixesByKind: Record<ArtifactKind, string> = {
  source: 'source/',
  report: 'report.json',
  'machining-time': 'machining-time.json',
  plan: 'plan.json',
  features: 'features.json',
  thumbnail: 'thumbnail.png',
  glb: 'mesh.glb',
  stl: 'mesh.stl',
}

/** Everything stored for one part sits under this prefix, so a part is wiped in one `deletePrefix`. */
export const partPrefix = (workspaceId: string, partId: string): string =>
  `orgs/${workspaceId}/parts/${partId}/`

/** Everything stored for one workspace, for wiping an account. */
export const workspacePrefix = (workspaceId: string): string => `orgs/${workspaceId}/`

/** Path segments cut to their basename and stripped of anything but safe characters. */
export const safeName = (name: string): string =>
  (name.split(/[/\\]/).pop() ?? '').replace(/[^A-Za-z0-9._-]/g, '_') || 'file'

/**
 * The object store key for an artifact. Every kind but `source` has a fixed name, since a part has
 * exactly one of each; `source` keeps the uploaded filename under a `source/` folder so a person
 * can recognize it, sanitized because it came from a file picker.
 */
export const artifactKey = (
  workspaceId: string,
  partId: string,
  kind: ArtifactKind,
  filename?: string,
): string => {
  const base = partPrefix(workspaceId, partId)
  return kind === 'source'
    ? `${base}source/${safeName(filename ?? 'part')}`
    : `${base}${prefixesByKind[kind]}`
}

/**
 * Store an artifact's bytes and record them, replacing any earlier copy of the same kind.
 *
 * The object goes to the store first, then the manifest row is upserted to point at it — so a row
 * never names bytes that are not there. Idempotent by `(part, kind)`: a re-fetch overwrites both.
 */
export const storePartArtifact = async (
  workspaceId: string,
  partId: string,
  kind: ArtifactKind,
  body: Uint8Array,
  contentType: string,
  filename?: string,
): Promise<void> => {
  const key = artifactKey(workspaceId, partId, kind, filename)
  await getObjectStore().put(key, body, contentType)

  await getDb()
  const existing = await PartArtifact.findOne({ where: { partId, kind } })
  const artifact = existing ?? PartArtifact.create({ partId, kind })
  artifact.storageKey = key
  artifact.contentType = contentType
  artifact.sizeBytes = String(body.byteLength)
  await artifact.save()
}

/**
 * The stored copy of a part's artifact, or null when this app never kept one (or the object is
 * gone). The caller decides what a miss means — usually "fetch it from Engine and store it".
 */
export const readPartArtifact = async (
  partId: string,
  kind: ArtifactKind,
): Promise<StoredArtifact | null> => {
  await getDb()
  const artifact = await PartArtifact.findOne({ where: { partId, kind } })
  if (!artifact) {
    return null
  }
  const bytes = await getObjectStore().get(artifact.storageKey)
  if (!bytes) {
    return null
  }
  return { body: toArrayBuffer(bytes), contentType: artifact.contentType }
}

/** Read one kind for several parts without a manifest query per part. */
export const readPartArtifacts = async (
  partIds: Array<string>,
  kind: ArtifactKind,
): Promise<Map<string, StoredArtifact>> => {
  if (partIds.length === 0) {
    return new Map()
  }
  await getDb()
  const artifacts = await PartArtifact.find({ where: { partId: In(partIds), kind } })
  const entries = await Promise.all(
    artifacts.map(async (artifact) => {
      const bytes = await getObjectStore().get(artifact.storageKey)
      return bytes
        ? ([
            artifact.partId,
            { body: toArrayBuffer(bytes), contentType: artifact.contentType },
          ] as const)
        : null
    }),
  )
  return new Map(entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null))
}

/**
 * Wipe every object stored for a part. The manifest rows go with the part row (they cascade), so
 * this reclaims the bytes the cascade cannot. Safe to call whether or not the part still exists.
 */
export const deletePartArtifacts = async (workspaceId: string, partId: string): Promise<void> => {
  await getObjectStore().deletePrefix(partPrefix(workspaceId, partId))
}

/** Wipe every object stored for a workspace — the storage half of deleting an account. */
export const deleteWorkspaceArtifacts = async (workspaceId: string): Promise<void> => {
  await getObjectStore().deletePrefix(workspacePrefix(workspaceId))
}

/**
 * Delete the stored objects for parts whose rows are already gone — best-effort.
 *
 * Run *after* the database delete has committed, so a store that cannot be reached must not fail an
 * operation that has already happened: the DB rows are gone, and objects this could not remove are
 * orphaned (unreachable without a manifest row) and logged for a later sweep, not surfaced. Each
 * part is wiped independently so one failure does not strand the rest.
 */
export const purgePartArtifacts = async (
  workspaceId: string,
  partIds: ReadonlyArray<string>,
): Promise<void> => {
  const results = await Promise.allSettled(
    partIds.map((partId) => deletePartArtifacts(workspaceId, partId)),
  )
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      log.error('Deleting the stored artifacts of a part failed', {
        workspaceId,
        partId: partIds[index],
        ...failure(result.reason),
      })
    }
  })
}

/** Delete everything stored for a workspace whose rows are already gone — best-effort, logged. */
export const purgeWorkspaceArtifacts = async (workspaceId: string): Promise<void> => {
  try {
    await deleteWorkspaceArtifacts(workspaceId)
  } catch (err) {
    log.error('Deleting the stored artifacts of a workspace failed', {
      workspaceId,
      ...failure(err),
    })
  }
}

/** Encode a JSON value as the bytes to store; the reverse of parsing a stored `*.json` back. */
export const jsonBytes = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value))

/** A standalone `ArrayBuffer` copy, so a subarray view never hands out its whole backing buffer. */
export const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const { buffer } = bytes
  return buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === buffer.byteLength
    ? buffer
    : bytes.slice().buffer
}

/** Whether a copy of this kind is already stored for the part — the idempotency check capture uses. */
export const hasPartArtifact = async (partId: string, kind: ArtifactKind): Promise<boolean> => {
  await getDb()
  return (await PartArtifact.countBy({ partId, kind })) > 0
}
