import type { DraftSetup, PlanDirection } from '@toolpath/plan'
import { fingerprintText, planInputsOf } from '@toolpath/quoting/pipeline'
import { describe, expect, it } from 'vitest'
import { holdMachineIds, withHolds } from './baseline-holds'

describe('withHolds', () => {
  const up = { x: 0, y: 0, z: 1 }
  const side = { x: 1, y: 0, z: 0 }
  const setup = (id: string, direction: PlanDirection, machineProfileId = ''): DraftSetup => ({
    id,
    name: id,
    machineProfileId,
    toolCrib: [],
    workholding: 'syntheticVise',
    process: '3axis',
    direction,
    features: [],
  })
  /** A 3+2 setup from above with a feature tilted to the side: one stated setup, one hold. */
  const grouped: Array<DraftSetup> = [
    { ...setup('Top', up), process: '3+2', features: [{ tag: '2a', direction: side }] },
  ]
  /** Toolpath's one setup of it, its passes from above and tilted to the side. */
  const tilted = {
    holds: 'was',
    setups: [
      {
        idx: 0,
        direction: up,
        statedSetup: 0,
        actions: [
          { actionId: 'a0', direction: up },
          { actionId: 'a1', direction: side },
        ],
      },
    ],
  }

  it('charges a 3+2 setup as one hold however many tilts, and leaves them be without a draft', () => {
    expect(withHolds(tilted, grouped)).toEqual({
      setups: tilted.setups,
      holds: [{ key: 'Top', name: 'Top', setupIdxs: [0] }],
    })
    // Toolpath splitting it in two keeps one hold: both came from the one stated setup.
    const split = {
      setups: [
        { idx: 0, direction: up, statedSetup: 0 },
        { idx: 1, direction: side, statedSetup: 0 },
      ],
    }
    expect(withHolds(split, grouped).holds).toEqual([
      { key: 'Top', name: 'Top', setupIdxs: [0, 1] },
    ])
    expect(withHolds(tilted, null)).toEqual({ setups: tilted.setups })
  })

  it('keeps the machine each hold runs on: Toolpath’s own setup, the last stated setup’s', () => {
    const planned = {
      setups: [
        { idx: 0, direction: up, statedSetup: 0 },
        { idx: 1, direction: side, statedSetup: 1 },
        { idx: 2, direction: { x: 0, y: 1, z: 0 } },
      ],
    }
    expect(
      withHolds(planned, [setup('First', up, 'mill'), setup('Second', side, 'lathe')]).holds,
    ).toEqual([
      { key: 'First', name: 'First', setupIdxs: [0], machineProfileId: 'mill' },
      { key: 'Second', name: 'Second', setupIdxs: [1], machineProfileId: 'lathe' },
      { key: 'setup:2', name: 'Setup 3', setupIdxs: [2], machineProfileId: 'lathe' },
    ])
  })

  it('names the machines a baseline’s holds run on, none for one kept before they did', () => {
    const holds = [
      { key: 'a', name: 'A', setupIdxs: [0], machineProfileId: 'mill' },
      { key: 'b', name: 'B', setupIdxs: [1] },
    ]
    expect(holdMachineIds({ setups: [], holds })).toEqual(['mill'])
    expect(holdMachineIds({ setups: [], holds: [holds[1]] })).toEqual([])
    expect(holdMachineIds({ setups: [] })).toEqual([])
    expect(holdMachineIds(null)).toEqual([])
  })

  it('groups a plan made before `statedSetup` by direction, as before: a regroup that keeps the fingerprint', () => {
    // Toolpath's setups from above and from the side, neither naming the setup it came from.
    const old = {
      setups: [
        { idx: 0, direction: up },
        { idx: 1, direction: side },
      ],
    }
    const apart = [setup('Top', up), { ...setup('Side', side), features: [{ tag: '2a' }] }]
    // The same features, in the same order, regrouped into one 3+2 setup on a save: other inputs,
    // since its machine is sent its tilt, but the old plan's setups still group by direction.
    const text = (setups: Array<DraftSetup>) =>
      fingerprintText(
        planInputsOf(
          { machineProfileId: null, toolCrib: null },
          {
            setups,
            mayAddSetups: true,
            doneRegions: [],
            doneKernelVersion: null,
            kernelVersion: null,
          },
        ),
      )
    expect(text(apart)).not.toBe(text(grouped))
    expect(withHolds(old, apart).holds).toEqual([
      { key: 'Top', name: 'Top', setupIdxs: [0] },
      { key: 'Side', name: 'Side', setupIdxs: [1] },
    ])
    expect(withHolds(old, grouped).holds).toEqual([{ key: 'Top', name: 'Top', setupIdxs: [0, 1] }])
    // A setup no frame faces is a hold of its own.
    expect(
      withHolds({ setups: [...old.setups, { idx: 2, direction: { x: 0, y: 1, z: 0 } }] }, grouped)
        .holds,
    ).toEqual([
      { key: 'Top', name: 'Top', setupIdxs: [0, 1] },
      { key: 'setup:2', name: 'Setup 3', setupIdxs: [2] },
    ])
  })

  it('groups setups by the stated setup each came from, two facing one way, Toolpath’s own apart', () => {
    const planned = {
      setups: [
        { idx: 0, direction: up, statedSetup: 0 },
        { idx: 1, direction: up, statedSetup: 1 },
        { idx: 2, direction: up },
      ],
    }
    expect(
      // Setups on two machines are two groups, each cutting from above.
      withHolds(planned, [setup('First', up), setup('Again', up, 'other')]).holds,
    ).toEqual([
      { key: 'First', name: 'First', setupIdxs: [0] },
      { key: 'Again', name: 'Again', setupIdxs: [1], machineProfileId: 'other' },
      { key: 'setup:2', name: 'Setup 3', setupIdxs: [2], machineProfileId: 'other' },
    ])
  })
})
