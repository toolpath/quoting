import type { PartModel } from '@toolpath/viewer'
import { describe, expect, it } from 'vitest'
import { applyDraftAction, type Constraints } from '@toolpath/plan'
import { draftDefaultsOf, partRulesOf } from './part-rules'

const model = (features: Array<{ tag: string; regionIdxs: Array<number> }>) =>
  ({ kernelVersion: 'k1', features }) as unknown as PartModel

describe('partRulesOf', () => {
  it("finds a tag's faces whatever its case", () => {
    const rules = partRulesOf(model([{ tag: 'Pocket_2', regionIdxs: [4, 5] }]))
    expect(rules.regionsOf('pocket_2')).toEqual([4, 5])
    expect(rules.regionsOf('POCKET_2')).toEqual([4, 5])
  })

  it("finds a trimmed tag's own faces from the plan, never its origin's", () => {
    const rules = partRulesOf(model([{ tag: 'Pocket_2', regionIdxs: [4, 5] }]), new Set(), {
      trimmedFeatures: [
        {
          featureTag: 'Pocket_2_t1',
          featureType: 'pocket',
          machiningDirection: { x: 0, y: 0, z: 1 },
          regionIdxs: [5],
          fromFeatureTag: 'Pocket_2',
        },
      ],
    })
    expect(rules.regionsOf('POCKET_2_T1')).toEqual([5])
    expect(rules.regionsOf('Pocket_2')).toEqual([4, 5])
  })

  it("reads a tag's direction as the part's own candidate, and none for a tag it does not have", () => {
    const top = { x: 0, y: 0, z: 1 }
    const rules = partRulesOf({
      kernelVersion: 'k1',
      candidateDirections: [{ x: 1, y: 0, z: 0 }, top],
      features: [{ tag: 'Pocket_2', regionIdxs: [4], machiningDirection: { x: 0, y: 1e-9, z: 1 } }],
    } as unknown as PartModel)
    expect(rules.directionOf?.('POCKET_2')).toBe(top)
    expect(rules.directionOf?.('Hole_1')).toBeUndefined()
  })

  it('names no faces for a tag the part does not have', () => {
    expect(partRulesOf(model([])).regionsOf('Hole_1')).toEqual([])
  })

  it("takes the part's kernel", () => {
    expect(partRulesOf(model([])).kernel).toBe('k1')
  })

  it('says which features no tool cuts, and none where it is told of none', () => {
    const rules = partRulesOf(model([]), new Set(['hole_1']))
    expect(rules.unplannable?.('hole_1')).toBe(true)
    expect(rules.unplannable?.('hole_2')).toBe(false)
    expect(partRulesOf(model([])).unplannable?.('hole_1')).toBe(false)
  })

  it('makes a first setup with the assembly’s defaults, a vise, no machine and 3 axis where it sets none', () => {
    expect(partRulesOf(null).defaults).toEqual({
      machineProfileId: '',
      toolCrib: [],
      workholding: 'syntheticVise',
      process: '3axis',
    })
    const defaults = draftDefaultsOf({
      machineProfileId: 'dmu',
      toolCrib: [{ kind: 'implicit', id: 'lib' }],
      workholding: 'vacuumTable',
    })
    expect(defaults).toEqual({
      machineProfileId: 'dmu',
      toolCrib: [{ kind: 'implicit', id: 'lib' }],
      workholding: 'vacuumTable',
      process: '3axis',
    })
    expect(partRulesOf(null, new Set(), null, null, null, defaults).defaults).toBe(defaults)
    expect(draftDefaultsOf({ machineProfileId: null, toolCrib: [], workholding: null })).toEqual(
      partRulesOf(null).defaults,
    )
  })

  it('starts a first setup on a process the default machine runs', () => {
    const on = (processes: Parameters<typeof draftDefaultsOf>[1]) =>
      draftDefaultsOf({ machineProfileId: 'dmu', toolCrib: [], workholding: null }, processes)
        .process
    expect(on(['3+2'])).toBe('3+2')
    expect(on(['3axis', '3+2'])).toBe('3axis')
    expect(on(null)).toBe('3axis')
  })

  it('leaves out a default machine that runs no milling process', () => {
    const defaults = draftDefaultsOf(
      { machineProfileId: 'lathe', toolCrib: [], workholding: null },
      [],
    )
    expect(defaults).toMatchObject({ machineProfileId: '', process: '3axis' })
    expect(
      draftDefaultsOf({ machineProfileId: 'lathe', toolCrib: [], workholding: null }, null),
    ).toMatchObject({ machineProfileId: 'lathe', process: '3axis' })
  })

  it('states Toolpath’s plan 3+2 on a machine running 3+2 alone', () => {
    const up = { x: 0, y: 0, z: 1 }
    const own = { machineProfileId: 'dmu', toolCrib: [], workholding: 'syntheticVise' as const }
    const processOf = (processes: ReadonlyArray<'3axis' | '3+2'>) => {
      const empty: Constraints = { mayAddSetups: false, setups: [], done: [], doneKernel: null }
      const stated = applyDraftAction(
        empty,
        {
          kind: 'fromPlan',
          planned: [{ orientations: [{ direction: up }] }],
          assignments: false,
          idSeed: 's',
          madeFrom: { setups: [], own },
        },
        partRulesOf(
          null,
          new Set(),
          null,
          null,
          null,
          undefined,
          () => 90,
          () => processes,
        ),
      )
      return 'draft' in stated && stated.draft.setups[0]?.process
    }
    expect(processOf(['3+2'])).toBe('3+2')
    expect(processOf(['3axis', '3+2'])).toBe('3axis')
  })

  it('holds a first setup on a default machine running 3+2 alone in a vise, where the defaults say a vacuum table', () => {
    const defaults = draftDefaultsOf(
      { machineProfileId: 'dmu', toolCrib: [], workholding: 'vacuumTable' },
      ['3+2'],
    )
    expect(defaults).toMatchObject({
      machineProfileId: 'dmu',
      workholding: 'syntheticVise',
      process: '3+2',
    })
    // The setup added first takes them: never 3 axis on a machine running 3+2 alone.
    const added = applyDraftAction(
      { mayAddSetups: false, setups: [], done: [], doneKernel: null },
      { kind: 'addSetup', direction: { x: 0, y: 0, z: 1 }, id: 's1' },
      partRulesOf(null, new Set(), null, null, null, defaults),
    )
    expect('draft' in added && added.draft.setups[0]).toMatchObject({
      machineProfileId: 'dmu',
      workholding: 'syntheticVise',
      process: '3+2',
    })
    // A machine running 3 axis too keeps the vacuum table, 3 axis.
    expect(
      draftDefaultsOf({ machineProfileId: 'dmu', toolCrib: [], workholding: 'vacuumTable' }, [
        '3axis',
        '3+2',
      ]),
    ).toMatchObject({ machineProfileId: 'dmu', workholding: 'vacuumTable', process: '3axis' })
  })

  it('names no faces and no kernel with no part read', () => {
    const rules = partRulesOf(null)
    expect(rules.regionsOf('Pocket_2')).toEqual([])
    expect(rules.kernel).toBeNull()
  })
})

describe('partRulesOf, cutting what is left', () => {
  const up = { x: 0, y: 0, z: 1 }
  const features = [
    { tag: 'profile', regionIdxs: [1, 2, 3], machiningDirection: up },
    { tag: 'wall', regionIdxs: [2, 3], machiningDirection: up },
    { tag: 'hole', regionIdxs: [4], machiningDirection: { x: 0, y: 0, z: -1 } },
  ]
  const read = model(features)

  it('reads the features from a direction for what is left to be cut along', () => {
    expect(partRulesOf(read).readingsFrom?.(up)).toEqual([
      [1, 2, 3],
      [2, 3],
    ])
  })

  it('says which faces touch once a face graph is handed over, and nothing before', () => {
    expect(partRulesOf(read).touching).toBeUndefined()
    const graph = new Map([
      [1, new Map([[2, 90]])],
      [2, new Map([[1, 90]])],
    ])
    expect([...partRulesOf(read, new Set(), null, 'p1', graph).touching!(1)]).toEqual([2])
    expect([...partRulesOf(read, new Set(), null, 'p1', graph).touching!(9)]).toEqual([])
  })
})
