import type { ActionToolpath } from '../../api'
import type { SyntheticTool } from '../../estimate/adapter'
import { toolpathTimeline, toolpathTimelineAsync } from '../toolpath-timeline'
import { isDrawnKind } from '../../estimate/tool-drawing-input'
import { validateJob, validateJobAsync, type RemovalJob } from './input'
import { REMOVAL_LIMITS as LIMITS, TIMELINE_MOVE_BYTES } from './limits'
import { finishWork, runWork } from './work'

export interface RemovalAction {
  toolpath: ActionToolpath
  tool: SyntheticTool
  /** Part-coordinate axis pointing from the cutting tip toward the shank. */
  direction: [number, number, number]
  total: number
}
export interface PackedAction {
  points: Float64Array
  sections: Float64Array
  kinds: Uint8Array
  tool: SyntheticTool
  direction: [number, number, number]
  total: number
}
/**
 * The section kinds a packed action can name, by index; the first four keep the indices they had
 * when files carried segments. A kind Engine adds later is a link, so it packs as `RapidMove`:
 * playback never cuts with a move it does not know.
 */
const moveKinds = [
  'Cutting',
  'LeadIn',
  'LeadOut',
  'RapidMove',
  'Approach',
  'ConnectionNotClearanceArea',
  'ConnectionClearanceArea',
  'Retract',
]
const UNKNOWN_KIND = moveKinds.indexOf('RapidMove')
export const actionBytes = (action: PackedAction) =>
  action.points.byteLength + action.sections.byteLength + action.kinds.byteLength
/** Budget lookahead before allocation without a long main-thread section-counting turn. */
export const preparationActionBytes = (input: RemovalAction, yieldWork: () => Promise<void>) =>
  runWork(preparationActionBytesWork(input), yieldWork)
const preparationActionBytesWork = function* (input: RemovalAction): Generator<void, number> {
  const { points, sections } = input.toolpath
  let moves = 0
  for (let i = 0; i < sections.length; i++) {
    moves += Math.max(0, sections[i]!.end - sections[i]!.start - 1)
    if (i % 128 === 0) {
      yield
    }
  }
  const bytes =
    moves * TIMELINE_MOVE_BYTES + points.length * 8 + sections.length * 16 + sections.length
  if (
    !Number.isFinite(bytes) ||
    moves * TIMELINE_MOVE_BYTES > LIMITS.timelineBytes ||
    bytes > LIMITS.pathBuildBytes
  ) {
    throw new Error('Upcoming path exceeds its timeline or construction budget.')
  }
  return bytes
}
export const packAction = (input: RemovalAction, yieldWork: () => Promise<void>) =>
  runWork(packActionWork(input), yieldWork)
const packActionWork = function* (input: RemovalAction): Generator<void, PackedAction> {
  yield* validateActionWork(input)
  const source = input.toolpath
  if (source.points.length * 8 + source.sections.length * 48 > LIMITS.pathBuildBytes) {
    throw new Error('Path construction exceeds its 64 MiB working-buffer budget.')
  }
  const points = new Float64Array(source.points.length),
    sections = new Float64Array(source.sections.length * 2),
    kinds = new Uint8Array(source.sections.length)
  for (let i = 0; i < points.length; i++) {
    points[i] = source.points[i]!
    if (i % 256 === 0) {
      yield
    }
  }
  for (let i = 0; i < kinds.length; i++) {
    const section = source.sections[i]!
    sections[i * 2] = section.start
    sections[i * 2 + 1] = section.end
    const kind = moveKinds.indexOf(section.kind)
    kinds[i] = kind < 0 ? UNKNOWN_KIND : kind
    if (i % 128 === 0) {
      yield
    }
  }
  return {
    points,
    sections,
    kinds,
    tool: input.tool,
    direction: input.direction,
    total: input.total,
  }
}
export const unpackActionJob = async (
  action: PackedAction,
  yieldWork: () => Promise<void>,
): Promise<RemovalJob> => {
  const input = await runWork(unpackActionWork(action), yieldWork)
  return playbackJobAsync(input, yieldWork)
}
export const packedTimelineBytes = (action: PackedAction, yieldWork: () => Promise<void>) =>
  runWork(validatePackedActionWork(action), yieldWork)
