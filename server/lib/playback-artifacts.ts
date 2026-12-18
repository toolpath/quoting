import type { CalculationRun, PlaybackArtifacts } from '../../src/common/playback-artifacts'
import { isStockGlb, isPlaybackArtifacts, runKey } from '../../src/common/playback-artifacts'
import { partPrefix, jsonBytes } from './part-artifacts'
import { getObjectStore } from './storage'

/** UUIDs are encoded intact: unlike replacement sanitizers, different identifiers cannot collide. */
export const runPrefix = (workspaceId: string, partId: string, run: CalculationRun): string =>
  `${partPrefix(workspaceId, partId)}plans/${encodeURIComponent(run.planId)}/runs/${encodeURIComponent(run.jobId)}/`

export const stockMeshKey = (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
  actionId: string | null,
): string =>
  `${runPrefix(workspaceId, partId, run)}${actionId === null ? 'stock-initial.glb' : `actions/${encodeURIComponent(actionId)}/stock-after.glb`}`

export const readStockMesh = async (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
  actionId: string | null,
): Promise<Uint8Array | null> => {
  const bytes = await getObjectStore().get(stockMeshKey(workspaceId, partId, run, actionId))
  return bytes && isStockGlb(bytes) ? bytes : null
}

export const storeStockMesh = (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
  actionId: string | null,
  bytes: Uint8Array,
): Promise<void> =>
  getObjectStore().put(stockMeshKey(workspaceId, partId, run, actionId), bytes, 'model/gltf-binary')

/** What holds the part in a setup (by its `idx`), beside the run's stock models. */
export const fixtureMeshKey = (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
  setupIdx: number,
): string => `${runPrefix(workspaceId, partId, run)}setups/${setupIdx}/fixture.glb`

export const readFixtureMesh = async (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
  setupIdx: number,
): Promise<Uint8Array | null> => {
  const bytes = await getObjectStore().get(fixtureMeshKey(workspaceId, partId, run, setupIdx))
  return bytes && isStockGlb(bytes) ? bytes : null
}

export const storeFixtureMesh = (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
  setupIdx: number,
  bytes: Uint8Array,
): Promise<void> =>
  getObjectStore().put(
    fixtureMeshKey(workspaceId, partId, run, setupIdx),
    bytes,
    'model/gltf-binary',
  )

export const storePlaybackManifest = async (
  workspaceId: string,
  partId: string,
  manifest: PlaybackArtifacts,
): Promise<PlaybackArtifacts> => {
  // A later failed Engine listing must not hide durable copies already discovered on this run.
  const previous = await readPlaybackManifest(workspaceId, partId, manifest.run)
  const known = new Map(previous?.actions.map((action) => [action.actionId, action]) ?? [])
  const merged: PlaybackArtifacts = {
    ...manifest,
    initialStock: manifest.initialStock || Boolean(previous?.initialStock),
    actions: manifest.actions.map((action) => ({
      ...action,
      stock: action.stock || Boolean(known.get(action.actionId)?.stock),
      toolpath: action.toolpath || Boolean(known.get(action.actionId)?.toolpath),
    })),
    fixtures: [...new Set([...(manifest.fixtures ?? []), ...(previous?.fixtures ?? [])])].sort(
      (a, b) => a - b,
    ),
  }
  await getObjectStore().put(
    `${runPrefix(workspaceId, partId, manifest.run)}manifest.json`,
    jsonBytes(merged),
    'application/json',
  )
  return merged
}

export const readPlaybackManifest = async (
  workspaceId: string,
  partId: string,
  run: CalculationRun,
): Promise<PlaybackArtifacts | null> => {
  const bytes = await getObjectStore().get(`${runPrefix(workspaceId, partId, run)}manifest.json`)
  if (!bytes) {
    return null
  }
  try {
    const manifest: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return isPlaybackArtifacts(manifest) && runKey(manifest.run) === runKey(run) ? manifest : null
  } catch (_error) {
    return null
  }
}
