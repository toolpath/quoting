import { describe, expect, it } from 'vitest'
import { isCollapsed, rowKeyAction, startsCollapsed, type FocusedRow } from './row-keys'

const group: FocusedRow = { onRow: true, hasChildren: true, expanded: true }
const leaf: FocusedRow = { onRow: true, hasChildren: false, expanded: true }

describe('rowKeyAction', () => {
  it('ticks or clears the checkbox on Space, on any row', () => {
    expect(rowKeyAction(' ', group)).toBe('toggleEnabled')
    expect(rowKeyAction(' ', leaf)).toBe('toggleEnabled')
  })

  it('opens or closes a row with lines under it on Enter', () => {
    expect(rowKeyAction('Enter', group)).toBe('toggleOpen')
    expect(rowKeyAction('Enter', { ...group, expanded: false })).toBe('toggleOpen')
  })

  it('selects or lets go of a row with nothing under it on Enter', () => {
    expect(rowKeyAction('Enter', leaf)).toBe('toggleSelected')
  })

  it('opens a closed row on Right and closes an open one on Left', () => {
    expect(rowKeyAction('ArrowRight', { ...group, expanded: false })).toBe('toggleOpen')
    expect(rowKeyAction('ArrowLeft', group)).toBe('toggleOpen')
  })

  it('leaves a row that is already the way Right or Left asks', () => {
    expect(rowKeyAction('ArrowRight', group)).toBeNull()
    expect(rowKeyAction('ArrowLeft', { ...group, expanded: false })).toBeNull()
    expect(rowKeyAction('ArrowLeft', leaf)).toBeNull()
  })

  it('leaves Space and Enter to a button inside the row', () => {
    expect(rowKeyAction(' ', { ...group, onRow: false })).toBeNull()
    expect(rowKeyAction('Enter', { ...group, onRow: false })).toBeNull()
    expect(rowKeyAction('Enter', { ...leaf, onRow: false })).toBeNull()
  })

  it('still opens and closes from a button inside the row on Right and Left', () => {
    expect(rowKeyAction('ArrowLeft', { ...group, onRow: false })).toBe('toggleOpen')
  })

  it('ignores the keys the table moves with, and every other key', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'x']) {
      expect(rowKeyAction(key, group)).toBeNull()
    }
  })
})

describe('folders', () => {
  it('start a setup or hold with lines under it closed, and everything else open', () => {
    const folder = { type: 'setup', parentSourceKey: 'group:machining' }
    expect(startsCollapsed(folder, true)).toBe(true)
    expect(startsCollapsed(folder, false)).toBe(false)
    expect(startsCollapsed({ type: 'group', parentSourceKey: null }, true)).toBe(false)
    // Setup Charges: a top-level row of the setup kind.
    expect(startsCollapsed({ type: 'setup', parentSourceKey: null }, true)).toBe(false)
  })

  it('stay as the person turned them', () => {
    expect(isCollapsed(true, false)).toBe(true)
    expect(isCollapsed(true, true)).toBe(false)
    expect(isCollapsed(false, true)).toBe(true)
  })
})
