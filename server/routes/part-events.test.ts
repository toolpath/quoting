import { Hono, type Context } from 'hono'
import { ForeignKey, KeyRejected, VerificationUnavailable } from '../lib/verify-key'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JobWatcher, PartStanding } from '../lib/part-pipeline'
import {
  followRevisions,
  keepAlive,
  stillSignedIn,
  KEEPALIVE_MS,
  registerPartEvents,
  type StreamEvent,
} from './part-events'
import type * as PartPipelineModule from '../lib/part-pipeline'
import type * as ShapeMeshesModule from '../lib/shape-meshes'

const mocks = vi.hoisted(() => ({
  workspaceForRequest: vi.fn(),
  parts: vi.fn<() => Promise<Array<unknown>>>(),
  reconcile: vi.fn<typeof PartPipelineModule.reconcile>(),
  partStandingsFor: vi.fn(),
  releaseJobs: vi.fn<(follower: string, keep?: ReadonlySet<string>) => void>(),
  followJob: vi.fn(),
  /** The revisions' shapes, as the stream reads them: none unless a test says. */
  shapes: vi.fn(),
  landShapeMeshes: vi.fn(),
  askUnaskedShapeMeshes: vi.fn(),
}))
vi.mock('../lib/authorize', () => ({ workspaceForRequest: mocks.workspaceForRequest }))
vi.mock('../lib/part-pipeline', async (importOriginal) => ({
  // The rules for which parts are worth reconciling, and which have an early plan, are the real ones.
  isWaitingPart: (await importOriginal<typeof PartPipelineModule>()).isWaitingPart,
  hasPlanned: (await importOriginal<typeof PartPipelineModule>()).hasPlanned,
  jobsWaitedOn: (await importOriginal<typeof PartPipelineModule>()).jobsWaitedOn,
  resultsVersionOf: (await importOriginal<typeof PartPipelineModule>()).resultsVersionOf,
  reconcile: mocks.reconcile,
  partStandingsFor: mocks.partStandingsFor,
}))
vi.mock('../lib/job-stream', () => ({ followJob: mocks.followJob, releaseJobs: mocks.releaseJobs }))
vi.mock('../lib/shape-meshes', async (importOriginal) => ({
  // Which mesh jobs are still followed is the real rule; the shapes and their landing are the test's.
  meshJobsWaitedOn: (await importOriginal<typeof ShapeMeshesModule>()).meshJobsWaitedOn,
  revisionShapeMeshes: mocks.shapes,
  landShapeMeshes: mocks.landShapeMeshes,
  askUnaskedShapeMeshes: mocks.askUnaskedShapeMeshes,
}))
vi.mock('../data/db', () => ({ getDb: vi.fn() }))
vi.mock('../data/entities/part', () => {
  // The query the stream makes for the revision's parts, answering with what the test sets.
  const query = {
    innerJoinAndSelect: () => query,
    innerJoin: () => query,
    where: () => query,
    andWhere: () => query,
    getMany: () => mocks.parts(),
  }
  return { Part: { createQueryBuilder: () => query } }
})

const followed = { workspaceId: 'workspace-1', revisionIds: ['rev-1'], apiKey: 'tp_key' }
/** The upload's assembly, in Plan Part, one of it: the part alone in it, ×1. */
const ASSEMBLY = {
  stage: 'setup',
  completedAt: null as Date | null,
  quantity: 1,
  noQuote: false,
}
const planning = {
  id: 'part-1',
  assemblyId: 'part-1',
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null as number | null,
  assembly: ASSEMBLY,
  pipeline: 'planning',
  pipelineJobId: 'job-1',
  plannedJobId: null,
  directionsJobId: null,
  length: null,
  stockVersion: 0,
  directionsVersion: 0,
}
const ready = {
  id: 'part-1',
  assemblyId: 'part-1',
  shapeCount: 1,
  stockBodiesTaken: 0,
  countOverride: null as number | null,
  unmarked: false,
  assembly: ASSEMBLY,
  pipeline: 'ready',
  pipelineJobId: null,
  plannedJobId: null,
  directionsJobId: null,
  length: '10.000',
  stockVersion: 0,
  directionsVersion: 0,
}
/** A part's standing, in Plan: its plan and estimate pending while it plans, there once priced. */
const standing = (state: PartStanding['state']): PartStanding => ({
  stage: 'setup',
  state,
  plan: state.kind === 'priced' ? 'available' : 'pending',
  estimate: state.kind === 'priced' ? 'available' : 'pending',
})
const standings = (state: PartStanding['state']) => new Map([['part-1', standing(state)]])
const PLANNING = standing({ kind: 'planning' })
const PRICED = standing({ kind: 'priced', review: 'new', edited: false })

