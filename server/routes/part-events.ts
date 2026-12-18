import { randomUUID } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { countPerAssembly, partMarked, partsByAssembly, type PartStage } from '@toolpath/quoting'
import { getDb } from '../data/db'
import { Part } from '../data/entities/part'
import type { MeshStatus } from '../data/entities/assembly-shape'
import { followJob, releaseJobs } from '../lib/job-stream'
import {
  hasPlanned,
  isWaitingPart,
  jobsWaitedOn,
  partStandingsFor,
  reconcile,
  resultsVersionOf,
} from '../lib/part-pipeline'
import {
  askUnaskedShapeMeshes,
  landShapeMeshes,
  meshJobsWaitedOn,
  revisionShapeMeshes,
  type ShapeMesh,
} from '../lib/shape-meshes'
import { workspaceForRequest } from '../lib/authorize'
import { ForeignKey, KeyRejected } from '../lib/verify-key'
import { workspaceGuard, text } from './http'

/**
 * A comment every so often, so nothing between here and the browser drops a quiet stream; and how
 * often its sign-in is checked again (`keepAlive`).
 */
export const KEEPALIVE_MS = 15_000

/**
 * How long to wait between looks while a part waits on Toolpath, and while none does, when no job
 * news wakes the stream sooner. A look reads what Toolpath last said from the job streams, asking
 * about a job itself only while its stream is between connections (`followJob`); it stays for what
 * no job event says: an edit or a new part from another tab, a send whose hold went stale
 * (`SENDING_MS`), setups planned before their times, and times not readable a moment after their
 * job ended.
 */
const WAITING_MS = 2000
const IDLE_MS = 5000

/** How many revisions one stream follows: a page of the dashboard, with room. */
const MAX_REVISIONS = 50

/**
 * The revisions' parts with their assemblies, this workspace's only, read afresh: what each one's
 * state is made from.
 */
const revisionParts = async (workspaceId: string, revisionIds: ReadonlyArray<string>) =>
  Part.createQueryBuilder('part')
    .innerJoinAndSelect('part.assembly', 'assembly')
    .innerJoin('part.revision', 'revision')
    .innerJoin('revision.quote', 'quote')
    .where('quote.workspaceId = :workspaceId', { workspaceId })
    .andWhere('revision.id IN (:...revisionIds)', { revisionIds })
    .getMany()

/** A pause that ends early when the stream closes. */
const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done)
  })

/**
 * Whether the request that opened a stream still opens `workspaceId`: false once its key is revoked
 * or no longer its organization's, or its session ended. Throws where that cannot be said yet,
 * Toolpath being unreachable among them. The check is not a use of the session: an open page with
 * nobody at it still ends at the session's idle end.
 */
export const stillSignedIn = async (c: Context, workspaceId: string): Promise<boolean> => {
  try {
    return (await workspaceForRequest(c, { touch: false }))?.workspace.id === workspaceId
  } catch (error) {
    if (error instanceof KeyRejected || error instanceof ForeignKey) {
      return false
    }
    throw error
  }
}

/**
 * Keep an open stream alive until `signal` aborts: every {@link KEEPALIVE_MS}, `write` a keepalive
 * and ask `stillAllowed` again, so a key revoked or a session ended while a page is open stops
 * working within one keepalive — `close` ends the stream, and the browser's reconnect is refused
 * 401 and signs out. A check that throws keeps the stream (a blip must not drop everyone watching)
 * and is tried at the next tick; a tick while one is still in flight skips its check. Once `signal`
 * aborts, the timer stops and an answer still in flight is ignored.
 */
export const keepAlive = (
  stillAllowed: () => Promise<boolean>,
  write: () => void,
  close: () => void,
  signal: AbortSignal,
): void => {
  let checking = false
  const check = async () => {
    checking = true
    try {
      const allowed = await stillAllowed()
      if (!allowed && !signal.aborted) {
        close()
      }
    } catch (_error) {
      // Unavailable: kept, and asked again at the next tick.
    } finally {
      checking = false
    }
  }
  const timer = setInterval(() => {
    write()
    if (!checking) {
      void check()
    }
  }, KEEPALIVE_MS)
  signal.addEventListener('abort', () => clearInterval(timer), { once: true })
}

