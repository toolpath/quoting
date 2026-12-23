import { applyDraftAction, type DraftSetup, type PlanRules } from '@toolpath/plan'
import { describe, expect, it } from 'vitest'
import { tryActions } from './edit-together'
import { newSetupSteps, previewNewSetup, STAND_IN, type SetupSetting } from './new-setup'
import { NO_DEFAULTS } from './part-rules'
import type { PlanDraft } from './plan-draft'

const up = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }

const rules: PlanRules = { regionsOf: () => [], kernel: '0.17.0', defaults: NO_DEFAULTS }

const setupOf = (id: string, change: Partial<DraftSetup> = {}): DraftSetup => ({
  id,
  name: id,
  machineProfileId: '',
  toolCrib: [],
  workholding: 'syntheticVise',
  process: '3axis',
  direction: up,
  features: [],
  ...change,
})

const draftOf = (setups: Array<DraftSetup>): PlanDraft => ({
  setups,
  mayAddSetups: true,
  done: [],
  doneKernel: null,
  holeSplits: [],
  kernelVersion: null,
  editedAt: null,
  version: 0,
  changed: false,
  inputs: {
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    stock: { policy: null, profileId: null },
    dfmRuleSetIds: [],
    processId: null,
  },
})

const unheld: SetupSetting = (setupId) => ({
  kind: 'setWorkholding',
  setupId,
  workholding: 'thinAir',
  processes: ['3axis', '3+2'],
})
const tilting: SetupSetting = (setupId) => ({
  kind: 'setProcess',
  setupId,
  process: '3+2',
  processes: ['3axis', '3+2'],
})

describe('newSetupSteps', () => {
  it('adds a setup with no settings held facing the way picked, in one edit', () => {
    expect(
      newSetupSteps([setupOf('top')], { id: 'new', afterId: null, settings: [], direction: side }),
    ).toEqual([{ kind: 'addSetup', direction: side, id: 'new' }])
  })

  it('adds a setup with settings held facing the stand-in, gives it them, then turns it', () => {
    const steps = newSetupSteps([setupOf('top')], {
      id: 'new',
      afterId: null,
      settings: [unheld, tilting],
      direction: side,
    })
    const tried = tryActions(draftOf([setupOf('top')]), steps, rules)
    if ('refused' in tried) {
      throw new Error(tried.refused.kind)
    }
    expect(tried.actions).toEqual([
      { kind: 'addSetup', direction: STAND_IN, id: 'new' },
      unheld('new', undefined),
      tilting('new', undefined),
      { kind: 'setDirection', setupId: 'new', direction: side },
    ])
    expect(tried.draft.setups[1]).toMatchObject({
      workholding: 'thinAir',
      process: '3+2',
      direction: side,
    })
  })

  it('takes a way another setup faces where a setting held puts it in another group (D-52)', () => {
    const draft = draftOf([setupOf('top')])
    const facingUp = (settings: Array<SetupSetting>) =>
      tryActions(
        draft,
        newSetupSteps(draft.setups, { id: 'new', afterId: null, settings, direction: up }),
        rules,
      )
    expect(facingUp([])).toMatchObject({ refused: { kind: 'directionTaken' } })
    expect(facingUp([unheld])).toHaveProperty('draft')
  })

  it('adds it after the setup named, or last where that one is gone', () => {
    const setups = [setupOf('top'), setupOf('side', { direction: side })]
    const made = { id: 'new', settings: [] }
    expect(newSetupSteps(setups, { ...made, afterId: 'top' })).toEqual([
      { kind: 'addSetup', direction: STAND_IN, id: 'new', index: 1 },
    ])
    expect(newSetupSteps(setups, { ...made, afterId: 'gone' })).toEqual([
      { kind: 'addSetup', direction: STAND_IN, id: 'new' },
    ])
  })
})

describe('previewNewSetup', () => {
  it('shows the setup it copies, with the settings held, facing the stand-in', () => {
    const draft = draftOf([setupOf('top', { machineProfileId: 'mill' })])
    const preview = previewNewSetup(draft, { id: 'new', afterId: 'top', settings: [unheld] }, rules)
    expect(preview?.setup).toMatchObject({
      id: 'new',
      machineProfileId: 'mill',
      workholding: 'thinAir',
      direction: STAND_IN,
    })
    expect(preview?.settings).toEqual([unheld])
    // Shown only: nothing is added to the draft.
    expect(draft.setups).toHaveLength(1)
  })

  it('makes each setting of the setup as the ones before it leave it', () => {
    const seen: Array<string | undefined> = []
    const reading: SetupSetting = (setupId, setup) => {
      seen.push(setup?.workholding)
      return tilting(setupId, setup)
    }
    previewNewSetup(
      draftOf([setupOf('top')]),
      { id: 'new', afterId: 'top', settings: [unheld, reading] },
      rules,
    )
    expect(seen).toEqual(['thinAir'])
  })

  it('leaves out a setting refused as the setup it copies changes, and has it back once undone', () => {
    const named: SetupSetting = (id) => ({ kind: 'rename', id, name: 'Back' })
    const made = { id: 'new', afterId: 'top', settings: [tilting, named] }
    const before = draftOf([setupOf('top')])
    // On a vacuum table, which tilts none, so is the setup copying it: 3+2 is refused there.
    const changed = applyDraftAction(
      before,
      {
        kind: 'setWorkholding',
        setupId: 'top',
        workholding: 'vacuumTable',
        processes: ['3axis', '3+2'],
      },
      rules,
    )
    if ('refused' in changed) {
      throw new Error(changed.refused.kind)
    }
    expect(previewNewSetup(before, made, rules)).toMatchObject({
      setup: { process: '3+2', name: 'Back' },
      settings: [tilting, named],
    })
    // The setting after it still applies.
    expect(previewNewSetup(changed.draft, made, rules)).toMatchObject({
      setup: { process: '3axis', workholding: 'vacuumTable', name: 'Back' },
      settings: [named],
    })
    expect(previewNewSetup(before, made, rules)?.settings).toEqual([tilting, named])
  })

  it('is null where no setup can be added', () => {
    const draft = draftOf([setupOf('new')])
    expect(previewNewSetup(draft, { id: 'new', afterId: null, settings: [] }, rules)).toBeNull()
  })
})