/** The stream's watcher, as it hands it to `reconcile`: its own name, and its wake. */
const WATCHER = {
  follower: expect.stringMatching(/^stream:/),
  onNews: expect.any(Function),
  signal: expect.any(AbortSignal),
}

/** The watcher the stream last reconciled a part for. */
const watcher = (): JobWatcher => {
  const calls = mocks.reconcile.mock.calls
  return calls[calls.length - 1]![3]!
}

/** Follow for this many looks, collecting what was sent: the part events, unless told the kind. */
const follow = async (looks: number, kind: StreamEvent['event'] = 'part') => {
  const sent: Array<unknown> = []
  const controller = new AbortController()
  let looked = 0
  await followRevisions(
    followed,
    async ({ event, data }) => {
      if (event === kind) {
        sent.push(data)
      }
    },
    controller.signal,
    async () => {
      looked += 1
      if (looked >= looks) {
        controller.abort()
      }
    },
  )
  return sent
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspaceForRequest.mockResolvedValue({
    workspace: { id: 'workspace-1' },
    apiKey: 'tp_key',
  })
  mocks.shapes.mockResolvedValue([])
  // Each shape as it was, unless a test lands one.
  mocks.landShapeMeshes.mockImplementation(async (shapes: unknown) => shapes)
})

describe('following a revision', () => {
  it('moves a waiting part on, and sends each part once, then only its news', async () => {
    // Planning on the first look, and on the second; priced and measured on the third.
    mocks.parts
      .mockResolvedValueOnce([planning])
      .mockResolvedValueOnce([planning])
      .mockResolvedValueOnce([planning])
      .mockResolvedValueOnce([planning])
      .mockResolvedValue([ready])
    mocks.partStandingsFor
      .mockResolvedValueOnce(standings({ kind: 'planning' }))
      .mockResolvedValueOnce(standings({ kind: 'planning' }))
      .mockResolvedValue(standings({ kind: 'priced', review: 'new', edited: false }))

    const sent = await follow(3)

    expect(mocks.reconcile).toHaveBeenCalledWith('workspace-1', 'part-1', 'tp_key', WATCHER)
    expect(sent).toEqual([
      {
        partId: 'part-1',
        ...PLANNING,
        sized: false,
        stockVersion: 0,
        directionsPending: false,
        directionsVersion: 0,
        planned: false,
        resultsVersion: expect.any(String),
      },
      {
        partId: 'part-1',
        ...PRICED,
        sized: true,
        stockVersion: 0,
        directionsPending: false,
        directionsVersion: 0,
        planned: false,
        resultsVersion: expect.any(String),
      },
    ])
  })

  it('says when Toolpath has planned a part’s setups under the job it waits on, before their times', async () => {
    mocks.parts
      .mockResolvedValueOnce([planning])
      .mockResolvedValueOnce([planning])
      .mockResolvedValue([{ ...planning, plannedJobId: 'job-1' }])
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
    expect((await follow(3)).map((event) => (event as { planned: boolean }).planned)).toEqual([
      false,
      true,
    ])
  })

  it('says when a part is moved, and when what its stage needs arrives', async () => {
    mocks.parts.mockResolvedValue([ready])
    mocks.partStandingsFor
      .mockResolvedValueOnce(new Map([['part-1', { ...PRICED, estimate: 'pending' }]]))
      .mockResolvedValueOnce(new Map([['part-1', { ...PRICED, estimate: 'pending' }]]))
      .mockResolvedValue(new Map([['part-1', { ...PRICED, stage: 'estimate' }]]))
    expect(
      (await follow(3)).map((event) => {
        const { stage, estimate } = event as PartStanding
        return [stage, estimate]
      }),
    ).toEqual([
      ['setup', 'pending'],
      ['estimate', 'available'],
    ])
  })

  it('asks Toolpath about nothing when no part is waiting', async () => {
    mocks.parts.mockResolvedValue([ready])
    mocks.partStandingsFor.mockResolvedValue(
      standings({ kind: 'priced', review: 'new', edited: false }),
    )
    expect(await follow(2)).toHaveLength(1)
    expect(mocks.reconcile).not.toHaveBeenCalled()
  })

  it('sends a new stock version even when an already-dirty part has the same state and size', async () => {
    mocks.parts
      .mockResolvedValueOnce([{ ...ready, stockVersion: 1 }])
      .mockResolvedValueOnce([{ ...ready, stockVersion: 1 }])
      .mockResolvedValue([{ ...ready, stockVersion: 2 }])
    const edited = standing({ kind: 'priced', review: 'new', edited: true })
    mocks.partStandingsFor.mockResolvedValue(new Map([['part-1', edited]]))
    expect(await follow(3)).toEqual([
      {
        partId: 'part-1',
        ...edited,
        sized: true,
        stockVersion: 1,
        directionsPending: false,
        directionsVersion: 0,
        planned: false,
        resultsVersion: expect.any(String),
      },
      {
        partId: 'part-1',
        ...edited,
        sized: true,
        stockVersion: 2,
        directionsPending: false,
        directionsVersion: 0,
        planned: false,
        resultsVersion: expect.any(String),
      },
    ])
  })
})