/** A part as the stream says it: where it stands, its size, stock, directions and early plan. */
export interface PartEvent {
  partId: string
  stage: unknown
  state: unknown
  plan: unknown
  estimate: unknown
  sized: boolean
  stockVersion: number
  directionsPending: boolean
  directionsVersion: number
  planned: boolean
  /** What its calculated results are of (`resultsVersionOf`): a new run is news, whatever else. */
  resultsVersion: string | null
}

/**
 * An assembly as the stream says it: its stage, approval, quantity and No quote, and each of its
 * parts with its count. A part listed here that a page does not hold yet — a sibling made when the
 * file was read — is news to it.
 */
export interface AssemblyEvent {
  assemblyId: string
  stage: PartStage
  approved: boolean
  quantity: number
  noQuote: boolean
  /** Each part with its count, and whether the shop has marked it (`partMarked`). */
  parts: Array<{ partId: string; count: number; marked: boolean }>
  /**
   * Each shape of its file by index, with where its display mesh stands: a page reads the bodies
   * again as one lands.
   */
  meshes: Array<{ shapeIndex: number; meshStatus: MeshStatus | null }>
}

/** What the stream sends, named as the SSE event it is written as. */
export type StreamEvent =
  | { event: 'part'; data: PartEvent }
  | { event: 'assembly'; data: AssemblyEvent }

type RevisionPart = Awaited<ReturnType<typeof revisionParts>>[number]

/**
 * Each assembly of these parts as an event, its parts in id order and its shapes' meshes in shape
 * order, so only news differs.
 */
const assemblyEvents = (
  parts: ReadonlyArray<RevisionPart>,
  shapes: ReadonlyArray<ShapeMesh>,
): Array<StreamEvent> =>
  partsByAssembly(parts).map((members) => {
    // `partsByAssembly` makes a group only for a part, so each has a first.
    const { assembly, assemblyId } = members[0]!
    return {
      event: 'assembly',
      data: {
        assemblyId,
        stage: assembly.stage,
        approved: assembly.completedAt !== null,
        quantity: assembly.quantity,
        noQuote: assembly.noQuote,
        parts: members
          .map((part) => ({
            partId: part.id,
            count: countPerAssembly(part),
            marked: partMarked(part),
          }))
          .sort((a, b) => a.partId.localeCompare(b.partId)),
        meshes: shapes
          .filter((shape) => shape.assemblyId === assemblyId)
          .map(({ shapeIndex, meshStatus }) => ({ shapeIndex, meshStatus }))
          .sort((a, b) => a.shapeIndex - b.shapeIndex),
      },
    }
  })

/** Which revisions to follow, and the key their waiting parts are asked about with. */
interface Followed {
  workspaceId: string
  revisionIds: ReadonlyArray<string>
  apiKey: string
}

/**
 * Follow revisions' parts until `signal` aborts: move the waiting ones on, and `send` each part
 * whose state or size is news, and each assembly whose stage, approval, quantity, No quote or
 * parts, counts and shapes' display meshes are — every one the first time round. Each look also
 * lands the shapes' display meshes whose jobs ended (`landShapeMeshes`). `wait` is the pause
 * between looks, shorter while a part or a mesh waits on Toolpath, and cut short when a job it
 * waits on has news.
 * Those jobs are followed for this stream alone: each look lets go of the ones its parts no longer
 * wait on, and the end of the stream, however it ends, of them all.
 */
