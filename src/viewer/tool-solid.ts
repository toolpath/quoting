import { assemblyOutline, type OutlinePart } from '@toolpath/tool-drawing/geometry'
import {
  dimensionsOf,
  parametricHolder,
  stackHeight,
  type Cone,
  type CuttingTool,
  type Holder,
  type Tool,
} from '@toolpath/tool-support'
import type { SyntheticTool } from '../estimate/adapter'
import { realHolder, toDrawnTool } from '../estimate/tool-drawing-input'

/**
 * The tool the simulator stands on the path, as solids to turn on a lathe.
 *
 * The outline is `@toolpath/tool-drawing`'s — the generators the details panel draws its elevation
 * with — so the cutter riding the path and the one in the panel come from the same numbers by the
 * same rules. What a solid needs and a drawing does not is added here: a shank to the stickout, a
 * holder to stand it in — the plan's own where it states one — and a profile closed at the top so
 * the lathe makes a lid.
 *
 * Arithmetic, like the timeline beside it: the lathe itself is the viewer's, inside its lazy chunk.
 */

/** A point on a profile: radius out from the tool axis and height above the tip, mm. */
type ProfilePoint = { r: number; z: number }

/** One section to turn on a lathe: `(r, z)` from the tip up, mm. */
export interface SolidSection {
  part: OutlinePart
  profile: ReadonlyArray<ProfilePoint>
  /** The stand-in holder, drawn as a placeholder rather than as metal; never a real holder. */
  placeholder: boolean
}

/** A section while it is built, with its profile still open for the lid. */
type Building = Omit<SolidSection, 'profile'> & { profile: Array<ProfilePoint> }

/**
 * What a kind with no generator is drawn as: its cutting envelope.
 *
 * A thread mill, a dovetail or a corner-rounding cutter has no honest silhouette in the drawing
 * package, and the panel says so in words. The simulator has to show something riding the path, and
 * the least invented thing is the volume the cutter sweeps — cutting diameter by flute length, flat
 * at the tip — which is exactly what the flat end mill's generator draws.
 */
const envelopeOf = (tool: SyntheticTool): Tool => ({
  type: 'solid',
  kind: 'FlatEndmill',
  name: tool.name,
  diameter: tool.diameter,
  fluteLength: tool.fluteLength,
})

/**
 * The tool with a shaft at its cutting diameter from the flutes to the stickout, which the kernel
 * does not report; none where the flutes reach the stickout.
 */
const shanked = (tool: CuttingTool, diameter: number, stickout: number): CuttingTool => {
  const height = stickout - dimensionsOf(tool).fluteLength
  const { shaft: _reported, ...rest } = tool
  return height > 0
    ? { ...rest, shaft: [{ thickness: height, bottomDiameter: diameter, topDiameter: diameter }] }
    : rest
}

/**
 * A stated shaft carried on up to `height` above the flutes where it stops short of it: its top
 * layer's top diameter, straight, rather than a cone the joining of the sections would draw from
 * its top to the holder's nose. The holder cuts off whatever stands above its nose.
 */
const reaching = (shaft: ReadonlyArray<Cone>, height: number): Array<Cone> => {
  const top = shaft.at(-1)
  const gap = height - stackHeight(shaft)
  return top && gap > EPSILON
    ? [...shaft, { thickness: gap, bottomDiameter: top.topDiameter, topDiameter: top.topDiameter }]
    : [...shaft]
}

/** The parts of an outline that belong to the holder rather than to the tool. */
const HOLDER_PARTS: ReadonlySet<OutlinePart> = new Set(['collet', 'nose', 'body', 'flange'])

/** Nearer than this is the same point, far below anything a lathe could show. */
const EPSILON = 1e-9

/**
 * ER collet-chuck nuts, smallest first: the largest shank each series grips, and its nut's
 * diameter and length, mm.
 *
 * Approximate, typical sizes for a stand-in — not any vendor's data. A shop holds a 1 mm cutter and
 * a 6 mm one in the same ER11 chuck, so the holder steps by series rather than growing with the
 * tool: a holder scaled to the cutter is a toy on a small one and fills the view on a big one, and
 * it would change size between two actions that are held the same way.
 */
const ER_NUTS: ReadonlyArray<{ maxShank: number; diameter: number; length: number }> = [
  { maxShank: 7, diameter: 19, length: 11.5 }, // ER11
  { maxShank: 10, diameter: 28, length: 17.5 }, // ER16
  { maxShank: 13, diameter: 35, length: 19.5 }, // ER20
  { maxShank: 16, diameter: 42, length: 20 }, // ER25
  { maxShank: 20, diameter: 50, length: 22.5 }, // ER32
  { maxShank: 26, diameter: 63, length: 25.5 }, // ER40
]

/** The body behind the nut, as a share of the nut's diameter: narrower, so the nut reads as one. */
const BODY_OF_NUT = 0.9

/**
 * The nut a shank of this diameter is held by: the smallest series whose range reaches it. Past the
 * largest, the largest's nut length, and its wall around the shank.
 */
const nutFor = (shank: number): { diameter: number; length: number } => {
  const fits = ER_NUTS.find((nut) => shank <= nut.maxShank)
  if (fits) {
    return fits
  }
  const largest = ER_NUTS[ER_NUTS.length - 1]!
  return { diameter: shank + largest.diameter - largest.maxShank, length: largest.length }
}

/**
 * A stand-in holder for a shank of this diameter, in the drawing package's parametric shape.
 *
 * For a tool whose plan states no holder for it, this is the ER collet chuck that would grip
 * the shank: its nut from the stickout
 * up, then a stub of body about as long, and nothing past that. No flange: with no holder named
 * there is no taper to draw one for, and it would only put a wide disc where it hides the part. It
 * goes through the same parametric generator a vendor's holder would, which draws no flange when
 * none is stated, so the simulator and any future 2D holder cannot disagree about what one is.
 */
