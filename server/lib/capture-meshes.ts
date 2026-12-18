import type { Part } from '../data/entities/part'
import { getPartMesh } from './engine'
import { hasPartArtifact, storePartArtifact } from './part-artifacts'

/** What to serve each mesh as. GLB is the display model; STL is the measurement fallback. */
const GLB_CONTENT_TYPE = 'model/gltf-binary'
const STL_CONTENT_TYPE = 'model/stl'

/** The mesh URLs a report carries, as much of the shape as capture needs. */
interface MeshUrls {
  meshGlbUrl?: string | null
  meshStlUrl?: string | null
}

/** The size of the mesh a report names, which tells two of a part's meshes apart. */
export interface MeshCounts {
  meshPointCount?: number | null
  meshTriangleCount?: number | null
}

/**
 * Whether a part's report names a different mesh from the one stored before it, so the copies
 * taken from that one no longer fit: the viewer refuses a mesh whose counts aren't the report's.
 * Engine meshes a part again, finer on some faces, when it analyzes a direction it hadn't found
 * (D-49); the regions stay as they were. False with nothing stored: there is nothing to replace.
 */
export const meshChanged = (stored: MeshCounts | null, report: MeshCounts): boolean =>
  stored !== null &&
  (stored.meshPointCount !== report.meshPointCount ||
    stored.meshTriangleCount !== report.meshTriangleCount)

/**
 * Fetch a mesh from Engine and store a durable copy, unless one is already held.
 *
 * The display mesh and measurement STL are megabytes and Engine drops them after fifteen days, so
 * this keeps this app's own copy — the one the viewer is handed once the fifteen-day window has
 * passed. Run in the background from the routes that serve a part's model, so a viewer opening a
 * part triggers the capture that makes it durable, at no cost to the response.
 *
 * Idempotent and best-effort: it skips a mesh already stored, and a failed download is left for the
 * next view to retry rather than surfaced — the live Engine URL still works meanwhile. GLB comes
 * from the report when one is in hand (the report route) or a fresh mesh read otherwise (the mesh
 * route); STL only from the report, which is the only thing that names it. With `replace`, for a
 * part Engine has meshed again (`meshChanged`), a held copy is fetched again too.
 *
 * True when every mesh asked for is now held, so a caller knows whether to try again.
 */
export const capturePartMeshes = async (
  workspaceId: string,
  part: Part,
  apiKey: string,
  report?: MeshUrls,
  replace = false,
): Promise<boolean> => {
  const enginePartId = part.enginePartId
  if (!enginePartId) {
    return true
  }

  let held = true
  if (replace || !(await hasPartArtifact(part.id, 'glb'))) {
    const glbUrl = report?.meshGlbUrl ?? (await getPartMesh(apiKey, enginePartId))?.meshGlbUrl
    held = glbUrl
      ? await storeFromUrl(workspaceId, part.id, 'glb', glbUrl, GLB_CONTENT_TYPE)
      : false
  }

  if (report?.meshStlUrl && (replace || !(await hasPartArtifact(part.id, 'stl')))) {
    held =
      (await storeFromUrl(workspaceId, part.id, 'stl', report.meshStlUrl, STL_CONTENT_TYPE)) && held
  }
  return held
}

/** Download a presigned mesh URL and store its bytes; false for a non-200, left for the next attempt. */
const storeFromUrl = async (
  workspaceId: string,
  partId: string,
  kind: 'glb' | 'stl',
  url: string,
  contentType: string,
): Promise<boolean> => {
  const response = await fetch(url)
  if (!response.ok) {
    return false
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  await storePartArtifact(workspaceId, partId, kind, bytes, contentType)
  return true
}
