import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { followedJobs, openStreams } from '../lib/job-stream'
import { reconcile } from '../lib/part-pipeline'
import { followRevisions } from './part-events'
import type * as EngineModule from '../lib/engine'
import type * as ShapeMeshesModule from '../lib/shape-meshes'
import type * as PartPipelineModule from '../lib/part-pipeline'

/*
  The wiring from a job's news to the quote's stream, with the real job streams, `reconcile` and
  `followRevisions`: a `job` event on a fake Engine stream wakes the quote's stream, whose look moves
  the part on. Only the Engine, and the database, are fakes.
*/

interface FakeStream {
  jobId: string
  signal: AbortSignal
  send: (status: string) => void
}

const mocks = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  opened: [] as Array<FakeStream>,
  /** Whether a stream opened says nothing at first, as one Toolpath is slow on. */
  silent: false,
  getJob: vi.fn(),
  measureNow: vi.fn(),
}))
/** A job's event stream, as the SDK opens it: as Toolpath does, its first event is the job as it stands. */
const openJobEvents = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = input instanceof Request ? input.url : String(input)
  const jobId = /\/v1\/jobs\/([^/]+)\/events$/.exec(url)?.[1]
  if (!jobId) {
    throw new Error(`Nothing else is asked of Toolpath here: ${url}`)
  }
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c
    },
  })
  const send = (status: string) =>
    controller.enqueue(
      new TextEncoder().encode(
        `event: job\ndata: ${JSON.stringify({ jobUuid: jobId, status, error: null })}\n\n`,
      ),
    )
  mocks.opened.push({ jobId, signal: init?.signal ?? new AbortController().signal, send })
  if (!mocks.silent) {
    send('running')
  }
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}
vi.mock('../lib/engine', async (importOriginal) => ({
  ...(await importOriginal<typeof EngineModule>()),
  getJob: mocks.getJob,
  getEnginePlan: async () => null,
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: vi.fn() }))
// No shapes on the revisions: their meshes are `part-events.test.ts`'s.
vi.mock('../lib/shape-meshes', async (importOriginal) => ({
  ...(await importOriginal<typeof ShapeMeshesModule>()),
  revisionShapeMeshes: async () => [],
}))
vi.mock('../lib/workspace-records', () => ({
  findWorkspacePart: async () => (mocks.row ? { ...mocks.row } : null),
}))
vi.mock('../lib/part-measurements', () => ({ measureNow: mocks.measureNow }))
vi.mock('../lib/baseline-holds', () => ({ withHolds: (baseline: unknown) => baseline }))
vi.mock('../lib/part-artifacts', () => ({
  jsonBytes: () => new Uint8Array(),
  storePartArtifact: vi.fn(),
}))
vi.mock('../lib/part-dfm', () => ({
  checkPartOrNull: vi.fn(),
  recheckChangedRules: vi.fn(),
  withAdjustments: (baseline: unknown) => baseline,
}))
vi.mock('../lib/profiles', () => ({ planOptionsFor: vi.fn() }))
vi.mock('../lib/revision-holds', () => ({ holdRevision: vi.fn(), unsendRevision: vi.fn() }))
vi.mock('../lib/part-pipeline', async (importOriginal) => ({
  ...(await importOriginal<typeof PartPipelineModule>()),
  // What the stream sends of a part, reduced to its pipeline: standings read tables of their own.
  partStandingsFor: async (parts: Array<{ id: string; pipeline: string }>) =>
    new Map(parts.map((part) => [part.id, { state: { kind: part.pipeline } }])),
}))
vi.mock('../data/entities/part', () => {
  // The quote stream's query for the revision's parts: the one row.
  const query = {
    innerJoinAndSelect: () => query,
    innerJoin: () => query,
    where: () => query,
    andWhere: () => query,
    getMany: async () => (mocks.row ? [{ ...mocks.row }] : []),
  }
  return { Part: Object.assign(class Part {}, { createQueryBuilder: () => query }) }
})
vi.mock('../data/entities/part-estimate', () => ({ PartEstimate: class PartEstimate {} }))
vi.mock('../data/entities/part-plan-draft', () => ({ PartPlanDraft: class PartPlanDraft {} }))
vi.mock('../data/db', () => ({
  // A pipeline move lands on the one row, as the compare-and-set would.
  getDb: async () => ({
    manager: {
      update: async (_entity: unknown, _where: unknown, to: Record<string, unknown>) => {
        mocks.row = { ...mocks.row, ...to }
        return { affected: 1 }
      },
    },
  }),
}))

const followed = { workspaceId: 'workspace-1', revisionIds: ['rev-1'], apiKey: 'tp_key' }

