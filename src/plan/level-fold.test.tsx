import { act, renderHook } from '@testing-library/react'
import { PART_ROW } from './tree-rows'
import { describe, expect, it } from 'vitest'
import { featureKey, levelOpen, useLevelFold } from './level-fold'

const pocket = { tag: 'pocket', region: null }
const hole = { tag: 'hole', region: null }

describe('levelOpen', () => {
  const none = { atLevel: null, openOver: null }

  it('left to itself: a folder shows, the part does not, and any feature folds either', () => {
    expect(levelOpen(none, PART_ROW, null)).toBe(false)
    expect(levelOpen(none, 'folder-1', null)).toBe(true)
    expect(levelOpen(none, PART_ROW, 'pocket')).toBe(false)
    expect(levelOpen(none, 'folder-1', 'pocket')).toBe(false)
  })

  it('opens the part left to itself where told to, and still folds it for a feature', () => {
    expect(levelOpen(none, PART_ROW, null, true)).toBe(true)
    expect(levelOpen(none, PART_ROW, 'pocket', true)).toBe(false)
    // Folded by hand, it stays so: the choice is over the default.
    expect(
      levelOpen({ ...none, atLevel: { level: PART_ROW, open: false } }, PART_ROW, null, true),
    ).toBe(false)
  })

  it('holds a choice over a feature only for that feature at that level', () => {
    const choices = {
      atLevel: null,
      openOver: { level: 'folder-1', feature: 'pocket', region: null },
    }
    expect(levelOpen(choices, 'folder-1', 'pocket')).toBe(true)
    expect(levelOpen(choices, 'folder-1', 'hole')).toBe(false)
    expect(levelOpen(choices, 'folder-2', 'pocket')).toBe(false)
  })

  it('holds a choice at a level only with nothing selected, whatever was said over a feature', () => {
    const choices = {
      atLevel: { level: PART_ROW, open: true },
      openOver: null,
    }
    expect(levelOpen(choices, PART_ROW, null)).toBe(true)
    expect(levelOpen(choices, PART_ROW, 'pocket')).toBe(false)
    expect(levelOpen(choices, 'folder-1', null)).toBe(true)
  })
})

describe('featureKey', () => {
  it('tells a feature from a bare face from nothing', () => {
    expect(featureKey(pocket)).toBe('pocket')
    expect(featureKey({ tag: null, region: 7 })).toBe('face:7')
    expect(featureKey(null)).toBeNull()
  })
})