describe('following assemblies', () => {
  const assemblyEvent = {
    assemblyId: 'part-1',
    stage: 'setup',
    approved: false,
    quantity: 1,
    noQuote: false,
    parts: [{ partId: 'part-1', count: 1, marked: true }],
    meshes: [],
  }

  /** The parts each look reads — twice, before and after moving the waiting ones on. */
  const eachLook = (...looks: Array<Array<typeof ready>>) => {
    for (const rows of looks) {
      mocks.parts.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows)
    }
  }

  beforeEach(() => {
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
  })

  it('says each assembly once, then only its news: stage, approval, quantity and No quote', async () => {
    const approved = { ...ASSEMBLY, stage: 'quote', completedAt: new Date() }
    eachLook(
      [ready],
      [ready],
      [{ ...ready, assembly: approved }],
      [{ ...ready, assembly: { ...approved, quantity: 5 } }],
      [{ ...ready, assembly: { ...approved, quantity: 5, noQuote: true } }],
    )

    expect(await follow(5, 'assembly')).toEqual([
      assemblyEvent,
      { ...assemblyEvent, stage: 'quote', approved: true },
      { ...assemblyEvent, stage: 'quote', approved: true, quantity: 5 },
      { ...assemblyEvent, stage: 'quote', approved: true, quantity: 5, noQuote: true },
    ])
  })

  it('says a part’s count, and a sibling made when the file is read, as the assembly’s news', async () => {
    const sibling = { ...ready, id: 'part-2', shapeCount: 4 }
    eachLook([ready], [{ ...ready, countOverride: 0 }], [{ ...ready, countOverride: 0 }, sibling])

    expect(await follow(3, 'assembly')).toEqual([
      assemblyEvent,
      { ...assemblyEvent, parts: [{ partId: 'part-1', count: 0, marked: true }] },
      {
        ...assemblyEvent,
        parts: [
          { partId: 'part-1', count: 0, marked: true },
          { partId: 'part-2', count: 4, marked: true },
        ],
      },
    ])
  })

  it('says a part unmarked, or marked again, as the assembly’s news, though it was counted 0', async () => {
    const zero = { ...ready, countOverride: 0 }
    // Unmarked, it is counted 0 whatever its override, so its override cleared is no news.
    eachLook([zero], [{ ...zero, unmarked: true }], [{ ...ready, unmarked: true }], [ready])

    expect(await follow(4, 'assembly')).toEqual([
      { ...assemblyEvent, parts: [{ partId: 'part-1', count: 0, marked: true }] },
      { ...assemblyEvent, parts: [{ partId: 'part-1', count: 0, marked: false }] },
      assemblyEvent,
    ])
  })

  it('keeps an assembly’s news apart from its part’s, though a migrated one has its id', async () => {
    mocks.parts.mockResolvedValue([ready])
    const sent: Array<string> = []
    const controller = new AbortController()
    await followRevisions(
      followed,
      async ({ event }) => {
        sent.push(event)
      },
      controller.signal,
      async () => controller.abort(),
    )
    expect(sent).toEqual(['part', 'assembly'])
  })
})

