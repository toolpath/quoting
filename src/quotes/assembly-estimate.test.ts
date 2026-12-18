import { LAST_PART_MADE } from '@toolpath/quoting'
import { describe, expect, it } from 'vitest'
import type { PartSummary } from '../api'
import { assemblyEstimate, countEditRefusal, type PricedPart } from './assembly-estimate'

const member = (
  id: string,
  { shapeCount = 1, stockBodiesTaken = 0, countOverride = null as number | null } = {},
) =>
  ({
    id,
    name: id,
    assemblyId: 'frame',
    assemblyName: 'Frame',
    assemblyQuantity: 3,
    shapeCount,
    stockBodiesTaken,
    countOverride,
    count: countOverride ?? Math.max(0, shapeCount - stockBodiesTaken),
  }) as unknown as PartSummary

/** A part priced at its pieces: only its total and price each matter to the roll-up. */
const line = (id: string, quantity: number, total: number): PricedPart => ({
  id,
  name: id,
  material: null,
  size: null,
  quantity,
  priceEach: total / quantity,
  total,
  count: quantity / 3,
  costs: { machining: 0, otherPerPart: 0, perRun: 0, ratePerHour: 0, machiningSeconds: 0 },
  details: [],
})

describe('an assembly’s Estimate page figures', () => {
  const bracket = member('bracket')
  const bolt = member('bolt', { shapeCount: 4 })
  const spacer = member('spacer', { countOverride: 0 })

  it('prices each part made at its pieces, and the assembly by the documents’ roll-up', () => {
    const { rows, price } = assemblyEstimate(
      [bracket, bolt, spacer],
      new Map([
        ['bracket', line('bracket', 3, 60.004)],
        ['bolt', line('bolt', 12, 39.996)],
      ]),
    )
    expect(rows.map(({ part, made, pieces }) => [part.id, made, pieces])).toEqual([
      ['bracket', true, 3],
      ['bolt', true, 12],
      ['spacer', false, 0],
    ])
    // $100 over 3 assemblies is $33.33 each; the total is what is charged.
    expect(price).toEqual({ priceEach: 33.33, total: 100 })
  })

  it('gives a part counted 0 no figures, whatever was read for it', () => {
    const { rows } = assemblyEstimate(
      [bracket, spacer],
      new Map([['spacer', line('spacer', 3, 9)]]),
    )
    expect(rows[1]).toMatchObject({ made: false, line: null })
  })

  it('has no assembly price until every part made is priced', () => {
    const waiting = assemblyEstimate(
      [bracket, bolt, spacer],
      new Map([['bracket', line('bracket', 3, 60)]]),
    )
    expect(waiting).toMatchObject({ price: null, priced: 1, made: 2 })
    // A part without its times reads as unpriced too.
    expect(
      assemblyEstimate(
        [bracket, bolt],
        new Map([
          ['bracket', line('bracket', 3, 60)],
          ['bolt', null],
        ]),
      ).price,
    ).toBeNull()
  })

  it('says what the file gives a part only while the shop’s count stands, less its stock bodies', () => {
    const counted = (part: PartSummary) =>
      assemblyEstimate([part], new Map()).rows[0]?.fileSays ?? null
    expect(counted(member('lug', { shapeCount: 4 }))).toBeNull()
    // Four bodies, one cut as another part's stock: the file says 3, not the raw 4.
    expect(counted(member('lug', { shapeCount: 4, stockBodiesTaken: 1, countOverride: 2 }))).toBe(3)
    expect(counted(member('lug', { shapeCount: 1, countOverride: 0 }))).toBe(1)
  })
})

describe('a count edit refused before it is sent', () => {
  const parts = [member('bracket'), member('spacer', { countOverride: 0 })]

  it('refuses the last part made counted 0: No quote leaves the assembly out', () => {
    expect(countEditRefusal(parts, 'bracket', 0)).toBe(LAST_PART_MADE)
  })

  it('allows any other count', () => {
    expect(countEditRefusal(parts, 'bracket', 2)).toBeNull()
    expect(countEditRefusal(parts, 'spacer', 0)).toBeNull()
    expect(countEditRefusal([...parts, member('bolt')], 'bracket', 0)).toBeNull()
  })
})
