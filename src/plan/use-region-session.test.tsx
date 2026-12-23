import type { PlanRules } from '@toolpath/plan'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SessionHeld, SessionWorld } from './region-session'
import { useRegionSession } from './use-region-session'
import { NO_DEFAULTS } from './part-rules'
import { threeAxisSetup } from './draft-test-support'

const world: SessionWorld = {
  readings: [],
  folders: [],
  ignored: [],
  directionName: () => '+Z',
  trimmed: [],
}
const rulesOf = (preparationId: string): PlanRules => ({
  regionsOf: () => [],
  kernel: 'k1',
  preparationId,
  defaults: NO_DEFAULTS,
})
const propsOf = (preparationId: string) => ({
  world,
  draft: null,
  rules: rulesOf(preparationId),
  at: { kind: 'tray', tray: 'ignore' } as const,
  noprep: false,
  editPlan: vi.fn(() => null),
  refuse: vi.fn(),
  onSelect: vi.fn(),
})

describe('useRegionSession', () => {
  it('lets a selection go when a new analysis lands, so Confirm never sends its old regions (D-44)', () => {
    const { result, rerender } = renderHook((props) => useRegionSession(props), {
      initialProps: propsOf('p1'),
    })
    act(() => result.current.click(3, false, null))
    expect(result.current.selection).toEqual([3])
    rerender(propsOf('p1'))
    expect(result.current.selection).toEqual([3])
    const next = propsOf('p2')
    rerender(next)
    expect(result.current.selection).toEqual([])
    act(() => {
      result.current.confirm()
    })
    expect(next.editPlan).not.toHaveBeenCalled()
  })

  /** Folder 1, from +Z, holding one custom feature on `regions`. */
  const holding = (regions: Array<number>): SessionWorld => ({
    ...world,
    folders: [
      {
        id: 'f1',
        name: 'Folder 1',
        direction: { x: 0, y: 0, z: 1 },
        tools: true,
        held: [{ key: 'custom:f1:0', ref: { custom: 0 }, regions, type: null, label: 'Custom' }],
      },
    ],
  })
  const inFolder = (w: SessionWorld) => ({
    ...propsOf('p1'),
    world: w,
    at: { kind: 'folder', id: 'f1' } as const,
  })

  it('takes no stale feature staged in Adopt on into Create/Edit: its regions name other faces now (D-73, D-44)', () => {
    const up = { x: 0, y: 0, z: 1 }
    const stale = holding([3, 4])
    stale.folders[0]!.held[0]!.stale = true
    const props = inFolder({
      ...stale,
      readings: [
        { key: 'pocket', regions: [3, 4], direction: up, type: 'pocket', label: 'Pocket' },
      ],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(3, false, null))
    expect(result.current.adopt.map((item) => item.op)).toEqual(['remove'])
    act(() => result.current.setMode('create'))
    expect(result.current.mode).toBe('adopt')
    expect(result.current.nudging).toBe(true)
    expect(result.current.selection).toEqual([])
    expect(result.current.adopt.map((item) => item.op)).toEqual(['remove'])
  })

  it('takes one feature on into Create/Edit with no nudge or pop-up left from Adopt (D-73)', () => {
    const up = { x: 0, y: 0, z: 1 }
    // Face 3 is read as a hole and, with 4, a pocket: a click there asks which. Face 5 is a wall.
    const props = inFolder({
      ...world,
      readings: [
        { key: 'hole', regions: [3], direction: up, type: 'hole', label: 'Hole' },
        { key: 'pocket', regions: [3, 4], direction: up, type: 'pocket', label: 'Pocket' },
        { key: 'wall', regions: [5], direction: up, type: 'wall', label: 'Wall' },
      ],
      folders: [{ id: 'f1', name: 'Folder 1', direction: up, tools: true, held: [] }],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(5, false, null))
    expect(result.current.adopt.map((item) => item.label)).toEqual(['Wall'])
    // A nudge still showing, and the pop-up open.
    act(() => {
      result.current.hold()
    })
    act(() => result.current.click(3, false, { x: 0, y: 0 }))
    expect(result.current.choice).not.toBeNull()
    act(() => result.current.setMode('create'))
    expect(result.current.mode).toBe('create')
    expect(result.current.selection).toEqual([5])
    expect(result.current.nudging).toBe(false)
    expect(result.current.choice).toBeNull()
    expect(result.current.adopt).toEqual([])
  })

  it.each([
    ['Discard', (session: ReturnType<typeof useRegionSession>) => session.cancelEdit()],
    ['Save', (session: ReturnType<typeof useRegionSession>) => session.confirm()],
  ])('stays in Create/Edit once %s ends an edit Adopt carried in (D-73)', (_, end) => {
    const up = { x: 0, y: 0, z: 1 }
    const props = inFolder({
      ...holding([3, 4]),
      readings: [
        { key: 'pocket', regions: [3, 4], direction: up, type: 'pocket', label: 'Pocket' },
      ],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(3, false, null))
    expect(result.current.adopt.map((item) => item.op)).toEqual(['remove'])
    act(() => result.current.setMode('create'))
    expect(result.current.editing).not.toBeNull()
    act(() => end(result.current))
    expect(result.current.editing).toBeNull()
    expect(result.current.mode).toBe('create')
  })

  it('reads as Create/Edit while editing, though a pencil opened it in Adopt; Adopt waits (D-73)', () => {
    const { result } = renderHook(() => useRegionSession(inFolder(holding([3, 4]))))
    const held = holding([3, 4]).folders[0]!.held[0]!
    act(() => result.current.startEdit('f1', held, 'f1'))
    expect(result.current.mode).toBe('create')
    act(() => result.current.setMode('adopt'))
    expect(result.current.nudging).toBe(true)
    expect(result.current.editing).not.toBeNull()
    // The edit over, Selection Mode is the one chosen: Adopt, as before the pencil (D-73).
    act(() => result.current.cancelEdit())
    expect(result.current.editing).toBeNull()
    expect(result.current.mode).toBe('adopt')
  })

  it('lets go of what was lit as Selection Mode changes (D-73)', () => {
    const { result } = renderHook(() => useRegionSession(inFolder(holding([3, 4]))))
    act(() => result.current.setLit([3, 4]))
    expect(result.current.lit).toEqual([3, 4])
    act(() => result.current.setMode('create'))
    expect(result.current.mode).toBe('create')
    expect(result.current.lit).toEqual([])
  })

  it('says a region the folder’s direction can’t reach is not accessible, and takes nothing (D-70)', () => {
    const up = { x: 0, y: 0, z: 1 }
    const reading = { regions: [3], direction: up, type: 'hole', label: 'Hole' }
    const props = inFolder({
      ...holding([3]),
      readings: [{ key: 'hole', ...reading }],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(7, false, null))
    expect(props.refuse).toHaveBeenCalledWith('Not accessible from this direction.')
    expect(result.current.adopt).toEqual([])
    expect(result.current.selection).toEqual([])
  })

  it('takes a face of the feature being edited back in, though the direction can’t reach it (D-72)', () => {
    const up = { x: 0, y: 0, z: 1 }
    // Folder 2, facing the same way, holds a custom feature over the hole (3) and face 7, which
    // nothing reads from +Z.
    const props = inFolder({
      ...world,
      readings: [{ key: 'hole', regions: [3], direction: up, type: 'hole', label: 'Hole' }],
      folders: [
        { id: 'f1', name: 'Folder 1', direction: up, tools: true, held: [] },
        {
          id: 'f2',
          name: 'Folder 2',
          direction: up,
          tools: true,
          held: [
            { key: 'custom:f2:0', ref: { custom: 0 }, regions: [3, 7], type: null, label: 'C' },
          ],
        },
      ],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.setMode('create'))
    act(() => result.current.click(3, false, null))
    expect(result.current.editing?.regions).toEqual([3, 7])
    act(() => result.current.click(7, false, null))
    expect(result.current.selection).toEqual([3])
    act(() => result.current.click(7, false, null))
    expect(props.refuse).not.toHaveBeenCalled()
    expect([...result.current.selection].sort((a, b) => a - b)).toEqual([3, 7])
  })

  it('lets staged work go when the feature its ref names is no longer the one it was (D-44)', () => {
    const { result, rerender } = renderHook((props) => useRegionSession(props), {
      initialProps: inFolder(holding([3])),
    })
    const held = holding([3]).folders[0]!.held[0] as SessionHeld
    act(() => result.current.startEdit('f1', held, 'f1'))
    expect(result.current.editing?.regions).toEqual([3])
    rerender(inFolder(holding([3])))
    expect(result.current.editing).not.toBeNull()
    // The draft taken from the server: `{ custom: 0 }` is another feature now.
    rerender(inFolder(holding([5])))
    expect(result.current.editing).toBeNull()
    expect(result.current.selection).toEqual([])
    // Adopt's removal by ref, the same.
    act(() => result.current.click(5, false, null))
    expect(result.current.adopt.map((item) => item.op)).toEqual(['remove'])
    rerender(inFolder(holding([7])))
    expect(result.current.adopt).toEqual([])
  })

  it('lists no overlaps for a part analyzed before region plans: it has no On overlap (D-39)', () => {
    const up = { x: 0, y: 0, z: 1 }
    const down = { x: 0, y: 0, z: -1 }
    // Folder 1 faces +Z, holding nothing; Folder 2 faces −Z and holds the hole read from there.
    const hole = (key: string, direction: typeof up) => ({
      key,
      regions: [1, 2],
      direction,
      type: 'hole',
      label: 'Hole',
    })
    const w: SessionWorld = {
      ...world,
      readings: [hole('holeUp', up), hole('holeDown', down)],
      folders: [
        { id: 'f1', name: 'Folder 1', direction: up, tools: true, held: [] },
        {
          id: 'f2',
          name: 'Folder 2',
          direction: down,
          tools: true,
          held: [{ ...hole('holeDown', down), ref: { tag: 'holeDown' } }],
        },
      ],
    }
    const draft = {
      mayAddSetups: false,
      setups: [
        threeAxisSetup('f1', up, [], 'Folder 1'),
        threeAxisSetup('f2', down, ['holeDown'], 'Folder 2'),
      ],
      done: [],
      doneKernel: null,
    }
    const overlapsOf = (noprep: boolean) => {
      const rules: PlanRules = {
        regionsOf: (tag) => w.readings.find((reading) => reading.key === tag)?.regions ?? [],
        kernel: 'k1',
        preparationId: noprep ? null : 'p1',
        defaults: NO_DEFAULTS,
      }
      const { result } = renderHook(() =>
        useRegionSession({ ...inFolder(w), draft, rules, noprep }),
      )
      act(() => result.current.click(1, false, null))
      expect(result.current.adopt.map((item) => item.label)).toEqual(['Hole'])
      return result.current.overlaps.map(
        (line) => `${line.feature} (${line.folder}) › ${line.added}`,
      )
    }
    expect(overlapsOf(false)).toEqual(['Hole (Folder 2) › Hole'])
    expect(overlapsOf(true)).toEqual([])
  })

  it('tries the staged action on the draft once per change, not on every render', () => {
    const draft = { setups: [], mayAddSetups: false, done: [], doneKernel: null }
    const props = { ...propsOf('p1'), draft }
    const { result, rerender } = renderHook((each) => useRegionSession(each), {
      initialProps: props,
    })
    act(() => result.current.click(3, false, null))
    const { effects, overlaps } = result.current
    rerender(props)
    expect(result.current.effects).toBe(effects)
    expect(result.current.overlaps).toBe(overlaps)
    // Another region staged is another action to try.
    act(() => result.current.click(4, false, null))
    expect(result.current.effects).not.toBe(effects)
  })

  it('keeps what is staged, and says why, where Confirm’s edit is refused', () => {
    const props = { ...propsOf('p1'), editPlan: vi.fn(() => ({ refused: 'That folder is gone.' })) }
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(3, false, null))
    act(() => {
      result.current.confirm()
    })
    expect(props.editPlan).toHaveBeenCalledWith({
      kind: 'ignoreRegions',
      ignore: [3],
      unignore: [],
    })
    expect(props.refuse).toHaveBeenCalledWith('That folder is gone.')
    expect(result.current.selection).toEqual([3])
  })

  it('keeps a group’s edit open, the hole staged out with it, where Take holes out is refused (D-87)', () => {
    const onTakeHolesOut = vi.fn(() => false)
    const { result } = renderHook(() => useRegionSession({ ...propsOf('p1'), onTakeHolesOut }))
    const holes = [
      { tag: 'h1', regions: [7, 8] },
      { tag: 'h2', regions: [9, 10] },
    ]
    act(() => result.current.startGroupEdit({ key: 'h1', name: '2 holes', holes }))
    act(() => result.current.click(10, false, null))
    const staged = result.current.selection
    expect(staged.length).toBeGreaterThan(0)
    let done = true
    act(() => {
      done = result.current.confirm()
    })
    // Not done, which keeps the card open; nothing staged is dropped.
    expect(done).toBe(false)
    expect(onTakeHolesOut).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ key: 'h1' }), [
      holes[1],
    ])
    expect(result.current.group).toMatchObject({ key: 'h1' })
    expect(result.current.selection).toEqual(staged)
  })

  it('puts down what a staging box lit as what it staged goes', () => {
    const { result } = renderHook((props) => useRegionSession(props), {
      initialProps: propsOf('p1'),
    })
    act(() => result.current.click(3, false, null))
    act(() => result.current.setLit([3]))
    act(() => result.current.discard())
    expect(result.current.lit).toEqual([])
  })

  it('takes a staged feature off at a click, with no pop-up, though another reads the face (D-86)', () => {
    const up = { x: 0, y: 0, z: 1 }
    const props = inFolder({
      ...world,
      readings: [
        { key: 'hole', regions: [3], direction: up, type: 'hole', label: 'Hole' },
        { key: 'pocket', regions: [3, 4], direction: up, type: 'pocket', label: 'Pocket' },
      ],
      folders: [{ id: 'f1', name: 'Folder 1', direction: up, tools: true, held: [] }],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(3, false, { x: 0, y: 0 }))
    expect(result.current.choice).not.toBeNull()
    act(() => result.current.choose('pocket'))
    expect(result.current.adopt.map((item) => item.label)).toEqual(['Pocket'])
    act(() => result.current.click(3, false, { x: 0, y: 0 }))
    expect(result.current.choice).toBeNull()
    expect(result.current.adopt).toEqual([])
  })

  it('swallows only the click a press off the pop-up made, not one after an orbit it started', () => {
    const shared: SessionWorld = {
      ...world,
      readings: ['a', 'b'].map((key, i) => ({
        key,
        regions: i === 0 ? [3] : [3, 4],
        direction: { x: 0, y: 0, z: 1 },
        type: 'face',
        label: key,
      })),
    }
    const { result } = renderHook((props) => useRegionSession(props), {
      initialProps: { ...propsOf('p1'), world: shared, at: { kind: 'inspect' } as const },
    })
    const press = { clientX: 100, clientY: 100 }
    act(() => result.current.click(3, false, { x: 100, y: 100 }))
    expect(result.current.choice).not.toBeNull()
    // Pressed off it on the part and let go there: that click does nothing else.
    act(() => result.current.clickOffChoice(press))
    act(() => result.current.click(3, false, { x: 101, y: 100 }))
    expect(result.current.choice).toBeNull()
    // Pressed off it, then an orbit: the next click, elsewhere, asks again.
    act(() => result.current.click(3, false, { x: 100, y: 100 }))
    act(() => result.current.clickOffChoice(press))
    act(() => result.current.click(3, false, { x: 300, y: 200 }))
    expect(result.current.choice).not.toBeNull()
  })

  it('stages a 3+2 setup’s reading of a face along the face’s own direction', () => {
    const up = { x: 0, y: 0, z: 1 }
    const tilted = { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 }
    const props = inFolder({
      ...world,
      readings: [
        { key: 'faceUp', regions: [3], direction: up, type: 'face', label: 'Face' },
        { key: 'faceTilted', regions: [3], direction: tilted, type: 'face', label: 'Face' },
      ],
      folders: [
        {
          id: 'f1',
          name: 'Folder 1',
          direction: up,
          reaches: (direction) => direction.z > 0,
          tools: true,
          held: [],
        },
      ],
    })
    const { result } = renderHook(() => useRegionSession(props))
    act(() => result.current.click(3, false, null, false, tilted))
    expect(result.current.adopt.map((item) => item.key)).toEqual(['faceTilted'])
  })
})