describe('waking on a job’s news', () => {
  it('looks again as soon as a job a waiting part waits on has news, and waits 2 s, or 5 s idle, otherwise', async () => {
    mocks.parts
      .mockResolvedValueOnce([planning])
      .mockResolvedValueOnce([planning])
      .mockResolvedValue([ready])
    mocks.partStandingsFor
      .mockResolvedValueOnce(standings({ kind: 'planning' }))
      .mockResolvedValue(standings({ kind: 'priced', review: 'new', edited: false }))
    const sent: Array<unknown> = []
    const controller = new AbortController()
    const waits: Array<number> = []
    await followRevisions(
      followed,
      async ({ event, data }) => {
        if (event === 'part') {
          sent.push(data)
        }
      },
      controller.signal,
      (ms, signal) =>
        new Promise<void>((resolve) => {
          waits.push(ms)
          // Only an abort ends the wait: the test's clock never moves.
          signal.addEventListener('abort', () => resolve())
          if (waits.length === 1) {
            watcher().onNews()
          } else {
            controller.abort()
          }
        }),
    )
    // Waiting on Toolpath, then priced.
    expect(waits).toEqual([2000, 5000])
    expect(sent.map((event) => (event as PartStanding).state.kind)).toEqual(['planning', 'priced'])
  })

  it('takes news heard during a look as ending its wait at once', async () => {
    mocks.parts.mockResolvedValue([planning])
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
    // The news arrives while the part is being moved on, before the wait starts.
    mocks.reconcile.mockImplementation(async (_workspaceId, _partId, _apiKey, watching) => {
      watching?.onNews()
    })
    const controller = new AbortController()
    let aborted: boolean | undefined
    await followRevisions(
      followed,
      async () => undefined,
      controller.signal,
      async (_ms, signal) => {
        aborted = signal.aborted
        controller.abort()
      },
    )
    expect(aborted).toBe(true)
  })
})

describe('closing mid-look', () => {
  it('moves no more parts on once the stream closes during a look', async () => {
    mocks.parts.mockResolvedValue([planning, { ...planning, id: 'part-2', pipelineJobId: 'job-2' }])
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
    const controller = new AbortController()
    mocks.reconcile.mockImplementation(async () => controller.abort())
    const sent: Array<unknown> = []
    await followRevisions(
      followed,
      async (event) => {
        sent.push(event)
      },
      controller.signal,
      async () => undefined,
    )
    expect(mocks.reconcile).toHaveBeenCalledOnce()
    expect(sent).toEqual([])
  })
})

describe('the jobs a stream follows', () => {
  it('keeps those its parts wait on, and lets go of one a part no longer waits on', async () => {
    mocks.parts
      .mockResolvedValueOnce([planning])
      .mockResolvedValueOnce([planning])
      .mockResolvedValue([ready])
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
    await follow(2)
    const [follower] = mocks.releaseJobs.mock.calls[0] ?? []
    expect(follower).toMatch(/^stream:/)
    expect(mocks.releaseJobs.mock.calls).toEqual([
      [follower, new Set(['job-1'])],
      [follower, new Set()],
      // The stream closed: every job it followed let go.
      [follower],
    ])
  })

  it('gives each stream a name of its own, so one closing leaves another’s jobs followed', async () => {
    mocks.parts.mockResolvedValue([planning])
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
    await follow(1)
    await follow(1)
    const names = new Set(mocks.releaseJobs.mock.calls.map(([follower]) => follower))
    expect(names.size).toBe(2)
  })
})

