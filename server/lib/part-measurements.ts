import { holdingOf } from '@toolpath/quoting'
import { Part } from '../data/entities/part'
import { getPartDimensions, UploadError } from './engine'
import { engineBudget } from './engine-budget'
import { failure, log } from '../log'

/**
 * How long to leave a part alone after trying to measure it.
 *
 * The callers are polling loops — the parts list and the part page both ask every few seconds
 * while a part is being planned — and the stored size is what normally stops this running twice.
 * Until there *is* a size that guard never fires, so without this every poll from every open tab
 * would be another request against the Engine for a mesh that is not ready yet. That earns a 429,
 * which is the API correctly telling us to stop.
 *
 * Twenty seconds is far longer than tessellation takes and far shorter than the wait it happens
 * during, so a part is still measured while its times are being calculated — just once in a while,
 * rather than once per poll per screen.
 *
 * It spaces attempts out; it never gives one up. A measurement refused by the rate limiter has to
 * be able to happen later, or a busy minute would leave a part with no size for good — which is
 * why every read of a part tries again rather than there being one moment where it is measured.
 */
const MEASURE_INTERVAL_MS = 20_000

/** When each part was last measured, or last tried. Pruned as it is read. */
const measuredAt = new Map<string, number>()

/**
 * How long to leave between measurements, across every part.
 *
 * The per-part interval above stops one part being measured twice; this stops twenty parts being
 * measured at once. Opening a quote of freshly uploaded parts asks about every one of them in the
 * same instant — a burst is what a rate limiter exists to refuse, and being refused is how a part
 * ends up with no size. Half a second between them turns the burst into a trickle that finishes
 * in the time it takes to read the page.
 */
const MEASURE_GAP_MS = 500

/** Parts waiting to be measured, oldest first, and whether anything is working through them. */
const pending: Array<{ part: Part; apiKey: string }> = []
let measuring = false

/**
 * Work through the queue one part at a time, pausing between, until there is nothing left. A part
 * whose key has no requests to spare (`engineBudget.spare`) is left for a later read to queue
 * again: a size is worth having, not worth holding up the requests a person waits on.
 */
const drainMeasurements = async (): Promise<void> => {
  if (measuring) {
    return
  }
  measuring = true
  try {
    for (let next = pending.shift(); next; next = pending.shift()) {
      if (engineBudget.spare(next.apiKey)) {
        await measurePart(next.part, next.apiKey)
      }
      if (pending.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, MEASURE_GAP_MS))
      }
    }
  } finally {
    measuring = false
  }
}

/** One part measured and stored, or a line in the log saying why not. */
const measurePart = async (part: Part, apiKey: string): Promise<void> => {
  try {
    const size = await getPartDimensions(apiKey, part.enginePartId ?? '')
    if (!size) {
      return
    }
    part.length = size.x.toFixed(3)
    part.width = size.y.toFixed(3)
    part.height = size.z.toFixed(3)
    // Only the size: a whole-row save from this copy would undo anything written since it was read.
    await Part.update(
      { id: part.id },
      { length: part.length, width: part.width, height: part.height },
    )
  } catch (error) {
    // A refusal is the ordinary case and not worth a stack trace: the mesh is not ready, or the
    // API is asking us to slow down, and either way the next attempt is a few seconds away.
    const status = error instanceof UploadError ? error.status : null
    if (status === 429 || status === 404) {
      log.info('Not measuring a part yet', { partId: part.id, status })
      return
    }
    log.error('A part could not be measured', { partId: part.id, ...failure(error) })
  }
}

/**
 * Whether Toolpath has been asked to read the part's model, so there is a mesh, a size or a report to
 * ask for: a Toolpath part, and — made of a file — its analysis sent (`holdingOf`). A part of a file
 * still waiting for its first analysis has none of them yet.
 */
export const modelAsked = (
  part: Pick<Part, 'engineFileId' | 'enginePartId' | 'analysisJobId'>,
): boolean => part.enginePartId !== null && holdingOf(part) === 'plan'

/**
 * Record how big the part is, the first time anyone asks about it.
 *
 * Measured from the mesh rather than read off the report, because the API states no bounding box.
 * That means fetching the mesh, so it happens once: a part that already has its size, or has no
 * analysis to measure — none asked, or the one asked still running, with no mesh yet — is left
 * alone.
 *
 * Nothing here can fail the caller. The size is a line of small print under a part's name — worth
 * having, not worth refusing to show machining times over — so a failure is logged and the columns
 * stay null, which renders as no size at all.
 *
 * Called from three places, all of them "the first moment this could be known": when the machining
 * times land, when the browser asks for the display mesh, and on each poll that finds the times
 * still missing. {@link MEASURE_INTERVAL_MS} is what keeps those three from becoming three
 * requests every few seconds.
 */
export const captureDimensions = (part: Part, apiKey: string): void => {
  if (part.length !== null || !modelAsked(part) || part.pipeline === 'analyzing') {
    return
  }
  const now = Date.now()
  for (const [id, at] of measuredAt) {
    if (now - at >= MEASURE_INTERVAL_MS) {
      measuredAt.delete(id)
    }
  }
  if (measuredAt.has(part.id)) {
    return
  }
  // Stamped on the way into the queue, not on the way out: this is what holds off the next caller
  // while this one is still queued or still fetching, as well as the one after a mesh that was
  // not ready.
  measuredAt.set(part.id, now)
  pending.push({ part, apiKey })
  void drainMeasurements()
}

/**
 * Measure a part now, and wait for it.
 *
 * The queue above is for the opportunistic moments — a thumbnail drawn, a quote opened — where
 * measuring is worth doing but not worth waiting for, and where asking too often is the risk. This
 * is the moment that is not opportunistic: a part whose machining times have just landed is
 * finished, its mesh certainly exists, and it is about to be shown to somebody as a priced part.
 *
 * So it skips the interval, which would otherwise silently drop this measurement because a
 * thumbnail happened to ask twenty seconds ago — and it is awaited, so the payload that carries
 * the times carries the size with it. A part with machining times and no dimensions should not be
 * a thing that exists.
 */
export const measureNow = async (part: Part, apiKey: string): Promise<void> => {
  if (part.length !== null || !modelAsked(part)) {
    return
  }
  measuredAt.set(part.id, Date.now())
  await measurePart(part, apiKey)
}
