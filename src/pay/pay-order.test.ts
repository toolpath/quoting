import { describe, expect, it } from 'vitest'
import { chosenOptions, parsePaySelection, selectionOf } from './pay-order'
import { BRACKET, FIXTURE, PLATE, linesOf } from './pay-fixtures'

const LINES = linesOf(BRACKET, PLATE, FIXTURE)
const bracketLine = LINES[0]!
const plateLine = LINES[1]!
const fixtureLine = LINES[2]!

/** The bracket at 50 · Rush, the plate's only option, the fixture at Standard. */
const COMPLETE = selectionOf([
  bracketLine.options[3]!,
  plateLine.options[0]!,
  fixtureLine.options[0]!,
])

describe('parsePaySelection', () => {
  it('reads the option chosen of each part, and nothing else sent with it', () => {
    expect(
      parsePaySelection({ bracket: { quantityId: 'q1', deliveryId: 'd2', total: 1 } }),
    ).toEqual({ bracket: { quantityId: 'q1', deliveryId: 'd2' } })
  })

  it.each([
    ['a quantity for each assembly, as a page open at the deploy sends', { bracket: 10 }],
    ['an option without its delivery', { bracket: { quantityId: 'q1' } }],
    ['no part at all', {}],
    ['a list', [{ quantityId: 'q1', deliveryId: 'd2' }]],
    ['nothing', undefined],
  ])('refuses %s', (_what, body) => {
    expect(parsePaySelection(body)).toBeNull()
  })
})

describe('chosenOptions', () => {
  it('finds the one option chosen on every line, an assembly’s from its parts’ picks', () => {
    const chosen = chosenOptions(LINES, COMPLETE)
    expect(chosen?.map(({ line, option }) => [line.name, option.quantity, option.total])).toEqual([
      ['bracket', 50, 650],
      ['plate', 5, 50],
      ['Fixture', 5, 250],
    ])
  })

  it('is null while a part made has no option chosen', () => {
    const { plate: _plate, ...withoutPlate } = COMPLETE
    expect(chosenOptions(LINES, withoutPlate)).toBeNull()
  })

  it('is null for an option the part does not offer, such as one the shop removed', () => {
    const removed = { ...COMPLETE, bracket: { quantityId: 'q9', deliveryId: 'd2' } }
    expect(chosenOptions(LINES, removed)).toBeNull()
  })

  it('is null where an assembly’s parts are picked at different options of its line', () => {
    const rush = fixtureLine.options[1]!.picks
    expect(chosenOptions(LINES, { ...COMPLETE, pin: rush.pin! })).toBeNull()
  })

  it('is null for a part the quote does not make', () => {
    const extra = { ...COMPLETE, washer: { quantityId: 'q1', deliveryId: 'd2' } }
    expect(chosenOptions(LINES, extra)).toBeNull()
  })
})