describe('the shapes’ display meshes', () => {
  const shape = (meshStatus: string, meshJobId: string | null = 'mesh-1') => ({
    id: 'shape-1',
    assemblyId: 'part-1',
    shapeIndex: 0,
    enginePartId: 'engine-1',
    partId: 'part-1',
    meshJobId,
    meshStatus,
  })

  beforeEach(() => {
    mocks.parts.mockResolvedValue([ready])
    mocks.partStandingsFor.mockResolvedValue(
      standings({ kind: 'priced', review: 'new', edited: false }),
    )
  })

  it('asks again, each look, the meshes Toolpath could not be asked for, of the shapes as they landed', async () => {
    const shapes = [shape('ready'), { ...shape('pending'), id: 'shape-2', meshStatus: null }]
    mocks.shapes.mockResolvedValue(shapes)
    mocks.landShapeMeshes.mockResolvedValue(shapes)
    await follow(1)
    expect(mocks.askUnaskedShapeMeshes).toHaveBeenCalledWith('tp_key', shapes)
  })

  it('follows each pending one on its job’s stream, for the stream, waking it with news', async () => {
    mocks.shapes.mockResolvedValue([shape('pending')])
    mocks.followJob.mockResolvedValue({ status: 'running', error: null })
    mocks.landShapeMeshes.mockImplementation(
      async (
        shapes: Array<ReturnType<typeof shape>>,
        _key: string,
        follow: (id: string) => unknown,
      ) => {
        await follow('mesh-1')
        return shapes
      },
    )
    await follow(1)
    expect(mocks.shapes).toHaveBeenCalledWith('workspace-1', ['rev-1'])
    expect(mocks.landShapeMeshes).toHaveBeenCalledWith(
      [shape('pending')],
      'tp_key',
      expect.any(Function),
    )
    expect(mocks.followJob).toHaveBeenCalledWith(
      WATCHER.follower,
      'tp_key',
      'mesh-1',
      expect.any(Function),
      expect.any(AbortSignal),
    )
  })

  it('keeps a pending mesh’s job followed, looks again soon, and lets it go once it lands', async () => {
    mocks.landShapeMeshes
      .mockResolvedValueOnce([shape('pending')])
      .mockResolvedValue([shape('ready')])
    const waits: Array<number> = []
    const controller = new AbortController()
    await followRevisions(
      followed,
      async () => undefined,
      controller.signal,
      async (ms) => {
        waits.push(ms)
        if (waits.length >= 2) {
          controller.abort()
        }
      },
    )
    const [follower] = mocks.releaseJobs.mock.calls[0] ?? []
    expect(mocks.releaseJobs.mock.calls).toEqual([
      [follower, new Set(['mesh-1'])],
      [follower, new Set()],
      [follower],
    ])
    // Waiting on a mesh, the next look comes as soon as a part waiting would have it.
    expect(waits).toEqual([2000, 5000])
  })

  it('says each assembly’s shapes’ meshes, and a mesh landing as its news', async () => {
    mocks.landShapeMeshes
      .mockResolvedValueOnce([shape('pending')])
      .mockResolvedValue([shape('ready')])
    const sent = await follow(2, 'assembly')
    expect(sent).toEqual([
      expect.objectContaining({ meshes: [{ shapeIndex: 0, meshStatus: 'pending' }] }),
      expect.objectContaining({ meshes: [{ shapeIndex: 0, meshStatus: 'ready' }] }),
    ])
  })
})

