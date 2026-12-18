import { formatLength, type Units } from '@toolpath/quoting/units'
import type { SyntheticTool } from './adapter'
import { isRecord } from '../quotes/offer/guards'

/** `FlatEndmill` → "Flat endmill": split the camel-cased tool-head enum into words, sentence-cased. */
export const humanizeKind = (kind: string): string => {
  const spaced = kind.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** A length in millimetres, trailing zeros trimmed — the tool's diameters and lengths. */
export const mm = (value: number): string => `${Number(value.toFixed(3))} mm`

/**
 * Surface speed in m/min from a diameter (mm) and spindle speed (rev/min): `π · D · n / 1000`. The
 * speed the cutting edge travels through the material — what a machinist reads a feeds & speeds chart
 * by, and the Engine does not carry, so it is derived here.
 */
export const surfaceSpeed = (diameterMm: number, spindleRpm: number): number =>
  (Math.PI * diameterMm * spindleRpm) / 1000

/**
 * Chip load — feed per tooth, mm — from feed (mm/min), spindle (rev/min) and flute count:
 * `feed / (spindle · flutes)`. Null when either divisor is missing or zero, since a chip load off a
 * stopped spindle or an unknown flute count is not a number worth showing.
 */
export const chipLoad = (
  feedMmPerMin: number,
  spindleRpm: number,
  fluteCount: number | undefined,
): number | null =>
  spindleRpm > 0 && fluteCount !== undefined && fluteCount > 0
    ? feedMmPerMin / (spindleRpm * fluteCount)
    : null

/**
 * A tool's number in the plan, `@st-01`, `@st-02`, …: "st" for synthesized tool, "lt" for one of
 * the shop's uploaded tool libraries (`@lt-01`), all in one sequence. Two digits so a column of
 * them lines up, and more only past ninety-nine.
 */
export const toolNumber = (n: number, prefix: 'st' | 'lt' = 'st'): string =>
  `@${prefix}-${String(n).padStart(2, '0')}`

/**
 * Which uploaded library a shop's own tool came from, as the tool details say it — `From tool
 * library “Shop tools”, v2`, or without the version where it is not known — or null for a tool
 * synthesized by Toolpath.
 */
export const toolLibraryNote = (tool: SyntheticTool | null): string | null => {
  const library = tool?.library
  if (!library) {
    return null
  }
  return `From tool library “${library.name}”${library.version === null ? '' : `, v${library.version}`}`
}

/** A tool as a machinist reaches for it: its type and diameter — `Flat endmill · Ø6.35 mm`. */
export const describeTool = (
  tool: Pick<SyntheticTool, 'kind' | 'diameter'>,
  units: Units,
): string => `${humanizeKind(tool.kind)} · Ø${formatLength(tool.diameter, units)}`

const isSyntheticTool = (value: unknown): value is SyntheticTool =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  typeof value.kind === 'string' &&
  typeof value.diameter === 'number'

/** A line's `metadata.tool`, or null when it carries none: stored JSON, so it is checked first. */
export const toolOf = (metadata: Record<string, unknown> | undefined): SyntheticTool | null => {
  const tool = metadata?.tool
  return isSyntheticTool(tool) ? tool : null
}

/**
 * How the estimate names an action's tool: its number, type and diameter — `@st-01 · Flat endmill ·
 * Ø6.35 mm`. The number is what ties operations sharing a tool together; the type and diameter are
 * what a machinist reaches for. A synthesized tool's kernel name is a key, not a description, so it
 * stands in only for a baseline captured before the tool itself was; a shop's own library tool is
 * named as its library names it — `@lt-01 · <its name>`. Null means the line has no tool.
 */
export const toolLabel = (
  metadata: Record<string, unknown> | undefined,
  units: Units,
): string | null => {
  const number = typeof metadata?.toolNumber === 'string' ? metadata.toolNumber : null
  const tool = toolOf(metadata)
  const name = typeof metadata?.toolName === 'string' ? metadata.toolName : null
  const described = !tool ? name : tool.library ? tool.name : describeTool(tool, units)
  const outside = tool?.outsideCrib ? 'outside tool library' : null
  return [number, described, outside].filter(Boolean).join(' · ') || null
}
