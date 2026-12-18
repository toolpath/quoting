import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MARK_DONE, PART_ROW } from './tree-rows'
import { useSelection } from './use-selection'

const spelled: Record<string, string> = { pocket: 'Pocket', hole: 'Hole' }
/** Which folders hold which features: f1 pins the pocket, f2 the pocket and the hole. */
const held: Record<string, Array<string>> = { f1: ['pocket'], f2: ['pocket', 'hole'] }
/** Each feature's home: the first folder holding it; the slot has none. */
const homes: Record<string, string> = { pocket: 'f1', hole: 'f2' }
const propsOf = (overrides: Partial<Parameters<typeof useSelection>[0]> = {}) => ({
  featureOf: (tag: string) => {
    const found = spelled[tag.toLowerCase()]
    return found ? { tag: found } : null
  },
  openId: PART_ROW,
  openSetup: null,
  inResults: false,
  holds: (folder: string | number, tag: string) =>
    held[String(folder)]?.includes(tag.toLowerCase()) ?? false,
  homeFolderOf: (tag: string) => homes[tag.toLowerCase()] ?? null,
  selectionOf: vi.fn((tag: string, _folder: string | number | null) => ({
    tag,
    region: null,
    readings: [tag],
    chosen: true,
  })),
  openFolder: vi.fn(),
  openResultSetup: vi.fn(),
  clearFrame: vi.fn(),
  ...overrides,
})
const pocket = { tag: 'pocket', region: 2, readings: ['pocket', 'hole'], chosen: false }

