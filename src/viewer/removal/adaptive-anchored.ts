import { AnchoredSession, prepareAnchoredSourcesAsync, type AnchoredSources } from './anchored'
import { RemovalBudgetError } from './errors'
import type { RemovalJob, TriangleMesh } from './input'
import { RemovalPreparationPressure } from './interrupted'
import { yieldTask } from './work'

/** Approved checkpoint/smooth-sweep reconciliation margin, in mm, radially and in depth.
 * Applies only during actual cuts of temporary before-minus-after stock, never to the exact base.
 */
export const REMOVAL_SWEEP_TOLERANCE = 0.02

/** Absolute mm sampling near the cutter, with deterministic resource-only source replay. */
export const anchoredPitches = (diameter: number): ReadonlyArray<number> =>
  diameter <= 4.8 ? [0.05, 0.1, 0.2, 0.4, 0.8, 1] : [0.1, 0.2, 0.4, 0.8, 1]

export class AdaptiveAnchoredSession {
  private session: AnchoredSession | null = null
  private pitchIndex = 0
  private version = 0
  private sessionVersion = -1
  private sources: AnchoredSources | undefined
  private sharedBytes: () => number = () => 0
  private releaseShared: () => Promise<void> = async () => {}
  private retries = 0
  private retryMs = 0
  private readonly job: RemovalJob
  private readonly before: TriangleMesh
  private readonly after: TriangleMesh
  private extraBytes: number
  private readonly pitches: ReadonlyArray<number>
  private yieldWork: () => Promise<void>
  constructor(
    job: RemovalJob,
    before: TriangleMesh,
    after: TriangleMesh,
    extraBytes = 0,
    pitches = anchoredPitches(job.tool.diameter),
    yieldWork: () => Promise<void> = yieldTask,
  ) {
    this.job = job
    this.before = before
    this.after = after
    this.extraBytes = extraBytes
    this.pitches = pitches
    this.yieldWork = yieldWork
  }
  private createSession() {
    return new AnchoredSession(
      this.job,
      this.before,
      this.after,
      this.pitches[this.pitchIndex],
      this.extraBytes,
      this.yieldWork,
      REMOVAL_SWEEP_TOLERANCE,
      this.sources,
    )
  }
  reserveShared(bytes: () => number, release: () => Promise<void>) {
    this.sharedBytes = bytes
    this.releaseShared = release
  }
  reserveEndpoint(bytes: number) {
    this.extraBytes = bytes
    this.yieldWork = yieldTask
  }
  async prepare(limit: number) {
    while (true) {
      const start = performance.now()
      try {
        this.sources ??= await prepareAnchoredSourcesAsync(
          this.job,
          this.before,
          this.after,
          this.yieldWork,
        )
        this.session ??= this.createSession()
        await this.session.initialize(true, limit)
        return this.session.preparationBytes
      } catch (error) {
        // Shared-room pressure never lowers the upcoming action's sampling quality.
        if (
          !(error instanceof RemovalBudgetError) ||
          error.reason === 'shared-room' ||
          this.pitchIndex + 1 >= this.pitches.length
        ) {
          throw error
        }
        this.retries++
        this.retryMs += performance.now() - start
        this.session = null
        this.pitchIndex++
        await this.yieldWork()
      }
    }
  }
  async target(
    seconds: number,
    acknowledgedVersion: number,
    cancelled: () => boolean = () => false,
  ) {
    while (true) {
      const start = performance.now()
      try {
        this.session?.reserveShared(this.sharedBytes)
        this.session?.reserveEndpoint(this.extraBytes, this.yieldWork)
        this.sources ??= await prepareAnchoredSourcesAsync(
          this.job,
          this.before,
          this.after,
          this.yieldWork,
        )
        this.session ??= this.createSession()
        this.session.reserveShared(this.sharedBytes)
        const result = await this.session.target(
          seconds,
          acknowledgedVersion === this.version ? this.sessionVersion : -1,
          cancelled,
        )
        if (result.tiles) {
          this.version++
        }
        this.sessionVersion = result.meshVersion
        if (this.retries !== 0) {
          result.stats.preparation = {
            ...result.stats.preparation,
            retryMs: this.retryMs,
            retries: this.retries,
          }
        }
        return { ...result, meshVersion: this.version }
      } catch (error) {
        if (error instanceof RemovalPreparationPressure) {
          await this.releaseShared()
          continue
        }
        if (!(error instanceof RemovalBudgetError) || this.pitchIndex + 1 >= this.pitches.length) {
          throw error
        }
        this.retries++
        this.retryMs += performance.now() - start
        this.session = null
        this.sessionVersion = -1
        this.pitchIndex++
        await this.yieldWork()
      }
    }
  }
}
