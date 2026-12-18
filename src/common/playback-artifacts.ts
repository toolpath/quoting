import { isObject } from './is-record'

/** A completed calculation, not the job currently queued on the part. */
export interface CalculationRun {
  planId: string
  jobId: string
}

export interface PlaybackArtifacts {
  run: CalculationRun
  initialStock: boolean
  /** Ordered by setup idx, then action idx. No presigned URLs leave the server. */
  actions: Array<{ actionId: string; toolpath: boolean; stock: boolean }>
  /**
   * The setups (by Toolpath's `idx`) with a model of what holds the part, in order. Absent from a
   * manifest stored before it was kept: none.
   */
  fixtures?: Array<number>
}

export const calculationRun = (value: unknown): CalculationRun | null => {
  if (!isObject(value)) {
    return null
  }
  const { planId, jobId } = value
  return typeof planId === 'string' &&
    planId.length > 0 &&
    typeof jobId === 'string' &&
    jobId.length > 0
    ? { planId, jobId }
    : null
}

export const runKey = (run: CalculationRun | null): string =>
  run ? JSON.stringify([run.planId, run.jobId]) : ''

/** Validate persisted/browser manifests before using their availability or machining order. */
export const isPlaybackArtifacts = (value: unknown): value is PlaybackArtifacts => {
  if (!isObject(value)) {
    return false
  }
  const { run, initialStock, actions, fixtures } = value
  if (!calculationRun(run) || typeof initialStock !== 'boolean' || !Array.isArray(actions)) {
    return false
  }
  if (
    fixtures !== undefined &&
    !(
      Array.isArray(fixtures) &&
      fixtures.every(
        (idx: unknown) => typeof idx === 'number' && Number.isSafeInteger(idx) && idx >= 0,
      )
    )
  ) {
    return false
  }
  const seen = new Set<string>()
  for (const action of actions) {
    if (!isObject(action)) {
      return false
    }
    const { actionId, stock, toolpath } = action
    if (
      typeof actionId !== 'string' ||
      !actionId ||
      seen.has(actionId) ||
      typeof stock !== 'boolean' ||
      typeof toolpath !== 'boolean'
    ) {
      return false
    }
    seen.add(actionId)
  }
  return true
}

/** Only the accepted baseline identifies its calculation; the part may already name a newer job. */
export const baselineRun = (baseline: Record<string, unknown> | null): CalculationRun | null =>
  calculationRun(baseline?.artifactRun)

/** A single solid for multi-selection: after the furthest selected action in machining order. */
export const stockCandidates = (
  manifest: PlaybackArtifacts,
  selected: ReadonlyArray<string>,
): Array<string | null> => {
  const picked = new Set(selected)
  let last = -1
  for (let i = 0; i < manifest.actions.length; i++) {
    if (picked.has(manifest.actions[i]!.actionId)) {
      last = i
    }
  }
  const candidates: Array<string | null> = []
  for (let i = last; i >= 0; i--) {
    if (manifest.actions[i]!.stock) {
      candidates.push(manifest.actions[i]!.actionId)
    }
  }
  if (manifest.initialStock) {
    candidates.push(null)
  }
  return candidates
}

/** Carry published stock across artifactless actions, never across a missing cutting checkpoint. */
export const removalCheckpoints = (
  manifest: PlaybackArtifacts,
  actionId: string,
): { before: string | null; after: string } | null => {
  const index = manifest.actions.findIndex((action) => action.actionId === actionId)
  if (index < 0 || !manifest.actions[index]!.stock || !manifest.actions[index]!.toolpath) {
    return null
  }
  for (let i = index - 1; i >= 0; i--) {
    const previous = manifest.actions[i]!
    if (previous.stock) {
      return { before: previous.actionId, after: actionId }
    }
    // No published path or stock: carry the preceding state, regardless of displayed duration.
    // A published path without its stock is different: its cut must never be guessed or skipped.
    if (previous.toolpath) {
      return null
    }
  }
  return manifest.initialStock ? { before: null, after: actionId } : null
}

/** Fetch has already decompressed Content-Encoding: gzip; copies must be ordinary GLB bytes. */
export const isStockGlb = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength < 12) {
    return false
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return (
    header.getUint32(0, true) === 0x46546c67 &&
    header.getUint32(4, true) === 2 &&
    header.getUint32(8, true) === bytes.byteLength
  )
}
