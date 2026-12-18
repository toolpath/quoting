import { describe, expect, it } from 'vitest'
import { chosenOptions, selectionOf } from '../../src/pay/pay-order'
import { BRACKET, BRACKET_OFFER, FIXTURE, linesOf } from '../../src/pay/pay-fixtures'
import { changeOption, withNote, type CustomerAssembly } from '../../src/quotes/offer'
import { orderedLineOf, type OrderedPartFacts } from './pay-lines'

/** What an order keeps of each part made, as `priceRevision` reads it. */
const factsOf = (...assemblies: Array<CustomerAssembly>): Map<string, OrderedPartFacts> =>
  new Map(
    assemblies.flatMap((assembly) =>
      assembly.parts.map((part) => [
        part.partId,
        { assemblyId: assembly.id, name: part.name, count: part.count, offer: part.offer },
      ]),
    ),
  )

/** The option at `at` of the assembly's first line, as chosen. */
const chosenAt = (assembly: CustomerAssembly, at: number) => {
  const lines = linesOf(assembly)
  const [chosen] = chosenOptions(lines, selectionOf([lines[0]!.options[at]!])) ?? []
  return chosen!
}

describe('orderedLineOf', () => {
  it('keeps a part’s option as its line: pieces, total, and the option it names', () => {
    // 50 · Rush: $500 marked up 30%.
    expect(orderedLineOf(chosenAt(BRACKET, 3), factsOf(BRACKET))).toEqual({
      assemblyId: 'bracket',
      name: 'bracket',
      quantity: 50,
      total: 650,
      parts: [
        {
          partId: 'bracket',
          name: 'bracket',
          count: 1,
          pieces: 50,
          total: 650,
          quantityId: 'q4',
          deliveryId: 'd3',
          delivery: { name: 'Rush', businessDays: 7 },
        },
      ],
    })
  })

  it('keeps an assembly’s option in assemblies, each part at its share, adding to the line', () => {
    const line = orderedLineOf(chosenAt(FIXTURE, 0), factsOf(FIXTURE))

    expect(line).toMatchObject({ assemblyId: 'fixture', name: 'Fixture', quantity: 5, total: 250 })
    expect(
      line?.parts.map(({ partId, count, pieces, total }) => [partId, count, pieces, total]),
    ).toEqual([
      ['base', 1, 5, 50],
      ['pin', 4, 20, 200],
    ])
    expect(line?.parts.every((part) => part.deliveryId === 'd2')).toBe(true)
  })

  it('keeps the note under the option chosen, and none where it has none', () => {
    const noted: CustomerAssembly = {
      ...BRACKET,
      parts: [
        {
          ...BRACKET.parts[0]!,
          offer: changeOption(BRACKET_OFFER, 'q1.d2', (option) => withNote(option, 'Deburred')),
        },
      ],
    }

    expect(orderedLineOf(chosenAt(noted, 0), factsOf(noted))?.parts[0]!.note).toBe('Deburred')
    expect(orderedLineOf(chosenAt(noted, 1), factsOf(noted))?.parts[0]).not.toHaveProperty('note')
  })

  it('keeps nothing for a part the revision does not make', () => {
    expect(orderedLineOf(chosenAt(BRACKET, 0), new Map())).toBeNull()
  })
})
