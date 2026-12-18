import { TIPS, assemblyOutline, type Drawable } from '@toolpath/tool-drawing/geometry'
import {
  isKernelKind,
  toolFromSummary,
  type CuttingTool,
  type Holder,
  type RotatingToolAssembly,
} from '@toolpath/tool-support'
import type { SyntheticTool } from './adapter'

/**
 * Turning a cached {@link SyntheticTool} into the tool `@toolpath/tool-drawing` draws.
 *
 * A synthetic tool is the kernel's own summary of it, so `@toolpath/tool-support`'s
 * `toolFromSummary` reads it. It is drawn alone — no holder, no stickout — because the summary
 * states neither; a tool whose plan states its assembly is drawn in its holder ({@link toDrawable}).
 */

/**
 * Whether a kernel kind has a silhouette of its own to draw.
 *
 * A kind the drawing has no generator for (a thread mill, a dovetail or corner-rounding cutter)
 * borrows the nearest one there, which is a picture, not the tool: the panel shows the numbers
 * instead, and a removal simulation must not cut with it.
 */
export const isDrawnKind = (kind: string): boolean =>
  isKernelKind(kind) && TIPS[kind].borrowed !== true

/**
 * The tool to draw, or null where its kind has no honest silhouette.
 *
 * Everything the kernel carries that has no line on this drawing (thread pitch, undercut reach) is
 * left to the spec table beside it.
 */
export const toDrawnTool = (tool: SyntheticTool): CuttingTool | null => {
  const { kind } = tool
  if (!isKernelKind(kind) || !isDrawnKind(kind)) {
    return null
  }
  const drawn = toolFromSummary({
    ...tool,
    kind,
    stickout: tool.stickout ?? 0,
    fluteCount: tool.fluteCount ?? 0,
  })
  // The package returns null rather than a picture where it cannot draw the tool honestly — a
  // point angle that describes no cone, say. Honour that here so the caller has one thing to check.
  return assemblyOutline(drawn) === null ? null : drawn
}

/**
 * The holder an assembly states, where it has any extent: a layer of positive thickness. A holder
 * of none is no holder, and whatever draws the tool stands it in nothing or a stand-in, as before.
 */
export const realHolder = (assembly: RotatingToolAssembly | undefined): Holder | null =>
  assembly?.holder?.layers.some((layer) => layer.thickness > 0) ? assembly.holder : null

/**
 * What the details panel draws: a library tool in its own holder at its stickout, where the plan
 * states its assembly (`SyntheticTool.assembly`) with a holder of some extent, and the drawing can
 * draw its kind honestly; otherwise the tool alone from its summary, as {@link toDrawnTool} draws
 * it, or null. A tool Toolpath made is always drawn from its summary.
 *
 * Only the picture: the panel's numbers stay the planned summary's, which the assembly — the
 * library's own statement of the tool — may not agree with.
 */
export const toDrawable = (tool: SyntheticTool): Drawable | null => {
  const { assembly } = tool
  return tool.library &&
    assembly &&
    realHolder(assembly) &&
    isDrawnKind(assembly.tool.kind) &&
    assemblyOutline(assembly)
    ? assembly
    : toDrawnTool(tool)
}
