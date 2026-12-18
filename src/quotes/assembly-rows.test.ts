import { describe, expect, it } from 'vitest'
import type { PartSummary } from '../api'
import {
  assemblyItems,
  assemblyMoves,
  assemblyNote,
  assemblyProgress,
  assemblyStanding,
  assemblySplit,
  itemCount,
  itemSplit,
  itemWord,
  markedParts,
  nothingUploaded,
  quoteCounts,
} from './assembly-rows'

/** A part of an assembly, counted as said, priced and confirmed in Estimate. */
const part = (
  id: string,
  assemblyId: string,
  count = 1,
  extra: Partial<PartSummary> = {},
): PartSummary =>
  ({
    id,
    name: `Part ${id}`,
    assemblyId,
    assemblyName: `Assembly ${assemblyId}`,
    assemblyQuantity: 2,
    stage: 'estimate',
    state: { kind: 'priced', review: 'confirmed', edited: false },
    plan: 'available',
    estimate: 'available',
    planned: true,
    noQuote: false,
    flagged: false,
    shapeCount: count,
    stockBodiesTaken: 0,
    countOverride: null,
    unmarked: false,
    assemblyBodiesUnmarked: 0,
    count,
    ...extra,
  }) as unknown as PartSummary

/** A part alone ×1, and a split assembly: a part ×1, a part ×4 and a part counted 0. */
const ALONE = part('p1', 'a1')
const SPLIT = [part('p2', 'a2'), part('p3', 'a2', 4), part('p4', 'a2', 0)]

describe('assemblyItems', () => {
  it('reads an assembly of one part ×1 as that part, under the part’s name', () => {
    expect(assemblyItems([ALONE])).toEqual([
      { id: 'a1', name: 'Part p1', parts: [ALONE], single: true, lead: ALONE },
    ])
  })

  it('splits an assembly of more parts, or of one counted other than 1, under its own name', () => {
    const [split] = assemblyItems(SPLIT)
    expect(split).toMatchObject({ id: 'a2', name: 'Assembly a2', single: false, lead: SPLIT[0] })
    expect(split?.parts).toEqual(SPLIT)
    expect(assemblyItems([part('p5', 'a5', 4)])[0]?.single).toBe(false)
    // A part counted 0 beside it is listed, as not made: the assembly is split to show it.
    expect(assemblyItems([ALONE, { ...SPLIT[2]!, assemblyId: 'a1' }])[0]?.single).toBe(false)
  })

  it('splits one part ×1 whose file has bodies not quoted, so they can be marked on its page', () => {
    const marked = part('p6', 'a6', 1, { assemblyBodiesUnmarked: 2 })
    expect(assemblySplit([marked])).toBe(true)
    expect(assemblyItems([marked])[0]).toMatchObject({ name: 'Assembly a6', single: false })
    expect(assemblySplit([ALONE])).toBe(false)
  })

  it('reads a part cut from a blank not marked as one part ×1 again, under its own name', () => {
    const blank = part('p9', 'a9', 0, { unmarked: true })
    const cut = part('p10', 'a9', 1)
    expect(itemSplit([blank, cut])).toBe(false)
    expect(assemblyItems([blank, cut])[0]).toMatchObject({
      name: 'Part p10',
      single: true,
      lead: cut,
    })
    expect(itemWord([ALONE, blank, cut])).toBe('part')
  })

  it('keeps pages of its own for a part marked cut from a body of its file, listed as one part', () => {
    const blank = part('p9', 'a9', 0, { unmarked: true })
    const cut = part('p10', 'a9', 1, { stockBodyIndex: 0 })
    expect(assemblySplit([blank, cut])).toBe(true)
    expect(itemSplit([blank, cut])).toBe(false)
    expect(assemblyItems([blank, cut])[0]?.single).toBe(true)
    expect(itemWord([blank, cut])).toBe('part')
    // A part not marked is no part's: its stock body splits nothing.
    expect(
      assemblySplit([
        part('p11', 'a11'),
        part('p12', 'a11', 0, { unmarked: true, stockBodyIndex: 0 }),
      ]),
    ).toBe(false)
  })

  it('tells the parts marked from the bodies not quoted', () => {
    const body = part('p7', 'a7', 0, { unmarked: true, assemblyBodiesUnmarked: 1 })
    const marked = part('p8', 'a7', 1, { assemblyBodiesUnmarked: 1 })
    expect(markedParts([body, marked])).toEqual([marked])
  })

  it('leads with its first part made', () => {
    const [zero, ...made] = [part('z', 'a3', 0), part('m', 'a3', 2)]
    expect(assemblyItems([zero, ...made])[0]?.lead.id).toBe('m')
  })

  it('lists each assembly where its first part is, whole where a filter kept only one part', () => {
    const items = assemblyItems([SPLIT[1]!, ALONE], [ALONE, ...SPLIT])
    expect(items.map((item) => item.id)).toEqual(['a2', 'a1'])
    expect(items[0]?.parts).toEqual(SPLIT)
  })
})