const validatePackedActionWork = function* (action: PackedAction): Generator<void, number> {
  if (
    actionBytes(action) > LIMITS.pathBuildBytes ||
    action.sections.length !== action.kinds.length * 2
  ) {
    throw new Error('Invalid packed removal action.')
  }
  let moves = 0
  for (let i = 0; i < action.kinds.length; i++) {
    const start = action.sections[i * 2]!,
      end = action.sections[i * 2 + 1]!
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end < start ||
      end > action.points.length / 3 ||
      action.kinds[i]! >= moveKinds.length
    ) {
      throw new Error('Invalid packed path section range or move kind.')
    }
    moves += Math.max(0, end - start - 1)
    if (
      moves * TIMELINE_MOVE_BYTES > LIMITS.timelineBytes ||
      actionBytes(action) + action.points.length * 8 + action.kinds.length * 48 + moves * 65 >
        LIMITS.pathBuildBytes
    ) {
      throw new Error('Packed path exceeds its timeline or construction buffer budget.')
    }
    if (i % 256 === 0) {
      yield
    }
  }
  return moves * TIMELINE_MOVE_BYTES
}
const unpackActionWork = function* (action: PackedAction): Generator<void, RemovalAction> {
  yield* validatePackedActionWork(action)
  const points = new Array<number>(action.points.length),
    sections: ActionToolpath['sections'] = []
  for (let i = 0; i < points.length; i++) {
    points[i] = action.points[i]!
    if (i % 1024 === 0) {
      yield
    }
  }
  for (let i = 0; i < action.kinds.length; i++) {
    sections.push({
      start: action.sections[i * 2]!,
      end: action.sections[i * 2 + 1]!,
      kind: moveKinds[action.kinds[i]!]!,
    })
    if (i % 256 === 0) {
      yield
    }
  }
  return { ...action, toolpath: { points, sections } }
}
/** Validate before timeline allocation: overlapping section ranges must not bypass move limits. */
const validateAction = (input: unknown): RemovalAction => finishWork(validateActionWork(input))
/** The outer shape only: the points, sections, tool and direction are checked after it. */
const hasActionShape = (input: unknown): input is RemovalAction =>
  typeof input === 'object' &&
  input !== null &&
  'toolpath' in input &&
  typeof input.toolpath === 'object' &&
  input.toolpath !== null &&
  'points' in input.toolpath &&
  Array.isArray(input.toolpath.points) &&
  'sections' in input.toolpath &&
  Array.isArray(input.toolpath.sections) &&
  'tool' in input &&
  Boolean(input.tool) &&
  'direction' in input &&
  Array.isArray(input.direction) &&
  'total' in input &&
  typeof input.total === 'number' &&
  Number.isFinite(input.total) &&
  input.total > 0
const validateActionWork = function* (input: unknown): Generator<void, RemovalAction> {
  if (!hasActionShape(input)) {
    throw new Error(
      'Expected { toolpath: { points, sections }, tool, direction: [x,y,z], total > 0 }. Coordinates and dimensions are millimetres.',
    )
  }
  const data = input
  const points = data.toolpath.points,
    // Untrusted input: a section can still be missing until the loop below checks it.
    sections: ReadonlyArray<ActionToolpath['sections'][number] | null | undefined> =
      data.toolpath.sections
  if (
    points.length % 3 !== 0 ||
    points.length * 8 > LIMITS.pathBuildBytes ||
    sections.length * 48 > LIMITS.pathBuildBytes
  ) {
    throw new Error('Invalid or oversized path points.')
  }
  for (let i = 0; i < points.length; i++) {
    if (typeof points[i] !== 'number' || !Number.isFinite(points[i])) {
      throw new Error('Invalid or oversized path points.')
    }
    if (i % 2048 === 0) {
      yield
    }
  }
  let moves = 0
  for (const section of sections) {
    yield
    if (
      !section ||
      !Number.isInteger(section.start) ||
      !Number.isInteger(section.end) ||
      section.start < 0 ||
      section.end < section.start ||
      section.end > points.length / 3 ||
      typeof section.kind !== 'string'
    ) {
      throw new Error('Invalid path section range or move kind.')
    }
    moves += Math.max(0, section.end - section.start - 1)
    if (moves * TIMELINE_MOVE_BYTES > LIMITS.timelineBytes) {
      throw new Error('Path timeline exceeds its 16 MiB buffer budget.')
    }
    // Account for raw JS numbers, section objects and timeline-construction scratch before allocating.
    if (points.length * 8 + sections.length * 48 + moves * 65 > LIMITS.pathBuildBytes) {
      throw new Error('Path construction exceeds its 64 MiB working-buffer budget.')
    }
  }
  if (moves === 0) {
    throw new Error('Action contains no moves.')
  }
  return data
}
const actionJob = (input: unknown): RemovalJob => {
  const data = validateAction(input)
  const job: RemovalJob = {
    timeline: toolpathTimeline(data.toolpath, data.total),
    tool: data.tool,
    direction: data.direction,
  }
  validateJob(job)
  return job
}

/** Display-only envelope stand-ins must not silently become production removal cutters. */
export const playbackJob = (input: RemovalAction): RemovalJob => {
  if (!isDrawnKind(input.tool.kind) || input.tool.kind === 'FormingTap') {
    throw new Error('this tool has no supported material-removing profile.')
  }
  return actionJob(input)
}
export const playbackJobAsync = async (
  input: RemovalAction,
  yieldWork: () => Promise<void>,
): Promise<RemovalJob> => {
  if (!isDrawnKind(input.tool.kind) || input.tool.kind === 'FormingTap') {
    throw new Error('this tool has no supported material-removing profile.')
  }
  const data = await runWork(validateActionWork(input), yieldWork)
  const job: RemovalJob = {
    timeline: await toolpathTimelineAsync(data.toolpath, data.total, yieldWork),
    tool: data.tool,
    direction: data.direction,
  }
  await validateJobAsync(job, yieldWork)
  return job
}
