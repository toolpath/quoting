import { describe, expect, it } from 'vitest'
import { estimateActions, type EstimateStanding } from './estimate-actions'

const on = { export: () => undefined, back: () => undefined, confirm: () => undefined }
const READY: EstimateStanding = {
  stage: 'estimate',
  locked: false,
  hasTimes: true,
  stale: false,
  busy: false,
}
const reasons = (standing: Partial<EstimateStanding>) =>
  Object.fromEntries(
    estimateActions({ ...READY, ...standing }, on).map((action) => [action.key, action.disabled]),
  )

describe('the Estimate page’s actions', () => {
  it('offers all three in Estimate with times, Confirm the one way on', () => {
    const actions = estimateActions(READY, on)
    expect(actions.map((action) => action.label)).toEqual([
      'Export CSV',
      'Back to Review Plan',
      'Confirm estimate',
    ])
    expect(actions.map((action) => action.primary ?? false)).toEqual([false, false, true])
    expect(reasons({})).toEqual({ export: null, back: null, confirm: null })
  })

  it('exports and confirms nothing for a part counted 0, which is not made; Back is its assembly’s', () => {
    expect(reasons({ made: false })).toEqual({
      export: 'Not made: the part is counted 0 per assembly',
      back: null,
      confirm: 'Not made: the part is counted 0 per assembly',
    })
  })

  it('needs times to export or confirm; Back does not', () => {
    expect(reasons({ hasTimes: false })).toEqual({
      export: 'The estimate needs its times first',
      back: null,
      confirm: 'The estimate needs its times first',
    })
    expect(reasons({ stale: true })).toMatchObject({
      export: 'The estimate is of an earlier plan',
      back: null,
      confirm: 'The estimate is of an earlier plan',
    })
  })

  it('exports and confirms nothing while the newest calculation is read; Back stays', () => {
    expect(reasons({ reading: true })).toEqual({
      export: 'The estimate is being read again',
      back: null,
      confirm: 'The estimate is being read again',
    })
  })

  it('moves nothing on a closed revision, but still exports', () => {
    expect(reasons({ locked: true })).toEqual({
      export: null,
      back: 'Read-only revision',
      confirm: 'Read-only revision',
    })
  })

  it('moves nothing from Quote, where the estimate is approved already', () => {
    expect(reasons({ stage: 'quote' })).toEqual({
      export: null,
      back: 'Approved: the part moves back from the quote’s lanes',
      confirm: 'Approved: the part moves back from the quote’s lanes',
    })
    expect(reasons({ stage: 'review' })).toMatchObject({ back: 'The part is not in Estimate' })
  })

  it('says the assembly where a split one moves whole', () => {
    expect(reasons({ stage: 'review', subject: 'assembly' })).toMatchObject({
      back: 'The assembly is not in Estimate',
    })
    expect(reasons({ stage: 'quote', subject: 'assembly' })).toMatchObject({
      back: 'Approved: the assembly moves back from the quote’s lanes',
    })
  })

  it('says what Confirm does, and points Back and Confirm at the last move’s error', () => {
    const actions = estimateActions({ ...READY, subject: 'assembly', describedBy: 'error' }, on)
    expect(actions.find((action) => action.key === 'confirm')?.tip).toBe(
      'Approves the estimate and moves the assembly to Quote',
    )
    expect(Object.fromEntries(actions.map((action) => [action.key, action.describedBy]))).toEqual({
      export: undefined,
      back: 'error',
      confirm: 'error',
    })
  })

  it('starts no second move while one is out', () => {
    expect(reasons({ busy: true })).toEqual({
      export: null,
      back: 'Waiting on the last request',
      confirm: 'Waiting on the last request',
    })
  })
})