describe('a split assembly, as its row and card say it', () => {
  it('says how many parts it has, and how many of those made are planned while any is not', () => {
    expect(assemblyNote(SPLIT)).toBe('Assembly · 3 parts')
    // A body not quoted is none of its parts.
    const body = part('p9', 'a2', 0, { unmarked: true })
    expect(assemblyNote([...SPLIT, body])).toBe('Assembly · 3 parts')
    expect(assemblyNote([body])).toBe('Assembly · no part marked')
    expect(assemblyProgress({ parts: SPLIT })).toBe('3 parts')
    const planning = SPLIT.map((each) => ({ ...each, stage: 'setup' as const }))
    planning[1] = { ...planning[1]!, state: { kind: 'planning' } }
    expect(assemblyProgress({ parts: planning })).toBe('3 parts · 1/2 planned')
    expect(assemblyProgress({ parts: [part('p5', 'a5', 4)] })).toBe('×4')
  })

  it('stands as its worst part made, under its own name', () => {
    const [item] = assemblyItems([
      SPLIT[0]!,
      { ...SPLIT[1]!, state: { kind: 'planning' }, plan: 'pending', planned: false },
      // Not made: its failure is no part of the assembly's standing.
      { ...SPLIT[2]!, state: { kind: 'plan_failed', error: 'x' } },
    ])
    expect(assemblyStanding(item!)).toMatchObject({
      name: 'Assembly a2',
      state: { kind: 'planning' },
      plan: 'pending',
      planned: false,
    })
  })

  it('stands as not marked where none of its parts is, and as marked where one is', () => {
    const body = part('p9', 'a9', 0, { unmarked: true, assemblyBodiesUnmarked: 3 })
    expect(assemblyStanding(assemblyItems([body])[0]!).unmarked).toBe(true)
    const marked = part('p10', 'a9', 1, { assemblyBodiesUnmarked: 1 })
    expect(assemblyStanding(assemblyItems([body, marked])[0]!).unmarked).toBe(false)
  })

  it('offers the assembly’s moves, refusing one a part made refuses', () => {
    const moves = assemblyMoves(SPLIT)
    expect(moves.find(({ to }) => to === 'quote')?.move.kind).toBe('approve')
    const unread = [...SPLIT, part('p6', 'a2', 1, { state: { kind: 'analyzing' } })]
    expect(assemblyMoves(unread).find(({ to }) => to === 'quote')?.move.kind).toBe('refused')
  })
})

describe('what a quote’s items are called', () => {
  it('says parts while every one is a part alone ×1, items once one is split', () => {
    expect(itemWord([ALONE, part('p7', 'a7')])).toBe('part')
    expect(itemWord([ALONE, ...SPLIT])).toBe('item')
    expect(itemWord([part('lug', 'lug-assembly', 3)])).toBe('item')
    expect(itemWord([])).toBe('part')
  })

  it('counts them', () => {
    expect(itemCount(1, 'part')).toBe('1 part')
    expect(itemCount(3, 'item')).toBe('3 items')
  })
})

describe('quoteCounts, the dashboard’s', () => {
  it('counts a quote of parts alone by part, as it always did', () => {
    const parts = [ALONE, part('p7', 'a7'), part('p8', 'a8', 1, { noQuote: true, flagged: true })]
    expect(quoteCounts(parts)).toEqual({ quoted: 2, left: 1, flagged: 0, word: 'part' })
  })

  it('counts a split assembly once, as an item; its parts flagged, each', () => {
    const flagged = SPLIT.map((each) => ({ ...each, flagged: true }))
    expect(quoteCounts([ALONE, ...flagged])).toEqual({
      quoted: 2,
      left: 0,
      flagged: 3,
      word: 'item',
    })
  })

  it('counts a No-quote assembly once among those left off', () => {
    const off = SPLIT.map((each) => ({ ...each, noQuote: true }))
    expect(quoteCounts([ALONE, ...off])).toMatchObject({ quoted: 1, left: 1, word: 'item' })
  })

  it('counts no assembly with no part marked, and no body flagged, saying parts by those marked', () => {
    const bodies = [
      part('p11', 'a11', 0, { unmarked: true, flagged: true, assemblyBodiesUnmarked: 2 }),
      part('p12', 'a11', 0, { unmarked: true, assemblyBodiesUnmarked: 2 }),
    ]
    expect(quoteCounts([ALONE, ...bodies])).toEqual({
      quoted: 1,
      left: 0,
      flagged: 0,
      word: 'part',
    })
  })
})

describe('nothingUploaded', () => {
  it('is a quote with no part row, not one whose file has no part marked', () => {
    expect(nothingUploaded([])).toBe(true)
    expect(
      nothingUploaded([part('p1', 'a1', 0, { unmarked: true, assemblyBodiesUnmarked: 3 })]),
    ).toBe(false)
  })
})
