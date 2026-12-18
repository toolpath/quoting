import { describe, expect, it } from 'vitest'
import { resolveEstimate } from './domain'
import { landingOf, type DropRow } from './row-drop'
import { EMPTY_ESTIMATE_STATE, type BaselineLine } from './types'

const line = (sourceKey: string, parentSourceKey: string | null): BaselineLine => ({
  sourceKey,
  type: 'action',
  parentSourceKey,
  name: sourceKey,
  enabled: true,
  durationSeconds: 1,
  quantity: 1,
  ratePerHour: null,
  unitPrice: null,
  valueMode: 'duration',
  totalScope: 'perPart',
  sortOrder: 0,
})

/*
  The rows as shown:

    group           top level, open
      setup         open
        rough
        finish
        deburr      added by hand
      folder        closed, holding `hidden`
    other           top level, nothing under it
    loose           added by hand under a row a re-plan removed, so at the top level
*/
const { lines: LINES } = resolveEstimate(
  [
    line('group', null),
    line('setup', 'group'),
    line('rough', 'setup'),
    line('finish', 'setup'),
    line('folder', 'group'),
    line('hidden', 'folder'),
    line('other', null),
  ].map((baseline, sortOrder) => ({ ...baseline, sortOrder })),
  {
    ...EMPTY_ESTIMATE_STATE,
    userLines: [
      {
        id: 'deburr',
        sortOrder: 9000,
        patch: { name: 'deburr', quantity: 1, parentSourceKey: 'setup' },
      },
      {
        id: 'loose',
        sortOrder: 9001,
        patch: { name: 'loose', quantity: 1, parentSourceKey: 'gone' },
      },
    ],
  },
)
const depthOf = (key: string | null): number =>
  key === null ? -1 : 1 + depthOf(LINES.find((each) => each.sourceKey === key)!.parentSourceKey)
const ROWS: Array<DropRow> = LINES.filter((each) => each.sourceKey !== 'hidden').map((each) => ({
  sourceKey: each.sourceKey,
  parentSourceKey: each.parentSourceKey,
  depth: depthOf(each.sourceKey),
  firstChild: LINES.find((child) => child.parentSourceKey === each.sourceKey)?.sourceKey ?? null,
}))
const land = (carried: string, target: string, offsetX = 0) =>
  landingOf(ROWS, LINES, carried, target, offsetX)

describe('where a carried estimate row lands', () => {
  it('lands nowhere on itself or on a row that goes with it', () => {
    expect(land('setup', 'setup')).toBeNull()
    expect(land('setup', 'rough')).toBeNull()
    expect(land('setup', 'finish', 40)).toBeNull()
  })

  it('lands after the target as its sibling, before the target’s next one', () => {
    expect(land('user:deburr', 'rough')).toEqual({
      parentSourceKey: 'setup',
      beforeSourceKey: 'finish',
      inside: false,
    })
    // An open target's rows stay with it: the carried row goes after them all.
    expect(land('user:loose', 'setup')).toEqual({
      parentSourceKey: 'group',
      beforeSourceKey: 'folder',
      inside: false,
    })
  })

  it('lands last after the last of its parent’s rows', () => {
    expect(land('rough', 'user:deburr')).toEqual({
      parentSourceKey: 'setup',
      beforeSourceKey: null,
      inside: false,
    })
  })

  it('lands after a target with rows under it, after all of them, until dragged an indent right', () => {
    expect(land('user:deburr', 'folder', 17)).toEqual({
      parentSourceKey: 'group',
      beforeSourceKey: null,
      inside: false,
    })
    // Closed, its first line is not shown, and the carried row goes before it all the same.
    expect(land('user:deburr', 'folder', 18)).toEqual({
      parentSourceKey: 'folder',
      beforeSourceKey: 'hidden',
      inside: true,
    })
  })

  it('goes inside a top-level row with nothing under it when dragged right', () => {
    expect(land('user:deburr', 'other', 30)).toEqual({
      parentSourceKey: 'other',
      beforeSourceKey: null,
      inside: true,
    })
    expect(land('user:loose', 'other', 30)).toEqual({
      parentSourceKey: 'other',
      beforeSourceKey: null,
      inside: true,
    })
  })

  it('lands after a deeper row with nothing under it, however far right it is dragged', () => {
    expect(land('user:deburr', 'rough', 60)).toEqual({
      parentSourceKey: 'setup',
      beforeSourceKey: 'finish',
      inside: false,
    })
  })

  it('lands nowhere where it already is', () => {
    // After the sibling before it, or inside its parent as its first line, which it is.
    expect(land('finish', 'rough')).toBeNull()
    expect(land('folder', 'setup')).toBeNull()
    expect(land('rough', 'setup', 18)).toBeNull()
  })

  it('lands an analysis row only among its siblings', () => {
    expect(land('setup', 'folder')).toEqual({
      parentSourceKey: 'group',
      beforeSourceKey: null,
      inside: false,
    })
    // Into another row, or after a row of another parent.
    expect(land('rough', 'folder', 18)).toBeNull()
    expect(land('rough', 'other', 30)).toBeNull()
    expect(land('finish', 'folder')).toBeNull()
  })

  it('lands a top-level group nowhere', () => {
    expect(land('group', 'other')).toBeNull()
    expect(land('other', 'user:loose')).toBeNull()
  })

  it('lands a hand-added row anywhere but the top level', () => {
    expect(land('user:deburr', 'other')).toBeNull()
    expect(land('user:deburr', 'group')).toBeNull()
    expect(land('user:loose', 'group')).toBeNull()
  })
})
