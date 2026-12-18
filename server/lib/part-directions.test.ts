import { IsNull } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { matchDirection } from '@toolpath/plan'
import { requestDirections, requestTilt } from './part-directions'
import { UNMADE } from './part-pipeline'
import type * as PartPipeline from './part-pipeline'

const mocks = vi.hoisted(() => ({
  findWorkspacePart: vi.fn(),
  getPartReport: vi.fn(),
  readPartArtifact: vi.fn(),
  analyzeDirections: vi.fn(),
  analyzeTilt: vi.fn(),
  findMany: vi.fn(),
  holdRevision: vi.fn(),
  findOne: vi.fn(),
  update: vi.fn<(entity: unknown, where: unknown, set: unknown) => Promise<unknown>>(),
}))
vi.mock('./workspace-records', () => ({ findWorkspacePart: mocks.findWorkspacePart }))
vi.mock('./part-artifacts', () => ({ readPartArtifact: mocks.readPartArtifact }))
vi.mock('./part-pipeline', async (importOriginal) => {
  const { hasPlanned, namedKey, toolpathHas, UNMADE } = await importOriginal<typeof PartPipeline>()
  return { hasPlanned, namedKey, toolpathHas, UNMADE }
})
vi.mock('./revision-holds', () => ({ holdRevision: mocks.holdRevision }))
vi.mock('./engine', () => ({
  getPartReport: mocks.getPartReport,
  analyzeDirections: mocks.analyzeDirections,
  analyzeTilt: mocks.analyzeTilt,
}))
vi.mock('./profiles', () => ({ machineProfiles: { findMany: mocks.findMany } }))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
vi.mock('../data/db', () => {
  const manager = { findOne: mocks.findOne, update: mocks.update }
  return {
    getDb: async () => ({
      transaction: async (run: (m: typeof manager) => unknown) => run(manager),
    }),
  }
})

const top = { x: 0, y: 0, z: 1 }
const side = { x: 1, y: 0, z: 0 }
const back = { x: 0, y: -1, z: 0 }
const part = {
  id: 'part-1',
  revisionId: 'rev-1',
  enginePartId: 'engine-1',
  assembly: { stage: 'setup' },
  pipeline: 'ready',
  directionsJobId: null,
  directionsAsked: null,
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null as number | null,
}
const ask = (directions: Array<typeof top>) =>
  requestDirections('workspace-1', 'part-1', 'tp_key', directions)
/** The part's row as it stands under the lock, when a request holds its directions. */
const locked = (row: {
  directionsJobId?: string | null
  directionsAsked?: Array<typeof top> | null
}) => {
  mocks.findOne.mockResolvedValue({ ...part, ...row })
}
const updates = () => mocks.update.mock.calls.map(([, where, set]) => [where, set])

beforeEach(() => {
  vi.resetAllMocks()
  mocks.findWorkspacePart.mockResolvedValue(part)
  mocks.holdRevision.mockResolvedValue('open')
  mocks.readPartArtifact.mockResolvedValue(null)
  locked({})
  mocks.update.mockResolvedValue({ affected: 1 })
  // Toolpath detected all three, and analyzed only the top.
  mocks.getPartReport.mockResolvedValue({
    candidateDirections: [top],
    discoveredDirections: [top, side, back],
  })
  mocks.analyzeDirections.mockResolvedValue({ jobId: 'job-directions' })
})

