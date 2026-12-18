import { describe, expect, it } from 'vitest'
import type { Part } from '../data/entities/part'
import { partDebugOf } from './part-debug'
import { partFingerprint } from './plan-hash'

const part = {
  id: 'p-1',
  pipeline: 'ready',
  pipelineError: null,
  runFingerprint: null,
  plannedJobId: 'job-2',
  pipelineJobId: 'job-2',
  planJobId: 'job-1',
  analysisJobId: 'job-0',
  directionsJobId: null,
  machiningStock: null,
  materialId: 'm-1',
  machineProfileId: null,
  toolCrib: [],
} as unknown as Part
/** Its assembly, in Review Plan with nothing approved. */
const review = { stage: 'review', approved: false } as const
/** Its draft as planned, saved three times. */
const draft = {
  setups: [],
  mayAddSetups: true,
  doneRegions: [],
  doneKernelVersion: null,
  kernelVersion: 'k1',
  version: 3,
}

describe('partDebugOf', () => {
  it('reads the part’s standing, its fingerprints as the quote reads them, its draft and its jobs', () => {
    const current = partFingerprint(part, draft)
    const facts = partDebugOf(
      { ...part, runFingerprint: current } as Part,
      draft,
      {
        baseline: { fingerprint: current, planId: 'plan-1' },
      },
      review,
    )
    expect(facts).toMatchObject({
      stage: 'review',
      pipeline: 'ready',
      state: { kind: 'priced', edited: false, review: 'new' },
      plan: 'available',
      estimate: 'available',
      planned: true,
      fingerprints: {
        current,
        run: current,
        baseline: current,
        withoutPlan: false,
        planId: 'plan-1',
      },
      draft: { version: 3, changed: false, kernelVersion: 'k1' },
      jobs: { plannedJobId: 'job-2', pipelineJobId: 'job-2', planJobId: 'job-1' },
    })
  })

  it('reads a part with no baseline and no draft: nothing requested, nothing stamped', () => {
    // A run for these inputs, its setups not planned yet.
    const planning = {
      ...part,
      pipeline: 'planning',
      plannedJobId: null,
      runFingerprint: partFingerprint(part, null),
    }
    expect(partDebugOf(planning as Part, { ...draft, version: null }, null, review)).toMatchObject({
      state: { kind: 'planning' },
      plan: 'pending',
      estimate: 'pending',
      fingerprints: { baseline: null, withoutPlan: null, planId: null },
      draft: null,
      planned: false,
    })
  })

  it('reads inputs changed since the times as edited, the draft changed and nothing available', () => {
    const facts = partDebugOf(
      { ...part, runFingerprint: 'old' } as Part,
      draft,
      {
        baseline: { fingerprint: 'old', withoutPlan: true },
      },
      { stage: 'review', approved: true },
    )
    expect(facts.state).toMatchObject({ kind: 'priced', edited: true })
    expect(facts.draft?.changed).toBe(true)
    expect(facts.fingerprints.withoutPlan).toBe(true)
    expect(facts.plan).toBe('not-requested')
  })

  it('reads a failed run of other inputs than these as the times of these, as the quote does', () => {
    const current = partFingerprint(part, draft)
    const stale = {
      ...part,
      pipeline: 'plan_failed',
      pipelineError: 'no',
      runFingerprint: 'fp-failed',
    }
    const facts = partDebugOf(
      stale as Part,
      draft,
      {
        baseline: { fingerprint: current },
      },
      review,
    )
    expect(facts).toMatchObject({
      state: { kind: 'priced', edited: false },
      plan: 'available',
      estimate: 'available',
    })
  })
})
