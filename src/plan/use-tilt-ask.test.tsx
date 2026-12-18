import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import type { TiltAnswer } from '../common/part-directions'
import { tiltStanding, useTiltAsk } from './use-tilt-ask'

const mocks = vi.hoisted(() => ({ requestTilt: vi.fn() }))
vi.mock('../api', () => ({ requestTilt: mocks.requestTilt }))

const part = { id: 'p1', directionsPending: false } as PartSummary
const reread = { ...part }
const pendingPart = { ...part, directionsPending: true }
const at = (
  maxTiltDeg: number | null,
  tiltDirections: Array<object> = [],
  reportId = 'report-1',
) => ({
  reportId,
  candidateDirections: [{ x: 0, y: 0, z: 1 }],
  maxTiltDeg,
  tiltDirections,
})

describe('tiltStanding', () => {
  it('reads a report served at the tilt or more as in, even with no tilt direction to add', () => {
    expect(tiltStanding(90, at(90, [{ x: 1, y: 0, z: 0 }]), null, part, false, false)).toBe(
      'analyzed',
    )
    // Read for the tilt and finding no tilt direction, or none read: nothing to ask again.
    expect(tiltStanding(90, at(90), null, part, false, false)).toBe('analyzed')
    // A machine tilting less, or the larger 3+2 setup gone: read for more answers for less.
    expect(tiltStanding(45, at(90), null, part, false, false)).toBe('analyzed')
  })

  it('reads a report for less, none, or one kept from before as not asked yet', () => {
    expect(tiltStanding(90, at(30), null, part, false, false)).toBe('unanalyzed')
    expect(tiltStanding(30, at(null), null, part, false, false)).toBe('unanalyzed')
    expect(tiltStanding(30, { candidateDirections: [] }, null, part, false, false)).toBe(
      'unanalyzed',
    )
    // An ask for another tilt says nothing of this one.
    expect(tiltStanding(30, at(null), { needed: 90, state: 'out' }, part, false, false)).toBe(
      'unanalyzed',
    )
  })

  it('judges the report by the tilt the server resolved for the ask', () => {
    // The page read 60; the server's machines say 45, and the report is read at 45.
    const covered = { needed: 60, state: 'covered' as const, resolved: 45, report: at(30) }
    expect(tiltStanding(60, at(45), covered, part, false, false)).toBe('analyzed')
  })

  it('is on its way from the ask until Toolpath is no longer on its way', () => {
    const sent = { needed: 90, state: 'sent' as const, resolved: 90, part }
    expect(tiltStanding(90, at(null), { needed: 90, state: 'out' }, part, false, false)).toBe(
      'analyzing',
    )
    expect(tiltStanding(90, at(null), sent, part, false, false)).toBe('analyzing')
    expect(tiltStanding(90, at(null), sent, pendingPart, false, false)).toBe('analyzing')
    expect(tiltStanding(90, at(null), sent, reread, true, false)).toBe('analyzing')
  })

  it('waits on another analysis until it lands, failed where that one made no report', () => {
    const waiting = {
      needed: 90,
      state: 'waiting' as const,
      resolved: 90,
      part,
      reportId: 'report-1',
    }
    const standing = (report: unknown, now: PartSummary, behind = false) =>
      tiltStanding(90, report, waiting, now, behind, false)
    expect(standing(at(null), part)).toBe('analyzing')
    expect(standing(at(null), pendingPart)).toBe('analyzing')
    expect(standing(at(null), reread, true)).toBe('analyzing')
    // Ended, the part's report still the one held then: that analysis failed.
    expect(standing(at(null), reread)).toBe('failed')
    // A new report, read for less: asked again by itself.
    expect(standing(at(null, [], 'report-2'), reread)).toBe('analyzing')
    expect(standing(at(90, [], 'report-2'), reread)).toBe('analyzed')
  })

  it('fails once the job ended and the report read since serves less, never waiting on', () => {
    const sent = { needed: 90, state: 'sent' as const, resolved: 90, part }
    // Right after a tilt change Toolpath may serve a report for another tilt: the job's end bounds it.
    expect(tiltStanding(90, at(30), sent, reread, false, false)).toBe('failed')
    expect(tiltStanding(90, at(null), sent, reread, false, false)).toBe('failed')
  })

  it('ends a covered answer analyzed once the page’s copy is read again, never failed', () => {
    const stale = at(null)
    const covered = { needed: 90, state: 'covered' as const, resolved: 90, report: stale }
    expect(tiltStanding(90, stale, covered, part, false, false)).toBe('analyzing')
    expect(tiltStanding(90, at(90), covered, reread, false, false)).toBe('analyzed')
  })

  it('fails on a refused ask', () => {
    expect(tiltStanding(90, at(null), { needed: 90, state: 'out' }, part, false, true)).toBe(
      'failed',
    )
  })
})

