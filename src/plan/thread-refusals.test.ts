import { catalogThread, statedThreadOf, type HoleGroup, type RefusalClause } from '@toolpath/plan'
import { describe, expect, it } from 'vitest'
import { mergeThreadRefusals } from './thread-refusals'

const UNS = statedThreadOf(catalogThread('ANSI 9/16-20 (UNS 2B)')!)
const M3 = statedThreadOf(catalogThread('ISO M3x0.5 6H Coarse')!)

/** A group of through holes ⌀0.110″ ↧0.25″, a region each. */
const group = (key: string, regions: Array<number>, diameter = 2.794): HoleGroup => ({
  key,
  holes: regions.map((region) => ({
    tag: `t${region}`,
    regions: [region],
    hole: { kind: 'through', diameter, depth: 6.35, thread: null, direction: null },
    place: 'open',
  })),
})

const crest = (region: number): RefusalClause => ({
  kind: 'clause',
  text:
    `the plan spec: the thread stated over region ${region} is refused: the sharp crest of an ` +
    "internal thread cannot be wider than the wall it's stated over: sharp crest 12.088, wall 2.794",
})
const other: RefusalClause = { kind: 'clause', text: 'setup 0: feature 2 reads as no feature' }

describe('mergeThreadRefusals', () => {
  it('says the Engine’s per-hole thread refusals once per hole group, where the first stood', () => {
    const clauses = [crest(4), other, crest(5), crest(6), crest(7), crest(8), crest(9)]
    expect(mergeThreadRefusals(clauses, [group('g', [4, 5, 6, 7, 8, 9])], () => UNS, 'in')).toEqual(
      [
        {
          kind: 'thread',
          text: '6× Through hole Ø0.11 in ↧0.25 in: too small for 9/16-20 UNS. Pick a thread that fits, or none.',
        },
        other,
      ],
    )
  })

  it('says a hole too wide for its thread, and gives the Engine’s reason where the page sees none', () => {
    const lines = mergeThreadRefusals(
      [crest(10), crest(4)],
      [group('wide', [10], 25.4), group('fits', [4])],
      () => M3,
      'mm',
    )
    expect(lines.map((line) => (line.kind === 'thread' ? line.text : null))).toEqual([
      'Through hole Ø25.4 mm ↧6.35 mm: too wide for M3×0.5. Pick a thread that fits, or none.',
      'Through hole Ø2.794 mm ↧6.35 mm: Toolpath can’t cut M3×0.5 here: the sharp crest of an ' +
        "internal thread cannot be wider than the wall it's stated over: sharp crest 12.088, wall 2.794",
    ])
  })

  it('keeps apart two threads in one group, and two groups with one thread', () => {
    const lines = mergeThreadRefusals(
      [crest(4), crest(5), crest(6), crest(7)],
      [group('a', [4, 5, 6]), group('b', [7])],
      (regions) =>
        regions[0] === 6 ? statedThreadOf(catalogThread('ANSI 5/8-11 (UNC 2B)')!) : UNS,
      'in',
    )
    expect(lines.map((line) => (line.kind === 'thread' ? line.text.split(':')[0] : null))).toEqual([
      '2× Through hole Ø0.11 in ↧0.25 in',
      'Through hole Ø0.11 in ↧0.25 in',
      'Through hole Ø0.11 in ↧0.25 in',
    ])
  })

  it('leaves a thread clause as it came where no hole group holds the region, or no thread is stated', () => {
    expect(mergeThreadRefusals([crest(40)], [group('g', [4])], () => UNS, 'in')).toEqual([
      crest(40),
    ])
    expect(mergeThreadRefusals([crest(4)], [group('g', [4])], () => undefined, 'in')).toEqual([
      crest(4),
    ])
  })
})
