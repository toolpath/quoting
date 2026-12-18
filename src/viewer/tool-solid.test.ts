import { describe, expect, it } from 'vitest'
import type { SyntheticTool } from '../estimate/adapter'
import { KERNEL_TOOL_KINDS, type RotatingToolAssembly } from '@toolpath/tool-support'
import { isDrawnKind } from '../estimate/tool-drawing-input'
import { creased, placeholderHolder, toolSolid, type SolidSection } from './tool-solid'

const tool = (over: Partial<SyntheticTool> & Pick<SyntheticTool, 'kind'>): SyntheticTool => ({
  name: 'T',
  key: 'k',
  diameter: 6,
  fluteLength: 20,
  stickout: 30,
  ...over,
})

/** The sections as one profile: each starts where the last ended, so that point is taken once. */
const joined = (sections: ReadonlyArray<SolidSection>) =>
  sections.flatMap((section, i) => (i === 0 ? section.profile : section.profile.slice(1)))

const highest = (section: SolidSection): number => Math.max(...section.profile.map(({ z }) => z))
const lowest = (section: SolidSection): number => Math.min(...section.profile.map(({ z }) => z))

describe('toolSolid', () => {
  it.each(KERNEL_TOOL_KINDS.filter(isDrawnKind))(
    'turns a %s into one closed profile rising from the tip',
    (kind) => {
      // Every optional number a generator might read, so each kind draws its own tip.
      const sections = toolSolid(tool({ kind, cornerRadius: 1, tipAngleDeg: 118 }))
      expect(sections.length).toBeGreaterThan(0)

      sections.forEach((section, i) => {
        if (i > 0) {
          expect(section.profile[0]).toEqual(sections[i - 1]!.profile.at(-1))
        }
      })
      const profile = joined(sections)
      expect(profile[0]).toEqual({ r: 0, z: 0 })
      expect(profile.at(-1)?.r).toBe(0)
      expect(profile.every((point, i) => i === 0 || point.z >= profile[i - 1]!.z)).toBe(true)
      expect(profile.every(({ r }) => r >= 0)).toBe(true)
    },
  )

  it('stands the shank up to the stickout, at the cutting diameter', () => {
    const shank = toolSolid(tool({ kind: 'FlatEndmill', stickout: 42 })).find(
      (section) => section.part === 'shank',
    )
    expect(shank && highest(shank)).toBe(42)
    expect(shank?.profile.every(({ r }) => r === 3)).toBe(true)
  })

  it('stands a tool from a plan without a stickout out by its flutes and a diameter', () => {
    const { stickout: _stickout, ...noStickout } = tool({ kind: 'FlatEndmill' })
    const shank = toolSolid(noStickout).find((section) => section.part === 'shank')
    expect(shank && highest(shank)).toBe(26)
  })

  it('never stands a tool out by less than its flutes', () => {
    const sections = toolSolid(tool({ kind: 'FlatEndmill', stickout: 5 }))
    const holder = sections.filter((section) => section.placeholder)
    expect(Math.min(...holder.map(lowest))).toBe(20)
  })

  it('draws a kind with no generator as its cutting envelope', () => {
    const sections = toolSolid(tool({ kind: 'ThreadMill', threadPitch: 1 }))
    const tip = sections.find((section) => section.part === 'tip')
    const flutes = sections.find((section) => section.part === 'flutes')
    // Flat across the bottom at the cutting radius, then straight up the flute length.
    expect(tip?.profile).toEqual([
      { r: 0, z: 0 },
      { r: 3, z: 0 },
    ])
    expect(flutes?.profile).toEqual([
      { r: 3, z: 0 },
      { r: 3, z: 20 },
    ])
  })

  it('draws a point angle it cannot cone as the envelope, rather than nothing', () => {
    const sections = toolSolid(tool({ kind: 'DrillBit', tipAngleDeg: 0 }))
    expect(sections.find((section) => section.part === 'tip')?.profile).toEqual([
      { r: 0, z: 0 },
      { r: 3, z: 0 },
    ])
  })

  it('rounds a ball end mill’s tip up to its radius', () => {
    const tip = toolSolid(tool({ kind: 'BallEndmill' })).find((section) => section.part === 'tip')
    expect(tip?.profile[0]).toEqual({ r: 0, z: 0 })
    expect(tip?.profile.at(-1)).toEqual({ r: 3, z: 3 })
  })

  it('flags the holder as a placeholder and stands it above the stickout', () => {
    const sections = toolSolid(tool({ kind: 'FlatEndmill', stickout: 30 }))
    const holder = sections.filter((section) => section.placeholder)
    expect(holder.map((section) => section.part)).toEqual(['nose', 'body'])
    expect(Math.min(...holder.map(lowest))).toBe(30)
    // Everything below it is the tool, and none of that is flagged.
    const tool_ = sections.filter((section) => !section.placeholder)
    expect(tool_.map((section) => section.part)).toEqual(['tip', 'flutes', 'shank'])
    expect(Math.max(...tool_.map(highest))).toBe(30)
  })

  it('stands a holder two nut lengths tall on the stickout, closed with no flange', () => {
    // A 5/8" end mill sits in an ER25: a Ø42 nut 20 mm long, and a body as long again.
    const sections = toolSolid(
      tool({ kind: 'FlatEndmill', diameter: 15.875, fluteLength: 30, stickout: 50 }),
    )
    const holder = sections.filter((section) => section.placeholder)
    expect(holder.map((section) => section.part)).toEqual(['nose', 'body'])
    expect(Math.max(...holder.map(highest))).toBeCloseTo(50 + 2 * 20, 9)
    expect(Math.max(...holder.flatMap((section) => section.profile.map(({ r }) => r)))).toBe(21)
    // Every section is something to turn: none is a point or a flat seam of no extent.
    for (const { profile } of sections) {
      expect(profile.some(({ r, z }) => r !== profile[0]!.r || z !== profile[0]!.z)).toBe(true)
    }
  })

  it('draws nothing for a tool with no diameter', () => {
    expect(toolSolid(tool({ kind: 'FlatEndmill', diameter: 0 }))).toEqual([])
  })

  describe('a tool whose plan states its assembly', () => {
    /** The library's own statement of the tool: a necked shaft, in a CAT40 holder with a gauge line. */
    const ASSEMBLY: RotatingToolAssembly = {
      tool: {
        type: 'solid',
        kind: 'FlatEndmill',
        name: 'Shop 1/4"',
        diameter: 6.35,
        fluteLength: 19,
        shaft: [
          { thickness: 5, bottomDiameter: 5, topDiameter: 5 },
          { thickness: 40, bottomDiameter: 8, topDiameter: 8 },
        ],
      },
      holder: {
        name: 'CAT40 end mill holder',
        layers: [
          { thickness: 10, bottomDiameter: 20, topDiameter: 24 },
          { thickness: 30, bottomDiameter: 40, topDiameter: 40 },
          { thickness: 15, bottomDiameter: 63, topDiameter: 63 },
        ],
        gaugeLength: 40,
      },
      collet: null,
      stickout: 32,
      number: 9,
    }
    const planned = tool({ kind: 'FlatEndmill', stickout: 30 })
    /** What the simulator stood a planned Ø6 × 20 end mill out of by 30 before plans stated assemblies. */
    const TODAY: ReadonlyArray<SolidSection> = [
      {
        part: 'tip',
        profile: [
          { r: 0, z: 0 },
          { r: 3, z: 0 },
        ],
        placeholder: false,
      },
      {
        part: 'flutes',
        profile: [
          { r: 3, z: 0 },
          { r: 3, z: 20 },
        ],
        placeholder: false,
      },
      {
        part: 'shank',
        profile: [
          { r: 3, z: 20 },
          { r: 3, z: 30 },
        ],
        placeholder: false,
      },
      {
        part: 'nose',
        profile: [
          { r: 3, z: 30 },
          { r: 9.5, z: 30 },
          { r: 9.5, z: 41.5 },
        ],
        placeholder: true,
      },
      {
        part: 'body',
        profile: [
          { r: 9.5, z: 41.5 },
          { r: 8.55, z: 41.5 },
          { r: 8.55, z: 53 },
          { r: 0, z: 53 },
        ],
        placeholder: true,
      },
    ]

    it('stands it in its holder’s own layers, their nose at its stickout, on its own shaft', () => {
      expect(toolSolid({ ...planned, assembly: ASSEMBLY })).toEqual([
        // The cutter is the planned one, whatever the library says of it.
        TODAY[0],
        TODAY[1],
        // The shaft stated, from the top of the planned flutes, up into the holder.
        {
          part: 'neck',
          profile: [
            { r: 3, z: 20 },
            { r: 2.5, z: 20 },
            { r: 2.5, z: 25 },
          ],
          placeholder: false,
        },
        {
          part: 'shank',
          profile: [
            { r: 2.5, z: 25 },
            { r: 4, z: 25 },
            { r: 4, z: 32 },
          ],
          placeholder: false,
        },
        // The holder is real, not a stand-in: its nose at 32, the spindle side of its gauge line
        // the flange.
        {
          part: 'nose',
          profile: [
            { r: 4, z: 32 },
            { r: 10, z: 32 },
            { r: 12, z: 42 },
          ],
          placeholder: false,
        },
        {
          part: 'body',
          profile: [
            { r: 12, z: 42 },
            { r: 20, z: 42 },
            { r: 20, z: 72 },
            { r: 31.5, z: 72 },
          ],
          placeholder: false,
        },
        {
          part: 'flange',
          profile: [
            { r: 31.5, z: 72 },
            { r: 31.5, z: 87 },
            { r: 0, z: 87 },
          ],
          placeholder: false,
        },
      ])
    })

    it('stands it on the shaft it would have where the assembly states none', () => {
      const { shaft: _, ...bare } = ASSEMBLY.tool
      const shank = toolSolid({ ...planned, assembly: { ...ASSEMBLY, tool: bare } }).find(
        (section) => section.part === 'shank',
      )
      expect(shank?.profile).toEqual([
        { r: 3, z: 20 },
        { r: 3, z: 32 },
      ])
    })

    it('never stands it out by less than its planned flutes', () => {
      const sections = toolSolid({ ...planned, assembly: { ...ASSEMBLY, stickout: 5 } })
      expect(sections.find((section) => section.part === 'nose')?.profile[0]?.z).toBe(20)
    })

    it('is today’s stand-in where the assembly states no holder, or one of no shape', () => {
      expect(toolSolid(planned)).toEqual(TODAY)
      expect(toolSolid({ ...planned, assembly: { ...ASSEMBLY, holder: null } })).toEqual(TODAY)
      expect(
        toolSolid({
          ...planned,
          assembly: { ...ASSEMBLY, holder: { ...ASSEMBLY.holder!, layers: [] } },
        }),
      ).toEqual(TODAY)
      // Layers of no thickness are a holder of no extent: no holder.
      expect(
        toolSolid({
          ...planned,
          assembly: {
            ...ASSEMBLY,
            holder: {
              ...ASSEMBLY.holder!,
              layers: [{ thickness: 0, bottomDiameter: 20, topDiameter: 24 }],
            },
          },
        }),
      ).toEqual(TODAY)
    })

    it('carries a shaft that stops short of the nose on up to it, straight, not as a cone', () => {
      // 5 + 5 above flutes of 20 is 30: 2 mm short of the nose at 32.
      const short = {
        ...ASSEMBLY,
        tool: {
          ...ASSEMBLY.tool,
          shaft: [
            { thickness: 5, bottomDiameter: 5, topDiameter: 5 },
            { thickness: 5, bottomDiameter: 8, topDiameter: 8 },
          ],
        },
      }
      const sections = toolSolid({ ...planned, assembly: short })
      // Straight on at Ø8 from where the stated shaft ends, at 30, to the nose.
      expect(sections.find((section) => section.part === 'shank')?.profile).toEqual([
        { r: 2.5, z: 25 },
        { r: 4, z: 25 },
        { r: 4, z: 30 },
        { r: 4, z: 32 },
      ])
      // The nose starts where the shank ends: no slope between them.
      expect(sections.find((section) => section.part === 'nose')?.profile.slice(0, 2)).toEqual([
        { r: 4, z: 32 },
        { r: 10, z: 32 },
      ])
    })
  })
})