/** Let the streams' reads, and what they answer, run. */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** The streams opened, by job. */
const opened = () => mocks.opened.map(({ jobId }) => jobId)

beforeEach(() => {
  mocks.opened = []
  mocks.silent = false
  mocks.getJob.mockReset()
  mocks.measureNow.mockResolvedValue(undefined)
  mocks.row = {
    id: 'part-1',
    pipeline: 'analyzing',
    pipelineJobId: 'job-analysis',
    planJobId: 'job-plan',
    planId: 'plan-1',
    plannedJobId: null,
    directionsJobId: null,
    pipelineChangedAt: new Date(),
    length: null,
    assemblyId: 'part-1',
    shapeCount: 1,
    countOverride: null,
    assembly: { stage: 'setup', completedAt: null, quantity: 1, noQuote: false },
  }
  vi.stubGlobal('fetch', vi.fn(openJobEvents))
})

afterEach(() => {
  const followed = followedJobs()
  vi.unstubAllGlobals()
  if (followed !== 0) {
    throw new Error(`${followed} jobs are still followed after the test`)
  }
})

describe('a job’s news, through to the quote’s stream', () => {
  it('wakes the stream, which moves the part on, follows its next job and lets go of the last', async () => {
    const sent: Array<string> = []
    const closed = new AbortController()
    /** The waits that were not cut short before they began: the stream at rest. */
    let rested = 0
    await followRevisions(
      followed,
      async ({ event, data }) => {
        if (event === 'part') {
          sent.push((data.state as { kind: string }).kind)
        }
      },
      closed.signal,
      // No clock: a wait ends only when the stream is woken, or closed.
      (_ms, signal) =>
        new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve()
            return
          }
          signal.addEventListener('abort', () => resolve())
          rested += 1
          if (rested === 1) {
            // The analysis finishes: its stream says so, and nothing else wakes the stream.
            mocks.opened[0]?.send('succeeded')
          } else {
            closed.abort()
          }
        }),
    )
    expect(sent).toEqual(['analyzing', 'planning'])
    expect(opened()).toEqual(['job-analysis', 'job-plan'])
    expect(mocks.measureNow).toHaveBeenCalled()
    // Heard, never asked: no job read on a timer, nor on a look.
    expect(mocks.getJob).not.toHaveBeenCalled()
  })
})

describe('closing during a look', () => {
  it('stops waiting for a job’s first answer, and lets go of the job', async () => {
    mocks.silent = true
    const closed = new AbortController()
    const sent: Array<unknown> = []
    const following = followRevisions(
      followed,
      async (event) => {
        sent.push(event)
      },
      closed.signal,
      async () => undefined,
    )
    await flush()
    // The look waits on the job's first answer, which does not come.
    expect(opened()).toEqual(['job-analysis'])
    closed.abort()
    // Ended at once, not after the first answer's 30 s.
    await following
    expect(sent).toEqual([])
    expect(mocks.opened[0]?.signal.aborted).toBe(true)
    expect(mocks.row?.pipeline).toBe('analyzing')
  })
})

describe('how long a job is followed', () => {
  it('lets go of a job when the last quote stream showing its part closes', async () => {
    const closed = new AbortController()
    const other = new AbortController()
    const resting = (controller: AbortController) => (_ms: number, signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve())
        controller.signal.addEventListener('abort', () => resolve())
      })
    const first = followRevisions(followed, async () => undefined, closed.signal, resting(closed))
    const second = followRevisions(followed, async () => undefined, other.signal, resting(other))
    await flush()
    // One stream for the job, however many quote streams show its part.
    expect(opened()).toEqual(['job-analysis'])
    closed.abort()
    await first
    expect(mocks.opened[0]?.signal.aborted).toBe(false)
    expect(openStreams()).toBe(1)
    other.abort()
    await second
    expect(mocks.opened[0]?.signal.aborted).toBe(true)
    expect(openStreams()).toBe(0)
    // Nothing more once nobody watches: its news, or its end, starts nothing.
    await flush()
    expect(opened()).toEqual(['job-analysis'])
    expect(mocks.getJob).not.toHaveBeenCalled()
  })

  it('follows a read’s job for the read alone', async () => {
    await reconcile('workspace-1', 'part-1', 'tp_key')
    expect(opened()).toEqual(['job-analysis'])
    expect(mocks.opened[0]?.signal.aborted).toBe(true)
    expect(openStreams()).toBe(0)
  })

  it('opens and asks nothing for a part nobody watches or reads', async () => {
    await flush()
    expect(opened()).toEqual([])
    expect(mocks.getJob).not.toHaveBeenCalled()
  })
})