describe('requestDirections', () => {
  it('holds the directions not analyzed yet, then sends them, then waits on the job', async () => {
    expect(await ask([top, side])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).toHaveBeenCalledWith('tp_key', 'engine-1', [side])
    expect(updates()).toEqual([
      [{ id: 'part-1' }, { directionsAsked: [side] }],
      // Against no job as `IS NULL`: a null by value is `= NULL`, which records nothing.
      [{ id: 'part-1', directionsJobId: IsNull() }, { directionsJobId: 'job-directions' }],
    ])
    // Held under the part's row lock, before Toolpath is asked.
    expect(mocks.findOne).toHaveBeenCalledWith(expect.anything(), {
      where: { id: 'part-1' },
      lock: { mode: 'pessimistic_write' },
    })
    expect(mocks.update.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.analyzeDirections.mock.invocationCallOrder[0]!,
    )
  })

  it('validates against the stored report, kept current as each analysis ends, without asking Toolpath', async () => {
    const stored = { candidateDirections: [top], discoveredDirections: [top, side] }
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(stored)).buffer,
      contentType: 'application/json',
    })
    expect(await ask([side])).toEqual({ directionsPending: true })
    expect(mocks.getPartReport).not.toHaveBeenCalled()
    expect(mocks.analyzeDirections).toHaveBeenCalledWith('tp_key', 'engine-1', [side])
  })

  it('sends nothing when every direction is analyzed already', async () => {
    expect(await ask([top])).toEqual({ directionsPending: false })
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('sends nothing for a direction already asked for, and answers that it is pending', async () => {
    // The job has not ended, so the report does not list the side yet: the hold is what says it
    // was sent — from this tab, or another.
    locked({ directionsJobId: 'job-directions', directionsAsked: [side] })
    expect(await ask([side])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()

    // Another direction on top of it is held beside the first, and sent alone.
    expect(await ask([side, back, back])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).toHaveBeenCalledExactlyOnceWith('tp_key', 'engine-1', [back])
    expect(updates()[0]).toEqual([{ id: 'part-1' }, { directionsAsked: [side, back] }])
  })

  it('replaces the job it held the directions against, and leaves one recorded meanwhile', async () => {
    locked({ directionsJobId: 'job-earlier' })
    expect(await ask([side])).toEqual({ directionsPending: true })
    expect(mocks.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'part-1', directionsJobId: 'job-earlier' },
      { directionsJobId: 'job-directions' },
    )

    // Another request's job took its place between the hold and the record: that job's report has
    // this direction too, and the hold keeps it from being sent again, so the part is pending as
    // it stands.
    mocks.update.mockResolvedValue({ affected: 0 })
    expect(await ask([side])).toEqual({ directionsPending: true })
  })

  it('lets go of directions Toolpath would not analyze, passing on why', async () => {
    mocks.analyzeDirections.mockResolvedValue({ status: 402, message: 'Out of credits' })
    // The row as held, then as read back to release: the side was added to one held before.
    mocks.findOne
      .mockResolvedValueOnce({ ...part, directionsAsked: [back] })
      .mockResolvedValueOnce({ ...part, directionsAsked: [back, side] })
    expect(await ask([side])).toEqual({
      error: 'analysis_unavailable',
      status: 402,
      message: 'Out of credits',
    })
    // Held, then released — the ones held before stay — and no job recorded.
    expect(updates()).toEqual([
      [{ id: 'part-1' }, { directionsAsked: [back, side] }],
      [{ id: 'part-1' }, { directionsAsked: [back] }],
    ])
  })

  it('refuses a part Toolpath has, or one past Plan, before anything is sent', async () => {
    mocks.findWorkspacePart.mockResolvedValue({
      ...part,
      pipeline: 'planning',
      pipelineJobId: 'job-1',
      plannedJobId: null,
    })
    expect(await ask([side])).toBe('busy')

    mocks.findWorkspacePart.mockResolvedValue({ ...part, assembly: { stage: 'estimate' } })
    expect(await ask([side])).toBe('not_in_plan')
    expect(mocks.getPartReport).not.toHaveBeenCalled()
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('refuses a part counted 0, before Toolpath is asked or anything is held', async () => {
    const unmade = { error: 'analysis_unavailable', message: UNMADE, status: 409 }
    mocks.findWorkspacePart.mockResolvedValue({ ...part, countOverride: 0 })
    expect(await ask([side])).toEqual(unmade)
    expect(mocks.getPartReport).not.toHaveBeenCalled()

    // Counted 0 between the read and the hold: refused there, holding nothing.
    mocks.findWorkspacePart.mockResolvedValue(part)
    mocks.findOne.mockResolvedValue({ ...part, countOverride: 0 })
    expect(await ask([side])).toEqual(unmade)
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('analyzes a direction while the planned run’s times are on their way, apart from that run', async () => {
    // Planned under the job it waits on: the page edits while the times come, and asks here too.
    const timing = { ...part, pipeline: 'planning', pipelineJobId: 'job-1', plannedJobId: 'job-1' }
    mocks.findWorkspacePart.mockResolvedValue(timing)
    locked({ ...timing })
    expect(await ask([side])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).toHaveBeenCalledWith('tp_key', 'engine-1', [side])
    // Only the directions columns are written: the run's pipeline and fingerprint are its own.
    expect(updates()).toEqual([
      [{ id: 'part-1' }, { directionsAsked: [side] }],
      [{ id: 'part-1', directionsJobId: IsNull() }, { directionsJobId: 'job-directions' }],
    ])
  })

  it('refuses a direction that is not unit length, before anything is held or sent', async () => {
    expect(await ask([{ x: 0, y: 0, z: 0 }])).toBe('not_unit')
    expect(await ask([{ x: 5, y: 0, z: 0 }])).toBe('not_unit')
    // Within Toolpath's 1e-4 of unit length, but Toolpath would normalize it: another token.
    expect(await ask([{ x: 1.00005, y: 0, z: 0 }])).toBe('not_unit')
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('takes a direction made unit length in double precision, as the page sends a pick', async () => {
    const length = Math.hypot(1, 2, 3)
    const normalized = { x: 1 / length, y: 2 / length, z: 3 / length }
    expect(await ask([normalized])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).toHaveBeenCalledWith('tp_key', 'engine-1', [normalized])

    // Every pick the page makes unit length (`matchDirection` with no match) is taken as unit.
    for (let i = 1; i <= 200; i += 1) {
      const raw = {
        x: Math.sin(i * 1.7) * 3,
        y: Math.cos(i * 0.9) - 0.2,
        z: Math.sin(i * 0.31) + 0.1,
      }
      const { direction } = matchDirection([], raw)
      expect(await ask([direction])).not.toBe('not_unit')
    }
  })

  it('refuses a near copy of a direction the part has, not passed back exactly', async () => {
    expect(await ask([{ x: 1 - 1e-16, y: 0, z: 0 }])).toBe('near_known')
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('sends a detected direction exactly as served, though it is near an analyzed one', async () => {
    // 0.3° from the top, which matches first: exact, it is the part's own, not a near copy.
    const angle = (0.3 * Math.PI) / 180
    const nearTop = { x: Math.sin(angle), y: 0, z: Math.cos(angle) }
    mocks.getPartReport.mockResolvedValue({
      candidateDirections: [top],
      discoveredDirections: [top, nearTop],
    })
    expect(await ask([nearTop])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).toHaveBeenCalledWith('tp_key', 'engine-1', [nearTop])
  })

  it('sends a direction Toolpath did not detect too, as asked (D-49)', async () => {
    const tilted = { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 }
    expect(await ask([tilted])).toEqual({ directionsPending: true })
    expect(mocks.analyzeDirections).toHaveBeenCalledWith('tp_key', 'engine-1', [tilted])
    expect(updates()[0]).toEqual([{ id: 'part-1' }, { directionsAsked: [tilted] }])
  })

  it('refuses a closed revision, billing nothing and holding nothing', async () => {
    mocks.holdRevision.mockResolvedValue('locked')
    expect(await ask([side])).toBe('locked')
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('records nothing for a revision closed while Toolpath was asked, and lets the hold go', async () => {
    mocks.holdRevision.mockResolvedValueOnce('open').mockResolvedValueOnce('ordered')
    mocks.findOne
      .mockResolvedValueOnce(part)
      .mockResolvedValueOnce({ ...part, directionsAsked: [side] })
    expect(await ask([side])).toBe('locked')
    // Held, then released: a hold never outlives its job, and no job was recorded.
    expect(updates()).toEqual([
      [{ id: 'part-1' }, { directionsAsked: [side] }],
      [{ id: 'part-1' }, { directionsAsked: [] }],
    ])
  })

  it('waits for a part Toolpath has not analyzed yet', async () => {
    mocks.getPartReport.mockResolvedValue(null)
    expect(await ask([side])).toBe('not_analyzed')
  })
})

describe('requestTilt', () => {
  const MACHINE_30 = '00000000-0000-4000-8000-000000000030'
  const MACHINE_90 = '00000000-0000-4000-8000-000000000090'
  const MACHINE_3AXIS = '00000000-0000-4000-8000-000000000003'
  const machines = new Map([
    [MACHINE_30, { processes: ['3axis', '3+2'], maxTiltDeg: 30 }],
    // A 3+2 machine stating no tilt tilts 90°.
    [MACHINE_90, { processes: ['3+2'], maxTiltDeg: null }],
    [MACHINE_3AXIS, { processes: ['3axis'], maxTiltDeg: null }],
  ])
  const tilt = (ids: Array<string>) => requestTilt('workspace-1', 'part-1', 'tp_key', ids)
  const readAt = (maxTiltDeg: number | null) =>
    mocks.getPartReport.mockResolvedValue({
      reportId: 'report-1',
      candidateDirections: [top],
      discoveredDirections: [top],
      maxTiltDeg,
      tiltDirections: maxTiltDeg === null ? [] : [side],
    })
  const sent = { covered: false, sent: true, directionsPending: true }

  beforeEach(() => {
    mocks.findMany.mockImplementation(async (_workspace: string, ids: Array<string>) => {
      return new Map(ids.flatMap((id) => (machines.has(id) ? [[id, machines.get(id)!]] : [])))
    })
    readAt(null)
    mocks.analyzeTilt.mockResolvedValue({ jobId: 'job-tilt' })
  })

  it('sends the largest tilt of the machines named, waits on the job, and names the tilt', async () => {
    expect(await tilt([MACHINE_30, MACHINE_90, MACHINE_3AXIS, 'not-a-uuid'])).toEqual({
      maxTiltDeg: 90,
      ...sent,
    })
    expect(mocks.findMany).toHaveBeenCalledWith('workspace-1', [
      MACHINE_30,
      MACHINE_90,
      MACHINE_3AXIS,
    ])
    expect(mocks.analyzeTilt).toHaveBeenCalledExactlyOnceWith(
      'tp_key',
      'engine-1',
      90,
      expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      ),
    )
    // Held under the part's row lock, as a directions ask is.
    expect(mocks.findOne).toHaveBeenCalledWith(expect.anything(), {
      where: { id: 'part-1' },
      lock: { mode: 'pessimistic_write' },
    })
    expect(updates()).toEqual([
      [{ id: 'part-1', directionsJobId: IsNull() }, { directionsJobId: 'job-tilt' }],
    ])
  })

  it('keys each send by the part, the report, the analyses settled and the tilt', async () => {
    await tilt([MACHINE_90])
    await tilt([MACHINE_90])
    await tilt([MACHINE_30])
    mocks.findWorkspacePart.mockResolvedValue({ ...part, directionsVersion: 1 })
    await tilt([MACHINE_90])
    const keys = mocks.analyzeTilt.mock.calls.map((call) => call[3] as string)
    // Asked again before it lands, the same key: Toolpath answers with its job, billing nothing.
    expect(keys[0]).toBe(keys[1])
    // Another tilt, or once an analysis settled without it, another key: a retry sends anew.
    expect(new Set(keys).size).toBe(3)
  })

  it('sends once for asks at once', async () => {
    let land: (value: { jobId: string }) => void = () => undefined
    mocks.analyzeTilt.mockReturnValue(new Promise((resolve) => (land = resolve)))
    const asks = [tilt([MACHINE_90]), tilt([MACHINE_90])]
    await vi.waitFor(() => expect(mocks.analyzeTilt).toHaveBeenCalled())
    land({ jobId: 'job-tilt' })
    expect(await Promise.all(asks)).toEqual([
      { maxTiltDeg: 90, ...sent },
      { maxTiltDeg: 90, ...sent },
    ])
    expect(mocks.analyzeTilt).toHaveBeenCalledOnce()
  })

  it('answers each of two tilts asked at once for itself, keyed apart', async () => {
    // As the part's row reads once the first is recorded: the second waits on that job.
    mocks.update.mockImplementation(async () => {
      locked({ directionsJobId: 'job-tilt' })
      return { affected: 1 }
    })
    const [smaller, larger] = await Promise.all([tilt([MACHINE_30]), tilt([MACHINE_90])])
    expect(smaller).toEqual({ maxTiltDeg: 30, ...sent })
    expect(larger).toEqual({ maxTiltDeg: 90, covered: false, sent: false, directionsPending: true })
    expect(mocks.analyzeTilt).toHaveBeenCalledExactlyOnceWith(
      'tp_key',
      'engine-1',
      30,
      expect.any(String),
    )
  })

  it('sends nothing where the report is read at that tilt or more, even with no tilt direction', async () => {
    readAt(90)
    expect(await tilt([MACHINE_90])).toEqual({
      maxTiltDeg: 90,
      covered: true,
      sent: false,
      directionsPending: false,
    })
    // A smaller tilt asks nothing: a machine tilting less, or the larger setup gone.
    expect(await tilt([MACHINE_30])).toMatchObject({ maxTiltDeg: 30, covered: true, sent: false })
    // Read at the tilt and finding no tilt direction: answered all the same.
    mocks.getPartReport.mockResolvedValue({
      candidateDirections: [top],
      discoveredDirections: [top],
      maxTiltDeg: 90,
      tiltDirections: [],
    })
    expect(await tilt([MACHINE_90])).toMatchObject({ covered: true, sent: false })
    expect(mocks.analyzeTilt).not.toHaveBeenCalled()
  })

  it('sends for a larger tilt than the report was read at', async () => {
    readAt(30)
    expect(await tilt([MACHINE_90])).toEqual({ maxTiltDeg: 90, ...sent })
  })

  it('reads a stored report kept from before tilt as read for none', async () => {
    const stored = { candidateDirections: [top], discoveredDirections: [top] }
    mocks.readPartArtifact.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify(stored)).buffer,
      contentType: 'application/json',
    })
    expect(await tilt([MACHINE_30])).toEqual({ maxTiltDeg: 30, ...sent })
    expect(mocks.getPartReport).not.toHaveBeenCalled()
  })

  it('waits on an analysis already pending rather than taking its place', async () => {
    locked({ directionsJobId: 'job-directions' })
    expect(await tilt([MACHINE_90])).toEqual({
      maxTiltDeg: 90,
      covered: false,
      sent: false,
      directionsPending: true,
    })
    expect(mocks.analyzeTilt).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('answers not sent where another process recorded an analysis between its hold and record', async () => {
    mocks.update.mockResolvedValue({ affected: 0 })
    expect(await tilt([MACHINE_90])).toEqual({
      maxTiltDeg: 90,
      covered: false,
      sent: false,
      directionsPending: true,
    })
  })

  it('holds a directions ask landing between its hold and record until the tilt is recorded', async () => {
    let land: (value: { jobId: string }) => void = () => undefined
    mocks.analyzeTilt.mockReturnValue(new Promise((resolve) => (land = resolve)))
    // The row as each hold reads it: the tilt's job, once recorded.
    let recorded: string | null = null
    mocks.findOne.mockImplementation(async () => ({ ...part, directionsJobId: recorded }))
    mocks.update.mockImplementation(async (_entity, _where, set) => {
      const { directionsJobId } = set as { directionsJobId?: string }
      if (directionsJobId) {
        recorded = directionsJobId
      }
      return { affected: 1 }
    })
    const tiltAsk = tilt([MACHINE_90])
    await vi.waitFor(() => expect(mocks.analyzeTilt).toHaveBeenCalled())
    const directionsAsk = requestDirections('workspace-1', 'part-1', 'tp_key', [side])
    await new Promise((resolve) => setTimeout(resolve, 10))
    // Not held, nor sent, while the tilt's send is out.
    expect(mocks.analyzeDirections).not.toHaveBeenCalled()
    land({ jobId: 'job-tilt' })
    expect(await tiltAsk).toMatchObject({ sent: true })
    expect(await directionsAsk).toEqual({ directionsPending: true })
    // Sent after the tilt's, so its report reads the tilt too, and waited on in its place.
    expect(updates()).toEqual([
      [{ id: 'part-1', directionsJobId: IsNull() }, { directionsJobId: 'job-tilt' }],
      [{ id: 'part-1' }, { directionsAsked: [side] }],
      [{ id: 'part-1', directionsJobId: 'job-tilt' }, { directionsJobId: 'job-directions' }],
    ])
  })

  it('never asks for no tilt', async () => {
    expect(await tilt([MACHINE_3AXIS])).toBe('no_tilt')
    expect(await tilt([])).toBe('no_tilt')
    expect(mocks.analyzeTilt).not.toHaveBeenCalled()
  })

  it('is refused as a directions analysis is, billing nothing', async () => {
    mocks.holdRevision.mockResolvedValue('locked')
    expect(await tilt([MACHINE_90])).toBe('locked')
    mocks.findWorkspacePart.mockResolvedValue({ ...part, assembly: { stage: 'review' } })
    expect(await tilt([MACHINE_90])).toBe('not_in_plan')
    mocks.findWorkspacePart.mockResolvedValue({ ...part, countOverride: 0 })
    expect(await tilt([MACHINE_90])).toEqual(expect.objectContaining({ message: UNMADE }))
    mocks.findWorkspacePart.mockResolvedValue({ ...part, pipeline: 'sending' })
    expect(await tilt([MACHINE_90])).toBe('busy')
    mocks.findWorkspacePart.mockResolvedValue(part)
    mocks.getPartReport.mockResolvedValue(null)
    expect(await tilt([MACHINE_90])).toBe('not_analyzed')
    expect(mocks.analyzeTilt).not.toHaveBeenCalled()
  })

  it('passes on what Toolpath refused', async () => {
    mocks.analyzeTilt.mockResolvedValue({ status: 429, message: 'Slow down' })
    expect(await tilt([MACHINE_90])).toEqual({
      error: 'analysis_unavailable',
      status: 429,
      message: 'Slow down',
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })
})