export const followRevisions = async (
  { workspaceId, revisionIds, apiKey }: Followed,
  send: (event: StreamEvent) => Promise<void>,
  signal: AbortSignal,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = pause,
): Promise<void> => {
  /**
   * What each part and assembly was last said to be, so only news is sent. Keyed by kind too: a
   * migrated assembly has its part's id.
   */
  const said = new Map<string, string>()
  // Each look waits on a signal of its own, so job news during the look ends that wait at once.
  let woken = new AbortController()
  const wake = () => woken.abort()
  const watcher = { follower: `stream:${randomUUID()}`, onNews: wake, signal }
  // Read through a call: the stream can close during any await, which a narrowed field would hide.
  const closed = (): boolean => signal.aborted
  signal.addEventListener('abort', wake)
  try {
    while (!closed()) {
      woken = new AbortController()
      const waiting = (await revisionParts(workspaceId, revisionIds)).filter(isWaitingPart)
      for (const part of waiting) {
        // Closed mid-look: the parts left are nobody's to move on.
        if (closed()) {
          break
        }
        await reconcile(workspaceId, part.id, apiKey, watcher)
      }
      if (closed()) {
        break
      }
      // The shapes' display meshes, asked as their parts were made, landed where their jobs ended.
      const shapes = await landShapeMeshes(
        await revisionShapeMeshes(workspaceId, revisionIds),
        apiKey,
        (jobId) => followJob(watcher.follower, apiKey, jobId, wake, signal),
      )
      const parts = await revisionParts(workspaceId, revisionIds)
      // A shape Toolpath could not be asked its mesh as it was made, asked again while there is room.
      await askUnaskedShapeMeshes(apiKey, shapes)
      releaseJobs(
        watcher.follower,
        new Set([...parts.flatMap(jobsWaitedOn), ...meshJobsWaitedOn(shapes)]),
      )
      const standings = await partStandingsFor(parts)
      const events: Array<StreamEvent> = [
        ...parts.map((part): StreamEvent => {
          const standing = standings.get(part.id)
          return {
            event: 'part',
            data: {
              partId: part.id,
              stage: standing?.stage,
              state: standing?.state,
              plan: standing?.plan,
              estimate: standing?.estimate,
              sized: part.length !== null,
              stockVersion: part.stockVersion,
              directionsPending: part.directionsJobId !== null,
              directionsVersion: part.directionsVersion,
              planned: hasPlanned(part),
              resultsVersion: standing ? resultsVersionOf(part, standing) : null,
            },
          }
        }),
        ...assemblyEvents(parts, shapes),
      ]
      for (const event of events) {
        const key =
          event.event === 'part' ? `part:${event.data.partId}` : `assembly:${event.data.assemblyId}`
        const data = JSON.stringify(event.data)
        if (said.get(key) !== data) {
          said.set(key, data)
          await send(event)
        }
      }
      const busy = parts.some(isWaitingPart) || meshJobsWaitedOn(shapes).length > 0
      await wait(busy ? WAITING_MS : IDLE_MS, woken.signal)
    }
  } finally {
    signal.removeEventListener('abort', wake)
    releaseJobs(watcher.follower)
  }
}

/**
 * Every part on a revision as it moves — how the quote's pages learn a part has been analyzed,
 * planned, refused or updated without asking.
 *
 * The stream moves waiting parts on itself (`reconcile`: it follows each one's job on Toolpath's job
 * event stream while it is open, and looks again as soon as one has news), so a part nobody opens
 * is still priced while somebody watches the quote. It sends a `part` event —
 * `{ partId, stage, state, plan, estimate, sized, stockVersion, directionsPending, directionsVersion, planned }` — for each part,
 * and an `assembly` event — `{ assemblyId, stage, approved, quantity, noQuote, parts }`, `parts`
 * each `{ partId, count }` — for each assembly, when the stream opens and again whenever any of
 * them changes, until the page closes it. Everything it says is read
 * from this app's database:
 * a reopened stream, or a reloaded page, starts where the part stands.
 */
export const registerPartEvents = (app: Hono): void => {
  /*
    The parts of the revisions named — a quote's page names one, the dashboard every quote it
    lists — as `?revisions=a,b,c`. Only this workspace's parts are read, so a revision of another's
    simply has none.
  */
  app.get(
    '/api/events',
    workspaceGuard(async ({ workspace, apiKey }, c) => {
      const revisionIds = [
        ...new Set(
          (text(c.req.query('revisions')) ?? '')
            .split(',')
            .map((id) => id.trim())
            .filter((id) => /^[0-9a-f-]{36}$/i.test(id)),
        ),
      ]
      if (revisionIds.length === 0) {
        return c.json({ error: 'missing_revision', message: 'Say which revisions.' }, 400)
      }
      if (revisionIds.length > MAX_REVISIONS) {
        return c.json(
          {
            error: 'too_many_revisions',
            message: `Follow at most ${MAX_REVISIONS} revisions at once.`,
          },
          400,
        )
      }
      await getDb()
      const followed = { workspaceId: workspace.id, revisionIds, apiKey }
      return streamSSE(c, async (stream) => {
        const closed = new AbortController()
        stream.onAbort(() => closed.abort())
        keepAlive(
          () => stillSignedIn(c, workspace.id),
          () => void stream.write(': keepalive\n\n'),
          () => closed.abort(),
          closed.signal,
        )
        try {
          await followRevisions(
            followed,
            ({ event, data }) => stream.writeSSE({ event, data: JSON.stringify(data) }),
            closed.signal,
          )
        } finally {
          // However the follow ended: the keepalive stops with it.
          closed.abort()
        }
      })
    }),
  )
}
