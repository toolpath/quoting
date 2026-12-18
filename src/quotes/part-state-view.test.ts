import { describe, expect, it } from 'vitest'
import type { PartState } from '@toolpath/quoting'
import {
  OUT_OF_CREDIT,
  PART_BODY_LOST,
  RATE_LIMITED,
  STOCK_BODY_LOST,
} from '@toolpath/quoting/inputs'
import {
  NO_PART_MARKED,
  TRY_AGAIN_TIP,
  NOT_QUOTED,
  PLAN_EDITED,
  statusOf,
  unmadeLabel,
  viewOf,
} from './part-state-view'

const priced = (edited = false): PartState => ({ kind: 'priced', review: 'new', edited })

describe('what a part’s state shows', () => {
  it('waits, with a spinner and no figures, while Toolpath works on a part with no times', () => {
    for (const state of [{ kind: 'analyzing' }, { kind: 'planning' }] as const) {
      expect(viewOf(state)).toMatchObject({
        status: { mark: 'waiting' },
        figures: 'waiting',
        estimate: 'waiting',
        retry: false,
      })
    }
  })

  it('says the file is being read while Toolpath inspects it for its bodies', () => {
    expect(viewOf({ kind: 'inspecting' })).toEqual({
      status: {
        mark: 'waiting',
        label: 'Reading the file…',
        warning: null,
        tip: 'Reading the file for its solid bodies',
      },
      figures: 'waiting',
      estimate: 'waiting',
      retry: false,
      note: null,
      docs: null,
    })
  })

  it('warns of a file that could not be read, saying why, with Try again', () => {
    const error = 'Toolpath found no solid body in this file.'
    expect(viewOf({ kind: 'inspection_failed', error })).toEqual({
      status: {
        mark: 'warning',
        label: 'File not read',
        warning: 'File not read',
        tip: `${error} Try again reads the file again and sends its parts to Toolpath, which can be billed.`,
      },
      figures: 'none',
      estimate: 'failed',
      retry: true,
      note: error,
      docs: 'troubleshooting#file-not-read',
    })
  })

  it('says Planning until the plan lands, then Calculating times', () => {
    expect(viewOf({ kind: 'planning' }).status.label).toBe('Planning…')
    expect(viewOf({ kind: 'planning' }, true).status.label).toBe('Calculating times…')
    expect(viewOf({ kind: 'updating' }, true).status.label).toBe('Calculating times…')
  })

  it('keeps the last price, greyed, while an edited plan is updating or was refused', () => {
    expect(viewOf({ kind: 'updating' })).toMatchObject({
      status: { mark: 'waiting', label: 'Updating…' },
      figures: 'stale',
      estimate: 'stale',
      retry: false,
    })
    expect(viewOf({ kind: 'update_failed', error: 'No.' })).toMatchObject({
      status: { mark: 'warning', label: 'Update failed' },
      figures: 'stale',
      estimate: 'stale',
      retry: true,
    })
  })

  it('offers Try again wherever Toolpath refused, lost or could not read the part', () => {
    expect(viewOf({ kind: 'plan_failed', error: 'No.' })).toMatchObject({
      status: { label: 'Calculation failed' },
      figures: 'none',
      estimate: 'failed',
      retry: true,
    })
    expect(viewOf({ kind: 'analysis_failed', error: 'No.' }).retry).toBe(true)
    expect(viewOf({ kind: 'gone' }).retry).toBe(true)
    expect(viewOf({ kind: 'plan_failed', error: 'No.' }).status.tip).toBe(
      'No. Try again sends the part to Toolpath again, which can be billed.',
    )
  })

  it('says on every failed part that Try again goes to Toolpath again and can be billed', () => {
    const tips = [
      viewOf({ kind: 'analysis_failed', error: 'No.' }).status.tip,
      viewOf({ kind: 'plan_failed', error: 'No.' }).status.tip,
      viewOf({ kind: 'update_failed', error: 'No.' }).status.tip,
      viewOf({ kind: 'gone' }).status.tip,
    ]
    for (const tip of tips) {
      expect(tip).toMatch(/Try again .*Toolpath.*can be billed\.$/)
    }
    expect(TRY_AGAIN_TIP).toBe('Sends the part to Toolpath again, which can be billed')
    expect(TRY_AGAIN_TIP.length).toBeLessThanOrEqual(80)
  })

  it('says a part out of credit is, with Try again and where to read more', () => {
    for (const kind of ['plan_failed', 'update_failed', 'analysis_failed'] as const) {
      const view = viewOf({ kind, error: OUT_OF_CREDIT })
      expect(view.retry).toBe(true)
      expect(view.docs).toBe('troubleshooting#out-of-credit')
      expect(view.status.tip).toBe(
        'Out of Toolpath credits. Add credits, then Try again (can be billed).',
      )
      expect(view.status.tip!.length).toBeLessThanOrEqual(80)
    }
    expect(viewOf({ kind: 'plan_failed', error: OUT_OF_CREDIT }).note).toBe(OUT_OF_CREDIT)
    // Its words alone: the prefix an edited plan's failure takes would run past a slot item.
    const updated = viewOf({ kind: 'update_failed', error: OUT_OF_CREDIT }).note!
    expect(updated).toBe(OUT_OF_CREDIT)
    expect(updated.length).toBeLessThanOrEqual(120)
  })

  it('says a part whose request was slowed down is, apart from any other failure', () => {
    const view = viewOf({ kind: 'plan_failed', error: RATE_LIMITED })
    expect(view.retry).toBe(true)
    expect(view.docs).toBe('troubleshooting#part-failed')
    expect(view.note).toBe(RATE_LIMITED)
    expect(view.status.tip).toBe(
      'Too many requests to Toolpath. Wait a minute, then Try again (can be billed).',
    )
    expect(view.status.tip!.length).toBeLessThanOrEqual(80)
  })

  it('links the part-failed entry from any other failure, and nothing from a part that works', () => {
    expect(viewOf({ kind: 'plan_failed', error: 'No.' }).docs).toBe('troubleshooting#part-failed')
    expect(viewOf({ kind: 'update_failed', error: 'No.' }).docs).toBe('troubleshooting#part-failed')
    expect(viewOf({ kind: 'analysis_failed', error: 'No.' }).docs).toBe(
      'troubleshooting#part-failed',
    )
    expect(viewOf({ kind: 'gone' }).docs).toBe('troubleshooting#part-failed')
    for (const state of [{ kind: 'planning' }, { kind: 'updating' }, priced()] as const) {
      expect(viewOf(state).docs).toBeNull()
    }
  })

  it('offers no Try again where Toolpath failed it for good, and says only what to change', () => {
    expect(viewOf({ kind: 'plan_failed', error: STOCK_BODY_LOST })).toMatchObject({
      status: { label: 'Calculation failed', tip: STOCK_BODY_LOST },
      retry: false,
    })
    expect(viewOf({ kind: 'update_failed', error: PART_BODY_LOST })).toMatchObject({
      status: { label: 'Update failed', tip: PART_BODY_LOST },
      retry: false,
    })
  })

  it('marks an edited plan as changed — not a warning — over New, its price out of date', () => {
    expect(viewOf(priced(true))).toMatchObject({
      status: { mark: 'changed', label: null, warning: 'Plan edited' },
      figures: 'stale',
      estimate: 'stale',
    })
    expect(viewOf(priced(true)).status.tip).toContain(PLAN_EDITED.slice(1))
    expect(viewOf(priced())).toMatchObject({ status: { mark: 'stage' }, figures: 'shown' })
  })

  it('says why an estimate is out of date as its condition, naming no control on another page', () => {
    expect(viewOf(priced(true)).note).toBe(
      'The estimate is from an earlier plan: the edited plan is not planned yet',
    )
    expect(viewOf({ kind: 'updating' }).note).toBe(
      'Planning the edited plan: the last price stands until it lands',
    )
    expect(viewOf({ kind: 'update_failed', error: 'No.' }).note).toBe(
      'The edited plan was not taken: No.',
    )
    for (const state of [
      priced(true),
      { kind: 'updating' },
      { kind: 'update_failed', error: 'No.' },
    ] as const) {
      expect(viewOf(state).note).not.toMatch(/Plan page|Request plan|^Toolpath is|This is/)
      expect(viewOf(state, true).note!.length).toBeLessThanOrEqual(120)
    }
  })
})

describe('a part not marked', () => {
  /** The upload's row of a file with no part marked, taken off its hold as Toolpath leaves it. */
  const upload = {
    state: { kind: 'analysis_failed', error: 'Not marked as a part.' } as PartState,
    planned: false,
    unmarked: true,
    count: 0,
  }

  it('is not quoted, not failed and not made', () => {
    expect(unmadeLabel(upload)).toBe(NOT_QUOTED)
    expect(unmadeLabel({ count: 0, unmarked: false })).toBe('Not made')
    expect(unmadeLabel({ count: 2, unmarked: false })).toBeNull()
  })

  it('stands for an assembly with no part marked as that, never as its upload’s failure', () => {
    expect(statusOf(upload)).toEqual({
      mark: 'unmarked',
      label: NO_PART_MARKED,
      warning: null,
      tip: 'No body is marked as a part: nothing of the file is quoted',
    })
    expect(statusOf({ ...upload, unmarked: false })).toMatchObject({
      mark: 'warning',
      label: 'Analysis failed',
    })
  })
})