describe('useSelection', () => {
  it('reads the folder off what the page has open: none for the part, Ignore’s marker kept', () => {
    const { result, rerender } = renderHook((props) => useSelection(props), {
      initialProps: propsOf(),
    })
    expect(result.current.selected).toEqual({ folder: null, feature: null })
    rerender(propsOf({ openId: 'f1' }))
    expect(result.current.selected.folder).toBe('f1')
    rerender(propsOf({ openId: MARK_DONE }))
    expect(result.current.selected.folder).toBe(MARK_DONE)
    // In Results, the open setup; the folder id is Constraints' and goes unread.
    rerender(propsOf({ openId: 'f1', inResults: true, openSetup: 2 }))
    expect(result.current.selected.folder).toBe(2)
    rerender(propsOf({ openId: 'f1', inResults: true, openSetup: null }))
    expect(result.current.selected.folder).toBeNull()
  })

  it('places a feature with its tag as the report spells it, the zoom put down, Isolate kept', () => {
    const props = propsOf()
    const { result } = renderHook(() => useSelection(props))
    act(() => result.current.placeFeature(pocket))
    expect(props.clearFrame).toHaveBeenCalledTimes(1)
    expect(result.current.selected.feature).toEqual({ ...pocket, tag: 'Pocket', isolated: false })
    act(() => result.current.toggleIsolate())
    expect(result.current.selected.feature?.isolated).toBe(true)
    act(() => result.current.placeFeature({ ...pocket, tag: 'hole', chosen: true }))
    expect(result.current.selected.feature).toMatchObject({ tag: 'Hole', isolated: true })
    // A tag the model does not know, or none, stays as it is.
    act(() => result.current.placeFeature({ ...pocket, tag: 'slot' }))
    expect(result.current.selected.feature?.tag).toBe('slot')
    act(() => result.current.placeFeature({ ...pocket, tag: null }))
    expect(result.current.selected.feature?.tag).toBeNull()
    // Placed, the folder is left as it is.
    expect(props.openFolder).not.toHaveBeenCalled()
  })

  it('reads a feature selected before the model loaded once it has', () => {
    const { result, rerender } = renderHook((props) => useSelection(props), {
      initialProps: propsOf({ featureOf: () => null }),
    })
    act(() => result.current.placeFeature(pocket))
    expect(result.current.selected.feature?.tag).toBe('pocket')
    rerender(propsOf())
    expect(result.current.selected.feature?.tag).toBe('Pocket')
  })

  it('takes a reading as the one meant, and puts the feature down', () => {
    const { result } = renderHook(() => useSelection(propsOf()))
    act(() => result.current.chooseReading('hole'))
    expect(result.current.selected.feature).toBeNull()
    act(() => result.current.placeFeature(pocket))
    act(() => result.current.chooseReading('hole'))
    expect(result.current.selected.feature).toMatchObject({ tag: 'Hole', chosen: true })
    act(() => result.current.selectFeature(null))
    expect(result.current.selected.feature).toBeNull()
    act(() => result.current.toggleIsolate())
    expect(result.current.selected.feature).toBeNull()
  })

  describe('a feature selected by tag', () => {
    it('opens its home with nothing open, read from there', () => {
      const props = propsOf()
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.selectFeature('pocket'))
      expect(props.openFolder).toHaveBeenLastCalledWith('f1')
      expect(props.selectionOf).toHaveBeenLastCalledWith('pocket', 'f1')
      expect(result.current.selected.feature).toMatchObject({ tag: 'Pocket', chosen: true })
      // At a face a list row names: that face is the one it was picked at.
      act(() => result.current.selectFeature('hole', { region: 3 }))
      expect(result.current.selected.feature).toMatchObject({ tag: 'Hole', region: 3 })
    })

    it('keeps the selection of the feature selected already, moving only the folder', () => {
      const props = propsOf()
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.placeFeature(pocket))
      act(() => result.current.selectFeature('POCKET', { in: 'f2' }))
      expect(props.openFolder).toHaveBeenLastCalledWith('f2')
      expect(props.selectionOf).not.toHaveBeenCalled()
      expect(result.current.selected.feature).toMatchObject({ region: 2, chosen: false })
    })

    it('takes a face named for the feature selected already, keeping the rest of its selection', () => {
      const props = propsOf()
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.placeFeature(pocket))
      act(() => result.current.selectFeature('pocket', { region: 5 }))
      expect(props.selectionOf).not.toHaveBeenCalled()
      expect(result.current.selected.feature).toMatchObject({ region: 5, chosen: false })
      // With no face named, it keeps the one it has.
      act(() => result.current.selectFeature('pocket'))
      expect(result.current.selected.feature?.region).toBe(5)
    })

    it('keeps the open folder where it holds the feature, though its home is another', () => {
      const props = propsOf({ openId: 'f2' })
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.selectFeature('pocket'))
      expect(props.openFolder).not.toHaveBeenCalled()
      expect(props.selectionOf).toHaveBeenLastCalledWith('pocket', 'f2')
    })

    it('opens its home where the open folder, or Ignore, does not hold it', () => {
      const props = propsOf({ openId: 'f1' })
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.selectFeature('hole'))
      expect(props.openFolder).toHaveBeenLastCalledWith('f2')
      const ignoring = propsOf({ openId: MARK_DONE })
      const { result: fromIgnore } = renderHook(() => useSelection(ignoring))
      act(() => fromIgnore.current.selectFeature('hole'))
      expect(ignoring.openFolder).toHaveBeenLastCalledWith('f2')
    })

    it('opens the folder a pick names over the open one that holds it, or its home', () => {
      const props = propsOf({ openId: 'f2' })
      const { result } = renderHook(() => useSelection(props))
      // f2 holds the pocket, and its home is f1: the row's own folder wins over both.
      act(() => result.current.selectFeature('pocket', { in: 'f3' }))
      expect(props.openFolder).toHaveBeenLastCalledWith('f3')
      expect(props.selectionOf).toHaveBeenLastCalledWith('pocket', 'f3')
      // Named as the folder open, it stays.
      const kept = propsOf({ inResults: true, openSetup: 1 })
      const { result: inResults } = renderHook(() => useSelection(kept))
      act(() => inResults.current.selectFeature('pocket', { in: 1 }))
      expect(kept.openResultSetup).not.toHaveBeenCalled()
      act(() => inResults.current.selectFeature('pocket', { in: 2 }))
      expect(kept.openResultSetup).toHaveBeenLastCalledWith(2)
    })

    it('leaves the folder as it is for a feature with no home, and when put down', () => {
      const props = propsOf({ openId: 'f1' })
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.selectFeature('slot'))
      expect(result.current.selected.feature?.tag).toBe('slot')
      expect(props.selectionOf).toHaveBeenLastCalledWith('slot', 'f1')
      act(() => result.current.selectFeature(null))
      expect(result.current.selected.feature).toBeNull()
      expect(props.openFolder).not.toHaveBeenCalled()
      expect(props.openResultSetup).not.toHaveBeenCalled()
    })

    it('opens the setup that machines it in Results, keeping one open that does', () => {
      const props = propsOf({
        inResults: true,
        openSetup: 1,
        holds: (setup, tag) => setup === 1 && tag === 'pocket',
        homeFolderOf: (tag) => (tag === 'slot' ? null : 0),
      })
      const { result } = renderHook(() => useSelection(props))
      act(() => result.current.selectFeature('pocket'))
      expect(props.openResultSetup).not.toHaveBeenCalled()
      act(() => result.current.selectFeature('hole'))
      expect(props.openResultSetup).toHaveBeenLastCalledWith(0)
      expect(props.selectionOf).toHaveBeenLastCalledWith('hole', 0)
      expect(props.openFolder).not.toHaveBeenCalled()
    })
  })

  it('opens a folder through the page, the feature going with it', () => {
    const props = propsOf()
    const { result } = renderHook(() => useSelection(props))
    act(() => result.current.placeFeature(pocket))
    act(() => result.current.selectFolder('f1'))
    expect(props.openFolder).toHaveBeenLastCalledWith('f1')
    expect(result.current.selected.feature).toBeNull()
    act(() => result.current.selectFolder(null))
    expect(props.openFolder).toHaveBeenLastCalledWith(PART_ROW)
    expect(props.openResultSetup).not.toHaveBeenCalled()
  })

  it('opens one of Toolpath’s setups, or none, in Results', () => {
    const props = propsOf({ inResults: true })
    const { result } = renderHook(() => useSelection(props))
    act(() => result.current.selectFolder(2))
    expect(props.openResultSetup).toHaveBeenLastCalledWith(2)
    act(() => result.current.selectFolder(null))
    expect(props.openResultSetup).toHaveBeenLastCalledWith(null)
    expect(props.openFolder).not.toHaveBeenCalled()
  })
})