describe('useLevelFold', () => {
  type Props = Parameters<typeof useLevelFold>[0]
  const start = (initialProps: Props) =>
    renderHook((props: Props) => useLevelFold(props), { initialProps })

  it('starts folded on the part, opens when the part is asked for, and folds for a feature', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: false,
      held: false,
    })
    expect(result.current.folded).toBe(true)
    act(() => result.current.openLevel(PART_ROW))
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: pocket, partOpen: false, held: false })
    expect(result.current.folded).toBe(true)
    // The feature put down: the part as it was before it.
    rerender({ level: PART_ROW, feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
  })

  it('opened over a feature stays open for that feature, and folds for the next', () => {
    const { result, rerender } = start({
      level: 'folder-1',
      feature: pocket,
      partOpen: false,
      held: false,
    })
    expect(result.current.folded).toBe(true)
    act(() => result.current.fold!.onToggle())
    expect(result.current.folded).toBe(false)
    rerender({ level: 'folder-1', feature: hole, partOpen: false, held: false })
    expect(result.current.folded).toBe(true)
  })

  it('stays folded after being folded by hand, with no feature to bring it back', () => {
    const { result, rerender } = start({
      level: 'folder-1',
      feature: null,
      partOpen: false,
      held: false,
    })
    act(() => result.current.fold!.onToggle())
    expect(result.current.folded).toBe(true)
    rerender({ level: 'folder-1', feature: pocket, partOpen: false, held: false })
    rerender({ level: 'folder-1', feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(true)
  })

  it('comes back as it was before the feature, though opened and folded again over it', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: false,
      held: false,
    })
    act(() => result.current.openLevel(PART_ROW))
    rerender({ level: PART_ROW, feature: pocket, partOpen: false, held: false })
    act(() => result.current.fold!.onToggle())
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: hole, partOpen: false, held: false })
    expect(result.current.folded).toBe(true)
    rerender({ level: PART_ROW, feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
  })

  it('opens at once in Review Plan, folds for a feature, and comes back as it goes down', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: true,
      held: false,
    })
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    expect(result.current.folded).toBe(true)
    rerender({ level: PART_ROW, feature: null, partOpen: true, held: false })
    expect(result.current.folded).toBe(false)
  })

  it('kept open for a feature picked from its list: the next pick too, whatever its spelling', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: true,
      held: false,
    })
    // In one step, as the list's click makes them.
    act(() => {
      result.current.keepOpen('POCKET')
      rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    })
    expect(result.current.folded).toBe(false)
    act(() => {
      result.current.keepOpen('hole')
      rerender({ level: PART_ROW, feature: hole, partOpen: true, held: false })
    })
    expect(result.current.folded).toBe(false)
    // Selected by another way, with no list to keep it open: it folds.
    rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    expect(result.current.folded).toBe(true)
  })

  it('forgets a say over a feature once it is put down: selected again, it folds', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: true,
      held: false,
    })
    act(() => {
      result.current.keepOpen('pocket')
      rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    })
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: null, partOpen: true, held: false })
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    expect(result.current.folded).toBe(true)
  })

  it('forgets a say over a feature once another is selected: back on it, it folds', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: true,
      held: false,
    })
    act(() => {
      result.current.keepOpen('pocket')
      rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    })
    rerender({ level: PART_ROW, feature: hole, partOpen: true, held: false })
    expect(result.current.folded).toBe(true)
    rerender({ level: PART_ROW, feature: pocket, partOpen: true, held: false })
    expect(result.current.folded).toBe(true)
  })

  it('forgets a folder folded by hand once it closes: opened again, it shows', () => {
    const { result, rerender } = start({
      level: 'folder-1',
      feature: null,
      partOpen: false,
      held: false,
    })
    act(() => result.current.fold!.onToggle())
    expect(result.current.folded).toBe(true)
    rerender({ level: 'folder-2', feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
    rerender({ level: 'folder-1', feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
  })

  it('opens a folder folded by hand when its row is pressed again', () => {
    const { result } = start({ level: 'folder-1', feature: null, partOpen: false, held: false })
    act(() => result.current.fold!.onToggle())
    expect(result.current.folded).toBe(true)
    act(() => result.current.openLevel('folder-1'))
    expect(result.current.folded).toBe(false)
  })

  it('keeps the part as it was left when another folder’s row is pressed', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: false,
      held: false,
    })
    act(() => result.current.openLevel(PART_ROW))
    act(() => {
      result.current.openLevel('folder-1')
      rerender({ level: 'folder-1', feature: null, partOpen: false, held: false })
    })
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
  })

  it('stays open over a click when another of its readings is picked, and folds for another click', () => {
    const atFace = (tag: string, region: number) => ({ tag, region })
    const { result, rerender } = start({
      level: PART_ROW,
      feature: atFace('pocket', 7),
      partOpen: false,
      held: false,
    })
    act(() => result.current.fold!.onToggle())
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: atFace('hole', 7), partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
    rerender({ level: PART_ROW, feature: atFace('slot', 9), partOpen: false, held: false })
    expect(result.current.folded).toBe(true)
  })

  it('keeps the part as it was left while a folder is open', () => {
    const { result, rerender } = start({
      level: PART_ROW,
      feature: null,
      partOpen: false,
      held: false,
    })
    act(() => result.current.openLevel(PART_ROW))
    rerender({ level: 'folder-1', feature: null, partOpen: false, held: false })
    rerender({ level: PART_ROW, feature: null, partOpen: false, held: false })
    expect(result.current.folded).toBe(false)
  })

  it('reset, is as a page opening leaves it', () => {
    const { result } = start({ level: PART_ROW, feature: null, partOpen: false, held: false })
    act(() => result.current.openLevel(PART_ROW))
    act(() => result.current.reset())
    expect(result.current.folded).toBe(true)
  })

  it('held, stays open whatever is selected, and offers no fold', () => {
    const { result } = start({ level: PART_ROW, feature: pocket, partOpen: false, held: true })
    expect(result.current.folded).toBe(false)
    expect(result.current.fold).toBeUndefined()
  })
})