export const placeholderHolder = (shank: number): Holder => {
  const nut = nutFor(shank)
  return parametricHolder({
    noseDiameter: nut.diameter,
    noseLength: nut.length,
    bodyDiameter: nut.diameter * BODY_OF_NUT,
    bodyLength: nut.length,
    projection: null,
    flangeDiameter: null,
    gaugeLength: null,
  })
}

const samePoint = (a: ProfilePoint, b: ProfilePoint): boolean =>
  Math.abs(a.r - b.r) <= EPSILON && Math.abs(a.z - b.z) <= EPSILON

/**
 * The tool as the simulator stands it on the path, tip at z = 0: the cutter from the kernel's
 * own numbers, always. Above it, where the plan states the tool's assembly with a holder, that
 * holder's own layers with their nose at the assembly's stickout, on the shaft the assembly states;
 * otherwise a shank to the kernel's stickout at the cutting diameter, and a generic holder that is
 * nobody's real one.
 *
 * Each section is one of the outline's segments, so it keeps its `part` for colouring. It starts
 * where the one below it ended — a step in radius is then a face of the solid rather than a gap in
 * it — and the last is closed back to the axis. Together they are one closed profile from the tip
 * up, which is what makes the lathed sections a solid.
 *
 * Empty for a tool with no diameter or no flutes, which has nothing to turn.
 */
export const toolSolid = (tool: SyntheticTool): ReadonlyArray<SolidSection> => {
  const { diameter, fluteLength } = tool
  if (!(diameter > 0) || !(fluteLength > 0)) {
    return []
  }
  // The kernel's own stickout. A plan from before tp-kernel 0.14 has none, and a diameter of shank
  // above the flutes stands in for it. Never inside the flutes: nothing grips a cutting edge.
  const stated =
    tool.stickout !== undefined && Number.isFinite(tool.stickout)
      ? tool.stickout
      : fluteLength + diameter
  // A plan that states the tool's assembly with a holder of some extent (`realHolder`) stands it in
  // that holder, its nose at the assembly's stickout — tip to holder face, which is where the
  // drawing package seats a holder's nose layer — on the shaft (and any extension) the assembly
  // states. The cutter below stays the summary's, so the cut is the one planned. Otherwise a
  // stand-in holder at the kernel's stickout.
  const realOne = realHolder(tool.assembly)
  const real = realOne && tool.assembly ? tool.assembly : null
  const stickout = Math.max(real ? real.stickout : stated, fluteLength)
  const holder = realOne ?? placeholderHolder(diameter)
  const shaft = real?.tool.shaft ?? []
  // The kernel reports no shank diameter, so where nothing states the shaft the shank is taken to
  // be the cutting diameter — a display assumption, not a claim about the tool.
  const outlineOf = (cutter: CuttingTool) =>
    assemblyOutline({
      tool:
        shaft.length > 0
          ? { ...cutter, shaft: reaching(shaft, stickout - dimensionsOf(cutter).fluteLength) }
          : shanked(cutter, diameter, stickout),
      holder,
      collet: null,
      stickout,
      extension: real?.extension,
      extensionProtrusion: real?.extensionProtrusion,
    })
  // A kind with no silhouette, or numbers its generator refuses — a point angle it cannot cone —
  // is drawn as the envelope, rather than leaving the path with no tool on it.
  const drawn = toDrawnTool(tool)
  const outline = (drawn === null ? null : outlineOf(drawn)) ?? outlineOf(envelopeOf(tool))
  if (!outline) {
    return []
  }

  const sections: Array<Building> = []
  let end: ProfilePoint | null = null
  for (const segment of outline.segments) {
    const [first] = segment.points
    // Nothing to turn in a segment of no extent: the generator bridging a gap of mere rounding.
    if (!first || segment.points.every((point) => samePoint(point, first))) {
      continue
    }
    const profile = segment.points.map(({ r, z }) => ({ r, z }))
    if (end && !samePoint(end, first)) {
      profile.unshift(end)
    }
    sections.push({
      part: segment.part,
      profile,
      placeholder: real === null && HOLDER_PARTS.has(segment.part),
    })
    end = profile[profile.length - 1]!
  }
  const top = sections.at(-1)
  if (top && end && end.r > EPSILON) {
    top.profile.push({ r: 0, z: end.z })
  }
  return sections
}

/**
 * The profile with every sharp corner doubled, ready for a lathe.
 *
 * A lathe gives each point one normal, the average of the faces on either side of it, which rounds
 * a square shoulder into a smudge. Doubling the point gives each face its own copy and its own
 * normal, while a curve's gentle turns stay shared and smooth.
 */
export const creased = (
  profile: ReadonlyArray<ProfilePoint>,
  /** How far a profile may turn at a point, degrees, and still be one surface. */
  degrees = 30,
): Array<ProfilePoint> => {
  const smooth = Math.cos((degrees * Math.PI) / 180)
  const out: Array<ProfilePoint> = []
  profile.forEach((point, i) => {
    out.push(point)
    const before = profile[i - 1]
    const after = profile[i + 1]
    if (!before || !after) {
      return
    }
    const inR = point.r - before.r
    const inZ = point.z - before.z
    const outR = after.r - point.r
    const outZ = after.z - point.z
    const lengths = Math.hypot(inR, inZ) * Math.hypot(outR, outZ)
    if (lengths > 0 && (inR * outR + inZ * outZ) / lengths < smooth) {
      out.push(point)
    }
  })
  return out
}
