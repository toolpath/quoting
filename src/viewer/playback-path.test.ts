import { afterEach, describe, expect, it, vi } from 'vitest'
import { preparePlaybackPath, type PlaybackPalette } from './playback-path'
import { toolpathTimeline } from './toolpath-timeline'
import type * as RemovalWorkModule from './removal/work'

const tasks = vi.hoisted(() => ({ yield: vi.fn(async () => {}) }))
vi.mock('./removal/work', async (original) => ({
  ...(await original<typeof RemovalWorkModule>()),
  yieldTask: tasks.yield,
}))
const palette: PlaybackPalette = [
  { r: 0.2, g: 0.3, b: 0.4 },
  { r: 0.5, g: 0.6, b: 0.7 },
  { r: 0.8, g: 0.9, b: 1 },
]
const path = {
  points: [0, 0, 0, 1, 0, 0, 1, 0, 0, 3, 0, 0, 3, 0, 0, 6, 0, 0],
  sections: [
    { start: 0, end: 2, kind: 'Cutting' },
    { start: 2, end: 4, kind: 'LeadIn' },
    { start: 4, end: 6, kind: 'RapidMove' },
  ],
}
afterEach(() => {
  vi.restoreAllMocks()
  tasks.yield.mockReset().mockResolvedValue(undefined)
})
describe('cooperative playback path preparation', () => {
  it('does not walk or allocate the path before yielding the first task', async () => {
    const inspected = vi.fn()
    let release!: () => void
    tasks.yield.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)))
    const preparing = preparePlaybackPath(
      {
        get points() {
          inspected()
          return path.points
        },
        get sections() {
          inspected()
          return path.sections
        },
      },
      6,
      palette,
      new AbortController().signal,
    )
    expect(inspected).not.toHaveBeenCalled()
    release()
    await preparing
    expect(inspected).toHaveBeenCalled()
  })
  it('preserves exact timing, part coordinates, and both endpoint colours per move', async () => {
    const prepared = await preparePlaybackPath(path, 6, palette, new AbortController().signal)
    expect(prepared.timeline).toEqual(toolpathTimeline(path, 6))
    expect(prepared.colours).toEqual(
      Float32Array.from(palette.flatMap(({ r, g, b }) => [r, g, b, r, g, b])),
    )
  })
  it('yields throughout a 400,000-move timeline and colour build', async () => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 0.6))
    const count = 400_000
    const prepared = await preparePlaybackPath(
      {
        points: Array.from({ length: (count + 1) * 3 }, (_, i) => (i % 3 !== 0 ? 0 : i / 300)),
        sections: [{ start: 0, end: count + 1, kind: 'Cutting' }],
      },
      10,
      palette,
      new AbortController().signal,
    )
    expect(tasks.yield.mock.calls.length).toBeGreaterThan(count / 1024)
    expect(prepared.timeline.ends).toHaveLength(count)
    expect(prepared.timeline.ends.at(-1)).toBe(10)
    expect(prepared.colours).toHaveLength(count * 6)
  })
  it('also yields for section metadata when all sections have no moves', async () => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 0.6))
    const prepared = await preparePlaybackPath(
      {
        points: [0, 0, 0],
        sections: Array.from({ length: 10_000 }, () => ({ start: 0, end: 1, kind: 'Cutting' })),
      },
      10,
      palette,
      new AbortController().signal,
    )
    expect(tasks.yield.mock.calls.length).toBeGreaterThan(20)
    expect(prepared.timeline.moves).toHaveLength(0)
    expect(prepared.colours).toHaveLength(0)
  })
  it('cancels before preparation and at timeline yield points without changing the source', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(preparePlaybackPath(path, 6, palette, controller.signal)).rejects.toThrow(
      'This operation was aborted',
    )
    expect(tasks.yield).not.toHaveBeenCalled()
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 0.6))
    const during = new AbortController()
    tasks.yield
      .mockImplementationOnce(async () => {})
      .mockImplementationOnce(async () => during.abort())
    const source = structuredClone(path)
    await expect(preparePlaybackPath(path, 6, palette, during.signal)).rejects.toThrow(
      'This operation was aborted',
    )
    expect(path).toEqual(source)
    expect(tasks.yield).toHaveBeenCalledTimes(2)
  })
  it('cancels during colour preparation, not just during the timeline', async () => {
    let time = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (time += 0.6))
    const controller = new AbortController()
    let coloured = 0
    const colours = palette.map((colour) => ({
      ...colour,
      get r() {
        coloured++
        return colour.r
      },
    }))
    tasks.yield.mockImplementation(async () => {
      if (coloured !== 0) {
        controller.abort()
      }
    })
    await expect(preparePlaybackPath(path, 6, colours, controller.signal)).rejects.toThrow(
      'This operation was aborted',
    )
    expect(coloured).toBe(1)
  })
})