describe('letting go', () => {
  it('lets go of its jobs and the close signal however the follow ends, a failed read included', async () => {
    mocks.parts.mockRejectedValue(new Error('db'))
    const controller = new AbortController()
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    await expect(
      followRevisions(followed, async () => undefined, controller.signal),
    ).rejects.toThrow('db')
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(mocks.releaseJobs).toHaveBeenCalledWith(expect.stringMatching(/^stream:/))
  })

  it('lets go when a part could not be moved on, too', async () => {
    mocks.parts.mockResolvedValue([planning])
    mocks.reconcile.mockRejectedValue(new Error('engine'))
    const controller = new AbortController()
    const removed = vi.spyOn(controller.signal, 'removeEventListener')
    await expect(
      followRevisions(followed, async () => undefined, controller.signal),
    ).rejects.toThrow('engine')
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
    expect(mocks.releaseJobs).toHaveBeenCalledWith(expect.stringMatching(/^stream:/))
  })

  it('lets go when sending to the browser fails', async () => {
    mocks.parts.mockResolvedValue([ready])
    mocks.partStandingsFor.mockResolvedValue(standings({ kind: 'planning' }))
    await expect(
      followRevisions(
        followed,
        async () => {
          throw new Error('closed')
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow('closed')
    expect(mocks.releaseJobs).toHaveBeenLastCalledWith(expect.stringMatching(/^stream:/))
  })
})

describe('following directions being analyzed', () => {
  it('asks Toolpath about a priced part analyzing directions, and says when it is done', async () => {
    const analyzing = { ...ready, directionsJobId: 'job-directions' }
    mocks.parts
      .mockResolvedValueOnce([analyzing])
      .mockResolvedValueOnce([analyzing])
      .mockResolvedValue([{ ...ready, directionsVersion: 1 }])
    mocks.partStandingsFor.mockResolvedValue(new Map([['part-1', PRICED]]))
    expect(await follow(3)).toEqual([
      {
        partId: 'part-1',
        ...PRICED,
        sized: true,
        stockVersion: 0,
        directionsPending: true,
        directionsVersion: 0,
        planned: false,
        resultsVersion: expect.any(String),
      },
      {
        partId: 'part-1',
        ...PRICED,
        sized: true,
        stockVersion: 0,
        directionsPending: false,
        directionsVersion: 1,
        planned: false,
        resultsVersion: expect.any(String),
      },
    ])
    expect(mocks.reconcile).toHaveBeenCalledWith('workspace-1', 'part-1', 'tp_key', WATCHER)
  })
  it('sends a run that lands as the last did — the same standing — as news', async () => {
    mocks.parts
      .mockResolvedValueOnce([{ ...ready, planJobId: 'job-1' }])
      .mockResolvedValueOnce([{ ...ready, planJobId: 'job-1' }])
      .mockResolvedValue([{ ...ready, planJobId: 'job-2' }])
    mocks.partStandingsFor.mockResolvedValue(new Map([['part-1', PRICED]]))
    const sent = (await follow(3)) as Array<{ resultsVersion: string }>
    expect(sent).toHaveLength(2)
    expect(sent[0]!.resultsVersion).not.toBe(sent[1]!.resultsVersion)
  })
})

describe('part events', () => {
  const request = (query: string) => {
    const api = new Hono()
    registerPartEvents(api)
    return api.request(`/api/events${query}`)
  }

  it('asks which revisions, and follows at most fifty', async () => {
    expect((await request('')).status).toBe(400)
    expect((await request('?revisions=not-an-id')).status).toBe(400)
    const many = Array.from(
      { length: 51 },
      (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`,
    )
    expect((await request(`?revisions=${many.join(',')}`)).status).toBe(400)
  })

  describe('with its sign-in ended while it is open', () => {
    const REVISION = '00000000-0000-4000-8000-000000000001'

    afterEach(() => {
      vi.useRealTimers()
    })

    /** Open the stream, nothing on it, and read it to its end in the background. */
    const open = async () => {
      vi.useFakeTimers()
      mocks.parts.mockResolvedValue([])
      mocks.partStandingsFor.mockResolvedValue(new Map())
      const response = await request(`?revisions=${REVISION}`)
      expect(response.status).toBe(200)
      const reader = response.body!.getReader()
      let ended = false
      const reading = (async () => {
        while (!(await reader.read()).done) {
          // Keepalives and events: read past them.
        }
        ended = true
      })()
      return { reader, reading, ended: () => ended }
    }

    it('ends the response within one keepalive once Toolpath rejects the key', async () => {
      const { reading, ended } = await open()
      mocks.workspaceForRequest.mockRejectedValue(new KeyRejected('revoked'))

      await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
      await reading

      expect(ended()).toBe(true)
    })

    it('ends the response within one keepalive once the session ends', async () => {
      const { reading, ended } = await open()
      mocks.workspaceForRequest.mockResolvedValue(null)

      await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
      await reading

      expect(ended()).toBe(true)
    })

    it('stays open while Toolpath cannot check the key', async () => {
      const { reader, ended } = await open()
      mocks.workspaceForRequest.mockRejectedValue(new VerificationUnavailable())

      await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2)

      expect(ended()).toBe(false)
      await reader.cancel()
    })

    it('stays open while the sign-in still works, checking it each keepalive', async () => {
      const { reader, ended } = await open()

      await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 2)

      expect(ended()).toBe(false)
      // Once to open the stream, then once a keepalive.
      expect(mocks.workspaceForRequest).toHaveBeenCalledTimes(3)
      await reader.cancel()
    })
  })
})

describe('stillSignedIn', () => {
  const c = {} as Context

  it('is true while the request still opens the stream’s workspace', async () => {
    expect(await stillSignedIn(c, 'workspace-1')).toBe(true)
  })

  it('does not count as using the session, so an idle open page still signs out', async () => {
    await stillSignedIn(c, 'workspace-1')

    expect(mocks.workspaceForRequest).toHaveBeenCalledWith(c, { touch: false })
  })

  it.each([
    ['its session ended', () => mocks.workspaceForRequest.mockResolvedValue(null)],
    [
      'it opens another workspace',
      () => mocks.workspaceForRequest.mockResolvedValue({ workspace: { id: 'workspace-2' } }),
    ],
    [
      'Toolpath rejects its key',
      () => mocks.workspaceForRequest.mockRejectedValue(new KeyRejected('revoked')),
    ],
    [
      'its key is another workspace’s',
      () => mocks.workspaceForRequest.mockRejectedValue(new ForeignKey()),
    ],
  ])('is false once %s', async (_, arrange) => {
    arrange()

    expect(await stillSignedIn(c, 'workspace-1')).toBe(false)
  })

  it('throws while Toolpath cannot say, which keeps the stream', async () => {
    mocks.workspaceForRequest.mockRejectedValue(new VerificationUnavailable())

    await expect(stillSignedIn(c, 'workspace-1')).rejects.toBeInstanceOf(VerificationUnavailable)
  })
})

describe('keeping a stream alive', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const check = vi.fn<() => Promise<boolean>>()

  beforeEach(() => {
    check.mockReset()
  })

  /** A stream's keepalive, with what it wrote and whether it closed. */
  const start = () => {
    vi.useFakeTimers()
    const open = new AbortController()
    const write = vi.fn()
    const close = vi.fn(() => open.abort())
    keepAlive(check, write, close, open.signal)
    return { open, write, close }
  }

  it('closes the stream within one keepalive once the sign-in stops working', async () => {
    check.mockResolvedValue(true)
    const { write, close } = start()

    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
    expect(write).toHaveBeenCalledOnce()
    expect(check).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()

    // Revoked in the portal.
    check.mockResolvedValue(false)
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
    expect(close).toHaveBeenCalledOnce()

    // Closed: no more keepalives, no more checks.
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 3)
    expect(write).toHaveBeenCalledTimes(2)
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('stays open while the check cannot answer, and asks again each keepalive', async () => {
    check.mockRejectedValue(new Error('ECONNREFUSED'))
    const { close } = start()

    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 3)

    expect(close).not.toHaveBeenCalled()
    expect(check).toHaveBeenCalledTimes(3)
  })

  it('skips a check while the last is still in flight, keeping the keepalives', async () => {
    let answer: (allowed: boolean) => void = () => {}
    check.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const { write, close } = start()

    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 3)
    expect(write).toHaveBeenCalledTimes(3)
    expect(check).toHaveBeenCalledOnce()

    answer(true)
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
    expect(check).toHaveBeenCalledTimes(2)
    expect(close).not.toHaveBeenCalled()
  })

  it('stops checking once the browser goes, and ignores an answer still in flight', async () => {
    let answer: (allowed: boolean) => void = () => {}
    check.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve
        }),
    )
    const { open, write, close } = start()

    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS)
    open.abort()
    answer(false)
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS * 3)

    expect(write).toHaveBeenCalledOnce()
    expect(check).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()
  })
})
