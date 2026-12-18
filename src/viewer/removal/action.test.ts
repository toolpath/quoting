import { describe, expect, it } from 'vitest'
import { packAction, playbackJob, unpackActionJob, type RemovalAction } from './action'
import { cuttingProfile } from './input'
import { toolSolid } from '../tool-solid'
import { REMOVAL_LIMITS as LIMITS, TIMELINE_MOVE_BYTES } from './limits'

const fixture = (): RemovalAction => ({
  toolpath: {
    points: [0, 0, 0, 10, 0, 0, 10, 0, 0, 10, 10, 0],
    sections: [
      { start: 0, end: 2, kind: 'Cutting' },
      { start: 2, end: 4, kind: 'RapidMove' },
    ],
  },
  tool: { key: 'test', name: 'Test cutter', kind: 'FlatEndmill', diameter: 4, fluteLength: 20 },
  direction: [0, -1, 0],
  total: 10,
})
describe('real-action boundary', () => {
  it('keeps unsupported display envelopes and forming taps out of actual removal playback', () => {
    for (const kind of [
      'ThreadMill',
      'DovetailCutter',
      'CornerRoundingMill',
      'FormingTap',
      'Unknown',
    ]) {
      const data = fixture()
      expect(() => playbackJob({ ...data, tool: { ...data.tool, kind } })).toThrow('supported')
    }
    expect(playbackJob(fixture()).direction).toEqual([0, -1, 0])
  })
  it('keeps part coordinates, fixed setup orientation, and rapid classification', () => {
    const job = playbackJob(fixture())
    expect(Array.from(job.timeline.moves)).toEqual([0, 0, 0, 10, 0, 0, 10, 0, 0, 10, 10, 0])
    expect(Array.from(job.timeline.kinds)).toEqual([0, 2])
    expect(job.direction).toEqual([0, -1, 0])
  })
  it.each([0, -1, 181, NaN, Infinity, undefined])(
    'rejects an invalid or missing pointed cutting angle (%s) on both removal entry points',
    async (tipAngleDeg) => {
      for (const kind of ['DrillBit', 'ChamferEndmill', 'Countersink']) {
        const data = fixture()
        data.tool = { ...data.tool, kind, ...(tipAngleDeg === undefined ? {} : { tipAngleDeg }) }
        expect(() => playbackJob(data)).toThrow('cutting tip angle')
        const packed = await packAction(data, async () => {})
        await expect(unpackActionJob(packed, async () => {})).rejects.toThrow('cutting tip angle')
      }
    },
  )
  it('retains display placeholders without using them to remove material', () => {
    const data = fixture()
    data.tool = { ...data.tool, kind: 'DrillBit', tipAngleDeg: 0 }
    expect(toolSolid(data.tool).find((section) => section.part === 'tip')?.profile).toEqual([
      { r: 0, z: 0 },
      { r: 2, z: 0 },
    ])
    expect(() => cuttingProfile(data.tool)).toThrow('cutting tip angle')
  })
  it('rejects profiles taller than the flutes instead of filtering them into a cylinder', async () => {
    const data = fixture()
    data.tool = { ...data.tool, kind: 'DrillBit', fluteLength: 0.5, tipAngleDeg: 118 }
    expect(() => playbackJob(data)).toThrow('flute length')
    await expect(
      unpackActionJob(await packAction(data, async () => {}), async () => {}),
    ).rejects.toThrow('flute length')
  })
  it.each([-1, 3, NaN, Infinity, undefined])(
    'rejects an invalid radius-endmill corner (%s)',
    async (cornerRadius) => {
      const data = fixture()
      data.tool = {
        ...data.tool,
        kind: 'RadiusEndmill',
        ...(cornerRadius === undefined ? {} : { cornerRadius }),
      }
      expect(() => playbackJob(data)).toThrow('cutting corner radius')
      await expect(
        unpackActionJob(await packAction(data, async () => {}), async () => {}),
      ).rejects.toThrow('cutting corner radius')
    },
  )
  it('keeps supported cutting profiles unchanged and independent of stickout/holders', async () => {
    for (const kind of [
      'FlatEndmill',
      'DrillBit',
      'BallEndmill',
      'RadiusEndmill',
      'KeyseatCutter',
    ]) {
      const data = fixture()
      data.tool = { ...data.tool, kind, tipAngleDeg: 118, cornerRadius: 0.5 }
      const expected = toolSolid(data.tool)
        .filter(({ part }) => part === 'tip' || part === 'flutes')
        .flatMap(({ profile }) => profile)
        .map(({ r, z }) => [r, z])
        .filter(
          (point, i, all) => i === 0 || point[0] !== all[i - 1]![0] || point[1] !== all[i - 1]![1],
        )
      expected.push([0, data.tool.fluteLength])
      const job = await unpackActionJob(await packAction(data, async () => {}), async () => {})
      expect(cuttingProfile(job.tool)).toEqual(expected)
      expect(cuttingProfile({ ...job.tool, stickout: 100 })).toEqual(expected)
    }
  })
  it('plays a kind it does not know as a link, never a cut', async () => {
    const data = fixture()
    data.toolpath.sections[0]!.kind = 'Unknown'
    expect(Array.from(playbackJob(data).timeline.kinds)).toEqual([2, 2])
    const job = await unpackActionJob(await packAction(data, async () => {}), async () => {})
    expect(Array.from(job.timeline.kinds)).toEqual([2, 2])
  })
  it('plays approaches and retracts as links through packing', async () => {
    // Each section after the first starts on a copy of the point before it, as Engine writes them.
    const data = fixture()
    data.toolpath.points = [0, 0, 5, 0, 0, 0, 0, 0, 0, 10, 0, 0, 10, 0, 0, 10, 0, 5]
    data.toolpath.sections = [
      { start: 0, end: 2, kind: 'Approach' },
      { start: 2, end: 4, kind: 'Cutting' },
      { start: 4, end: 6, kind: 'Retract' },
    ]
    const job = await unpackActionJob(await packAction(data, async () => {}), async () => {})
    expect(Array.from(job.timeline.kinds)).toEqual([2, 0, 2])
  })
  it('rejects overlapping ranges that would allocate too many moves', () => {
    const data = fixture()
    data.toolpath.sections = Array.from(
      { length: Math.floor(LIMITS.timelineBytes / TIMELINE_MOVE_BYTES) },
      () => ({
        start: 0,
        end: 4,
        kind: 'Cutting',
      }),
    )
    expect(() => playbackJob(data)).toThrow('16 MiB')
  })
  it('rejects bad ranges, nonfinite points, and missing tools or times', () => {
    const data = fixture()
    data.toolpath.points[0] = NaN
    expect(() => playbackJob(data)).toThrow('Invalid or oversized path points.')
    expect(() => playbackJob({ ...fixture(), total: 0 })).toThrow(
      'Expected { toolpath: { points, sections }, tool',
    )
    // A missing tool fails on reading its kind, before the shape check.
    expect(() => playbackJob({ ...fixture(), tool: null } as unknown as RemovalAction)).toThrow(
      TypeError,
    )
  })
})
