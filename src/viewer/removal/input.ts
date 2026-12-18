import type { SyntheticTool } from '../../estimate/adapter'
import { assemblyOutline } from '@toolpath/tool-drawing/geometry'
import { toDrawnTool } from '../../estimate/tool-drawing-input'
import type { ToolpathTimeline } from '../toolpath-timeline'
import { finishWork, runWork } from './work'

import { REMOVAL_LIMITS as LIMITS } from './limits'
export interface TriangleMesh {
  positions: Float32Array
  indices: Uint32Array
}
export interface RemovalJob {
  timeline: ToolpathTimeline
  tool: SyntheticTool
  direction: [number, number, number]
}
export const cuttingProfile = (tool: SyntheticTool): Array<[number, number]> => {
  const { tipAngleDeg, cornerRadius } = tool
  if (
    !Number.isFinite(tool.diameter) ||
    !Number.isFinite(tool.fluteLength) ||
    tool.diameter <= 0 ||
    tool.fluteLength <= 0
  ) {
    throw new Error('A finite positive cutting diameter and flute length are required.')
  }
  if (
    ['DrillBit', 'ChamferEndmill', 'Countersink'].includes(tool.kind) &&
    (typeof tipAngleDeg !== 'number' ||
      !Number.isFinite(tipAngleDeg) ||
      tipAngleDeg <= 0 ||
      tipAngleDeg > 180)
  ) {
    throw new Error(
      'A finite cutting tip angle greater than 0 and at most 180 degrees is required.',
    )
  }
  if (
    (tool.kind === 'RadiusEndmill' || tool.kind === 'KeyseatCutter') &&
    (tool.kind === 'RadiusEndmill' || cornerRadius !== undefined) &&
    (typeof cornerRadius !== 'number' ||
      !Number.isFinite(cornerRadius) ||
      cornerRadius < 0 ||
      cornerRadius > tool.diameter / 2)
  ) {
    throw new Error('A finite cutting corner radius within the tool radius is required.')
  }
  // Use the actual supported outline, never toolSolid's display-only envelope/holder fallback.
  const assembly = tool.kind === 'FormingTap' ? null : toDrawnTool(tool)
  const outline = assembly ? assemblyOutline(assembly) : null
  if (!outline) {
    throw new Error('This tool has no supported material-removing profile.')
  }
  const points = outline.segments
    .filter(({ part }) => part === 'tip' || part === 'flutes')
    .flatMap(({ points }) => points)
  if (
    points.some(
      ({ r, z }) =>
        !Number.isFinite(r) || !Number.isFinite(z) || r < 0 || z < 0 || z > tool.fluteLength,
    )
  ) {
    throw new Error('The cutting profile must fit within the finite cutting flute length.')
  }
  const profile = points
    .map(({ r, z }): [number, number] => [r, z])
    .filter(
      (point, i, all) => i === 0 || point[0] !== all[i - 1]![0] || point[1] !== all[i - 1]![1],
    )
  if (profile.length < 2) {
    throw new Error('This tool has no usable material-removing profile.')
  }
  if (profile[0]![0] !== 0) {
    profile.unshift([0, profile[0]![1]])
  }
  if (profile[profile.length - 1]![0] !== 0) {
    profile.push([0, profile[profile.length - 1]![1]])
  }
  return profile
}
export const validateJob = (job: RemovalJob) => finishWork(validateJobWork(job))
export const validateJobAsync = (job: RemovalJob, yieldWork: () => Promise<void>) =>
  runWork(validateJobWork(job), yieldWork)
const validateJobWork = function* (job: RemovalJob): Generator<void, void> {
  const { moves, ends, kinds, total } = job.timeline
  if (
    moves.byteLength + ends.byteLength + kinds.byteLength > LIMITS.timelineBytes ||
    moves.length !== ends.length * 6 ||
    kinds.length !== ends.length ||
    !Number.isFinite(total) ||
    total < 0
  ) {
    throw new Error('Invalid or oversized timeline.')
  }
  for (let i = 0; i < moves.length; i++) {
    if (!Number.isFinite(moves[i])) {
      throw new Error('Invalid timeline coordinates, times or move kinds.')
    }
    if (i % 2048 === 0) {
      yield
    }
  }
  for (let i = 0; i < ends.length; i++) {
    const n = ends[i]!
    if (!Number.isFinite(n) || n < 0 || n > total || (i > 0 && n < ends[i - 1]!) || kinds[i]! > 2) {
      throw new Error('Invalid timeline coordinates, times or move kinds.')
    }
    if (i % 1024 === 0) {
      yield
    }
  }
  // A posted job is untrusted until checked: its tuple type is what this check proves.
  const direction: ReadonlyArray<number> = job.direction
  if (
    direction.length !== 3 ||
    direction.some((n) => !Number.isFinite(n)) ||
    Math.hypot(...direction) < 1e-6
  ) {
    throw new Error('A valid fixed tool direction is required.')
  }
  cuttingProfile(job.tool)
}