describe('useTiltAsk', () => {
  const answer = (over: Partial<TiltAnswer>): TiltAnswer => ({
    maxTiltDeg: 90,
    covered: false,
    sent: true,
    directionsPending: true,
    ...over,
  })
  const hook = (props: { part: PartSummary; report: unknown; reportBehind?: boolean }) => {
    const callbacks = { refreshReport: vi.fn(), onChanged: vi.fn(), refuse: vi.fn() }
    const rendered = renderHook(
      ({ part, report, reportBehind }: typeof props) =>
        useTiltAsk({ part, report, reportBehind: reportBehind ?? false, ...callbacks }),
      { initialProps: props },
    )
    return { ...rendered, ...callbacks }
  }

  beforeEach(() => {
    mocks.requestTilt.mockReset()
  })

  it('ends analyzed where the server resolves a larger tilt the report is read at', async () => {
    // Changed elsewhere: the page read 45, the server's machine tilts 60, the report read at 60.
    mocks.requestTilt.mockResolvedValue(
      answer({ maxTiltDeg: 60, covered: true, sent: false, directionsPending: false }),
    )
    const { result, rerender, refreshReport } = hook({ part, report: at(30) })
    act(() => result.current.ensure(45, ['dmu']))
    expect(result.current.standingOf(45)).toBe('analyzing')
    expect(mocks.requestTilt).toHaveBeenCalledWith('p1', ['dmu'])
    await waitFor(() => expect(refreshReport).toHaveBeenCalledOnce())
    rerender({ part, report: at(60) })
    expect(result.current.standingOf(45)).toBe('analyzed')
  })

  it('reads the page’s stale copy again after a not-pending answer, then ends analyzed', async () => {
    mocks.requestTilt.mockResolvedValue(
      answer({ covered: true, sent: false, directionsPending: false }),
    )
    const stale = at(null)
    const { result, rerender, refreshReport } = hook({ part, report: stale })
    act(() => result.current.ensure(90, ['dmu']))
    await waitFor(() => expect(refreshReport).toHaveBeenCalledOnce())
    expect(result.current.standingOf(90)).toBe('analyzing')
    rerender({ part, report: at(90) })
    expect(result.current.standingOf(90)).toBe('analyzed')
    // Never asked again: the report answers.
    act(() => result.current.ensure(90, ['dmu']))
    expect(mocks.requestTilt).toHaveBeenCalledOnce()
  })

  it('asks once while on its way, and after it failed only on Retry', async () => {
    mocks.requestTilt.mockResolvedValue(answer({}))
    const { result, rerender, onChanged } = hook({ part, report: at(null) })
    act(() => result.current.ensure(90, ['dmu']))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    act(() => result.current.ensure(90, ['dmu']))
    expect(mocks.requestTilt).toHaveBeenCalledOnce()
    // The job ended, the report read since still for none: failed, and never asked again by Add
    // features or an edit, each a metered analysis; Retry asks again.
    rerender({ part: reread, report: at(null) })
    expect(result.current.standingOf(90)).toBe('failed')
    act(() => result.current.ensure(90, ['dmu']))
    expect(mocks.requestTilt).toHaveBeenCalledOnce()
    act(() => result.current.retry(90, ['dmu']))
    await waitFor(() => expect(mocks.requestTilt).toHaveBeenCalledTimes(2))
  })

  it('says a refusal, failed, and asks again on Retry', async () => {
    mocks.requestTilt.mockRejectedValueOnce(new Error('Toolpath is down.'))
    const { result, refuse } = hook({ part, report: at(null) })
    act(() => result.current.ensure(90, ['dmu']))
    await waitFor(() => expect(refuse).toHaveBeenCalledWith('Toolpath is down.'))
    expect(result.current.standingOf(90)).toBe('failed')
    expect(result.current.refusal).toBe('Toolpath is down.')
    // Add features or an edit leaves a refused ask as it is.
    act(() => result.current.ensure(90, ['dmu']))
    expect(mocks.requestTilt).toHaveBeenCalledOnce()
    expect(result.current.refusal).toBe('Toolpath is down.')
    mocks.requestTilt.mockResolvedValue(answer({}))
    act(() => result.current.retry(90, ['dmu']))
    expect(result.current.refusal).toBeNull()
    expect(result.current.standingOf(90)).toBe('analyzing')
  })

  it('asks again by itself once another analysis it waited on lands without the tilt', async () => {
    mocks.requestTilt.mockResolvedValueOnce(answer({ sent: false })).mockResolvedValue(answer({}))
    const { result, rerender, onChanged } = hook({ part: pendingPart, report: at(null) })
    act(() => result.current.ensure(90, ['dmu']))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    expect(result.current.standingOf(90)).toBe('analyzing')
    rerender({ part: reread, report: at(null, [], 'report-2') })
    await waitFor(() => expect(mocks.requestTilt).toHaveBeenCalledTimes(2))
    expect(mocks.requestTilt).toHaveBeenLastCalledWith('p1', ['dmu'])
  })

  it('asks nothing where the analysis it waited on failed, until Retry', async () => {
    mocks.requestTilt.mockResolvedValueOnce(answer({ sent: false })).mockResolvedValue(answer({}))
    const { result, rerender, onChanged } = hook({ part: pendingPart, report: at(null) })
    act(() => result.current.ensure(90, ['dmu']))
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    // Ended and its report read: the one held before, so nothing was analyzed.
    rerender({ part: reread, report: at(null) })
    expect(result.current.standingOf(90)).toBe('failed')
    act(() => result.current.ensure(90, ['dmu']))
    await act(async () => undefined)
    expect(mocks.requestTilt).toHaveBeenCalledOnce()
    act(() => result.current.retry(90, ['dmu']))
    expect(result.current.standingOf(90)).toBe('analyzing')
    await waitFor(() => expect(mocks.requestTilt).toHaveBeenCalledTimes(2))
  })

  describe('a tilt wanted while a request for another is out', () => {
    /** The first request, answered or refused when the test says. */
    const held = () => {
      const settle = { answer: (_: TiltAnswer) => {}, refuse: (_: Error) => {} }
      mocks.requestTilt.mockImplementationOnce(
        () =>
          new Promise<TiltAnswer>((resolve, reject) => {
            settle.answer = resolve
            settle.refuse = reject
          }),
      )
      return settle
    }

    it('sends it once the request settles, with its own machines, never unanalyzed meanwhile', async () => {
      const first = held()
      mocks.requestTilt.mockResolvedValue(answer({ maxTiltDeg: 90 }))
      const { result } = hook({ part, report: at(null) })
      act(() => result.current.ensure(30, ['mill30']))
      act(() => result.current.ensure(90, ['mill90']))
      expect(mocks.requestTilt).toHaveBeenCalledOnce()
      expect(result.current.standingOf(90)).toBe('analyzing')
      await act(async () => first.answer(answer({ maxTiltDeg: 30 })))
      expect(mocks.requestTilt.mock.calls).toEqual([
        ['p1', ['mill30']],
        ['p1', ['mill90']],
      ])
      expect(result.current.standingOf(90)).toBe('analyzing')
    })

    it('sends nothing more where the answer covers it', async () => {
      const first = held()
      const { result, rerender } = hook({ part, report: at(null) })
      act(() => result.current.ensure(90, ['mill90']))
      act(() => result.current.ensure(30, ['mill30']))
      await act(async () => first.answer(answer({ maxTiltDeg: 90 })))
      expect(mocks.requestTilt).toHaveBeenCalledOnce()
      expect(result.current.standingOf(30)).toBe('analyzing')
      rerender({ part: reread, report: at(90, [], 'report-2') })
      expect(result.current.standingOf(30)).toBe('analyzed')
    })

    it('sends nothing more where the first is wanted again before the answer', async () => {
      const first = held()
      const { result } = hook({ part, report: at(null) })
      act(() => result.current.ensure(30, ['mill30']))
      act(() => result.current.ensure(90, ['mill90']))
      act(() => result.current.ensure(30, ['mill30']))
      await act(async () => first.answer(answer({ maxTiltDeg: 30 })))
      expect(mocks.requestTilt).toHaveBeenCalledOnce()
    })

    it('sends it where the first was refused', async () => {
      const first = held()
      mocks.requestTilt.mockResolvedValue(answer({ maxTiltDeg: 90 }))
      const { result, refuse } = hook({ part, report: at(null) })
      act(() => result.current.ensure(30, ['mill30']))
      act(() => result.current.ensure(90, ['mill90']))
      await act(async () => first.refuse(new Error('Toolpath is down.')))
      expect(mocks.requestTilt).toHaveBeenLastCalledWith('p1', ['mill90'])
      expect(refuse).not.toHaveBeenCalled()
      expect(result.current.refusal).toBeNull()
      expect(result.current.standingOf(90)).toBe('analyzing')
    })
  })
})
