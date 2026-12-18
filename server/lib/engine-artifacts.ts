import type { CalculationRun, PlaybackArtifacts } from '../../src/common/playback-artifacts'
import { isStockGlb, runKey } from '../../src/common/playback-artifacts'
import { engineClient, engineFetch, parseToolpath, refusedStatus } from './engine'
import { coalesce } from './in-flight'

export class ArtifactError extends Error {
  readonly status: number

  constructor(message: string, status = 502) {
    super(message)
    this.status = status
  }
}

export interface EngineArtifacts {
  manifest: PlaybackArtifacts
  initialStockUrl: string | null
  actions: Map<string, { toolpathUrl: string | null; stockAfterUrl: string | null }>
  /** What holds the part in each setup that has a model of it, by the setup's `idx`. */
  fixtureUrls: Map<number, string>
}

const urlOrNull = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null
  }
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? value : null
  } catch (_error) {
    return null
  }
}

/** A setup of the toolpaths response, as stated: each field checked before it is used. */
interface ArtifactSetup {
  idx: unknown
  fixtureUrl?: unknown
  actions?: Array<ArtifactAction | null>
}

interface ArtifactAction {
  idx: unknown
  actionId?: unknown
  toolpathUrl?: unknown
  stockAfterUrl?: unknown
}

type CheckedAction = ArtifactAction & { idx: number }

/** Engine 1.21: plain GLBs, in part coordinates/mm, named by the calculation's jobId. */
export const getEngineArtifacts = async (
  apiKey: string,
  expected: CalculationRun,
): Promise<EngineArtifacts | null> => {
  let toolpaths
  try {
    toolpaths = await engineClient(apiKey).toolpaths.getToolpaths({ planId: expected.planId })
  } catch (error) {
    const status = refusedStatus(error)
    if (status === 404 || status === 410) {
      return null
    }
    throw new ArtifactError('Could not read calculation artifacts.', status === 429 ? 429 : 502)
  }
  // Checked as stated rather than trusted: its identity, and the setups and actions it orders.
  const response: unknown = toolpaths
  if (typeof response !== 'object' || response === null) {
    throw new ArtifactError('Invalid calculation artifact response.')
  }
  const body: {
    planId?: unknown
    jobId?: unknown
    initialStockUrl?: unknown
    setups?: Array<ArtifactSetup | null>
  } = response
  if (body.planId !== expected.planId || body.jobId !== expected.jobId) {
    throw new ArtifactError('The calculation has changed. Reload the part.', 409)
  }
  if (!Array.isArray(body.setups)) {
    throw new ArtifactError('Invalid calculation artifact response.')
  }
  const actions = new Map<string, { toolpathUrl: string | null; stockAfterUrl: string | null }>()
  const fixtureUrls = new Map<number, string>()
  const validIndex = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  const setupIndices = new Set<number>()
  const setups: Array<{ idx: number; fixtureUrl?: unknown; actions: Array<CheckedAction> }> = []
  for (const setup of body.setups) {
    if (
      !setup ||
      !validIndex(setup.idx) ||
      setupIndices.has(setup.idx) ||
      !Array.isArray(setup.actions)
    ) {
      throw new ArtifactError('Invalid calculation setup order.')
    }
    setupIndices.add(setup.idx)
    const actionIndices = new Set<number>()
    const setupActions: Array<CheckedAction> = []
    for (const action of setup.actions) {
      if (!action || !validIndex(action.idx) || actionIndices.has(action.idx)) {
        throw new ArtifactError('Invalid calculation action order.')
      }
      actionIndices.add(action.idx)
      setupActions.push({ ...action, idx: action.idx })
    }
    setups.push({ idx: setup.idx, fixtureUrl: setup.fixtureUrl, actions: setupActions })
  }
  for (const setup of setups.sort((a, b) => a.idx - b.idx)) {
    const fixtureUrl = urlOrNull(setup.fixtureUrl)
    if (fixtureUrl) {
      fixtureUrls.set(setup.idx, fixtureUrl)
    }
    for (const action of setup.actions.sort((a, b) => a.idx - b.idx)) {
      if (typeof action.actionId !== 'string' || actions.has(action.actionId)) {
        throw new ArtifactError('Invalid calculation action identity.')
      }
      actions.set(action.actionId, {
        toolpathUrl: urlOrNull(action.toolpathUrl),
        stockAfterUrl: urlOrNull(action.stockAfterUrl),
      })
    }
  }
  const initialStockUrl = urlOrNull(body.initialStockUrl)
  return {
    manifest: {
      run: expected,
      initialStock: Boolean(initialStockUrl),
      actions: [...actions].map(([actionId, urls]) => ({
        actionId,
        stock: Boolean(urls.stockAfterUrl),
        toolpath: Boolean(urls.toolpathUrl),
      })),
      fixtures: [...fixtureUrls.keys()],
    },
    initialStockUrl,
    actions,
    fixtureUrls,
  }
}

// Coalesce simultaneous stock/path reads without holding presigned URLs beyond the requests.
const reading = new Map<string, Promise<EngineArtifacts | null>>()
export const readEngineArtifacts = (
  workspaceId: string,
  apiKey: string,
  run: CalculationRun,
): Promise<EngineArtifacts | null> =>
  coalesce(reading, `${workspaceId}:${runKey(run)}`, () => getEngineArtifacts(apiKey, run))

const artifactResponse = async (url: string): Promise<Response | null> => {
  const response = await engineFetch(url)
  if (response.status === 404 || response.status === 410) {
    return null
  }
  if (!response.ok) {
    throw new ArtifactError(
      'Could not fetch calculation geometry.',
      response.status === 429 ? 429 : 502,
    )
  }
  return response
}

export const fetchStockMesh = async (url: string): Promise<Uint8Array | null> => {
  const response = await artifactResponse(url)
  if (!response) {
    return null
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!isStockGlb(bytes)) {
    throw new ArtifactError('Invalid stock mesh.')
  }
  return bytes
}

export const fetchToolpathGeometry = async (url: string) => {
  const response = await artifactResponse(url)
  if (!response) {
    return null
  }
  const path = parseToolpath(await response.json())
  if (!path) {
    throw new ArtifactError('Invalid toolpath geometry.')
  }
  return path
}