describe('placeholderHolder', () => {
  /** Each series' nut as the stand-in draws it: diameter and length, mm. */
  const nut = (diameter: number, length: number) => ({
    layers: [expect.objectContaining({ thickness: length, bottomDiameter: diameter })],
  })
  const ER11 = nut(19, 11.5)
  const ER16 = nut(28, 17.5)
  const ER25 = nut(42, 20)
  const ER40 = nut(63, 25.5)
  /** The holder's first layer — its nut — as `toMatchObject` reads it, the body layer after it unasked. */
  const nose = (shank: number) => ({ layers: placeholderHolder(shank).layers.slice(0, 1) })

  it('holds a shank in the smallest ER series that grips it', () => {
    expect(nose(7)).toMatchObject(ER11)
    expect(nose(7.01)).toMatchObject(ER16)
    expect(nose(16)).toMatchObject(ER25)
    expect(nose(26)).toMatchObject(ER40)
  })

  it('keeps the largest series’ nut length and wall for a shank past all of them', () => {
    expect(nose(30)).toMatchObject(nut(67, 25.5))
  })

  it('gives every shank in one series the same holder', () => {
    // The small tools on one part, 0.8 mm to 4.9 mm, all sit in the same ER11 chuck.
    const holder = placeholderHolder(0.8)
    for (const shank of [2.4, 3.2, 4.9, 7]) {
      expect(placeholderHolder(shank)).toEqual(holder)
    }
  })

  it('is a nut and a slightly narrower body as long again, with no flange or collet', () => {
    const holder = placeholderHolder(15.9)
    expect(holder.layers).toHaveLength(2)
    expect(nose(15.9)).toMatchObject(ER25)
    expect(holder.layers[1]?.thickness).toBe(20)
    expect(holder.layers[1]?.bottomDiameter).toBeCloseTo(0.9 * 42, 9)
    expect(holder.gaugeLength).toBeNull()
    expect(holder).not.toHaveProperty('colletSeries')
    expect(holder).not.toHaveProperty('colletProtrusion')
  })
})

describe('creased', () => {
  it('doubles a square corner so each face shades on its own', () => {
    const corner = { r: 3, z: 0 }
    expect(creased([{ r: 0, z: 0 }, corner, { r: 3, z: 10 }])).toEqual([
      { r: 0, z: 0 },
      corner,
      corner,
      { r: 3, z: 10 },
    ])
  })

  it('leaves a gentle curve shared', () => {
    const arc = Array.from({ length: 7 }, (_, i) => {
      const angle = ((-90 + i * 15) * Math.PI) / 180
      return { r: 3 * Math.cos(angle), z: 3 + 3 * Math.sin(angle) }
    })
    expect(creased(arc)).toHaveLength(arc.length)
  })
})
