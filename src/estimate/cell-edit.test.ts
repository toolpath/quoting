import { describe, expect, it } from 'vitest'
import { displayValue, EDIT_FIELDS, editValue, isCellEditable, parseCell, type Field } from './cell'
import type { ResolvedLine } from './types'

/** Units matter only for a weight line, and none here is one, so read them all in inches. */
const read = (l: ResolvedLine, field: Field, raw: string): number | null | undefined =>
  parseCell(l, field, raw, 'in')

const line = (overrides: Partial<ResolvedLine> = {}): ResolvedLine => ({
  sourceKey: 'op',
  type: 'action',
  enabled: true,
  name: 'Op',
  durationSeconds: 144,
  quantity: 1,
  ratePerHour: 150,
  unitPrice: null,
  valueMode: 'duration',
  totalScope: 'perPart',
  sortOrder: 0,
  parentSourceKey: null,
  patch: {},
  overriddenFields: [],
  total: 6,
  isUserCreated: false,
  ...overrides,
})

describe('reading an edited cell', () => {
  it('reads a duration the way a machinist types it', () => {
    expect(read(line(), 'value', '17m')).toBe(1020)
    expect(read(line(), 'value', '2m 24s')).toBe(144)
  })

  it('reads money with its formatting still on it', () => {
    expect(read(line(), 'rate', '$175.00/hr')).toBe(175)
    expect(read(line({ valueMode: 'price', unitPrice: 5 }), 'rate', '$12.50')).toBe(12.5)
  })

  it('takes a blank as "put it back", not as zero', () => {
    // The distinction the whole undo story rests on: clearing a cell removes the override so the
    // analysis's own number returns, where a zero would be an edit saying the work is free.
    expect(read(line(), 'value', '')).toBeNull()
    expect(read(line(), 'value', '   ')).toBeNull()
    expect(read(line(), 'total', '')).toBeNull()
  })

  it('writes nothing when the text is not a number', () => {
    expect(read(line(), 'value', 'banana')).toBeUndefined()
    expect(read(line(), 'value', '17m banana')).toBeUndefined()
    // Stripping the currency out of this leaves nothing, and `Number('')` is a confident zero —
    // the silent wrong price the parser has to refuse rather than round down to free.
    expect(read(line(), 'rate', 'abc')).toBeUndefined()
    expect(read(line(), 'rate', '$')).toBeUndefined()
    expect(read(line(), 'total', '1.2.3')).toBeUndefined()
  })

  it('refuses a negative price', () => {
    expect(read(line(), 'rate', '-5')).toBeUndefined()
  })
})

describe('what a locked revision lets somebody type', () => {
  it('nothing, in any column, on any kind of line', () => {
    // A superseded revision is the record of what was quoted. Every cell of it renders as text:
    // the grid is handed no start-edit handler, so there is no way in even by keyboard.
    for (const field of EDIT_FIELDS) {
      expect(isCellEditable(line(), field, true)).toBe(false)
      expect(isCellEditable(line({ isUserCreated: true, valueMode: 'price' }), field, true)).toBe(
        false,
      )
    }
  })

  it('while an open one lets them type in every number', () => {
    expect(isCellEditable(line(), 'value', false)).toBe(true)
    expect(isCellEditable(line(), 'rate', false)).toBe(true)
    expect(isCellEditable(line(), 'total', false)).toBe(true)
  })

  it('and names only the lines somebody added by hand', () => {
    // The analysis names its own; a line added to the estimate arrives called "New item".
    expect(isCellEditable(line(), 'name', false)).toBe(false)
    expect(isCellEditable(line({ isUserCreated: true }), 'name', false)).toBe(true)
  })

  it('never a rate that stands for several different ones', () => {
    expect(isCellEditable(line({ ratePerHour: null }), 'rate', false)).toBe(false)
  })
})

describe('a quantity switched from a time', () => {
  it('shows to four places but edits as stored', () => {
    // 10 minutes is a sixth of an hour, kept unrounded so the line costs exactly what it did.
    const priced = line({ valueMode: 'price', quantity: 600 / 3600, unitPrice: 150 })

    expect(displayValue(priced, 'value', 'USD', 'in')).toBe('0.1667')
    expect(editValue(priced, 'value', 'in')).toBe(String(600 / 3600))
  })
})
