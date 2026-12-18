import type { FeatureSheets } from '@toolpath/dfm/model'
import type { HoleThread, StatedThread } from '@toolpath/plan'
import type { PartModelFeature, ThreadMark } from '@toolpath/viewer'

/*
  The threads Toolpath cut out of the part, as the toolbar's Threads draws them back on. Toolpath
  meshes a tapped hole as a plain bore and a threaded stud as a plain cylinder; the thread stays in
  its feature's datasheet, which the part's sheets carry (`FeatureSheet.threading`).

  Type-only imports from `@toolpath/viewer`: the part viewer reads these before the viewer, and
  three.js with it, has loaded.
*/

/**
 * A mark for each feature drawn whose sheet carries a thread: its regions, its pitch (negative for
 * a left-hand thread, as the viewer reads it), and its size, past which a counterbore or a shoulder
 * among those regions is left plain. The viewer's own `threadMark` makes the same mark from a
 * datasheet; this one reads the sheet, which is all the page has. `thread-marks.test.ts` holds
 * the two to the same marks.
 */
export const threadMarks = (
  features: ReadonlyArray<Pick<PartModelFeature, 'tag' | 'regionIdxs'>>,
  sheets: FeatureSheets,
): Array<ThreadMark> =>
  features.flatMap((feature) => {
    const thread = sheets[feature.tag.toLowerCase()]?.threading
    if (!thread) {
      return []
    }
    return [
      {
        regions: feature.regionIdxs,
        pitch: thread.leftHand ? -thread.threadPitch : thread.threadPitch,
        majorDiameter: thread.basicDiameter,
      },
    ]
  })

/** A stated thread's mark over these regions: its pitch negative for a left-hand thread. */
const statedMark = (regions: ReadonlyArray<number>, thread: StatedThread): ThreadMark => ({
  regions,
  pitch: thread.leftHand ? -thread.dimensions.threadPitch : thread.dimensions.threadPitch,
  majorDiameter: thread.dimensions.basicDiameter,
})

/** The threads stated in Plan Part, with the analysis whose regions they must name to count. */
export interface StatedThreads {
  threads: ReadonlyArray<HoleThread>
  preparationId: string | null
}

/** Threads stated under the part's analysis: only they name its regions. */
const currentThreads = ({ threads, preparationId }: StatedThreads): Array<HoleThread> =>
  threads.filter((each) => each.preparationId === preparationId)

/** Whether Plan Part states a thread, not a plain hole, on any hole of the part's analysis. */
export const statesAThread = (stated: StatedThreads): boolean =>
  currentThreads(stated).some((each) => each.threading !== null)

/**
 * The threads drawn once Plan Part's stated threads are in: a hole stated threaded is drawn with
 * its stated thread, a hole stated plain with none, and every other hole as modelled. Only threads
 * stated under the part's analysis (`preparationId`) count, as only they name its regions.
 */
export const withStatedThreads = (
  modeled: ReadonlyArray<ThreadMark>,
  stated: StatedThreads,
): Array<ThreadMark> => {
  const current = currentThreads(stated)
  const statedRegions = new Set(current.flatMap((each) => each.regions))
  const unstated = modeled.filter((mark) => !mark.regions.some((idx) => statedRegions.has(idx)))
  const statedMarks = current.flatMap((each) =>
    each.threading ? [statedMark(each.regions, each.threading)] : [],
  )
  return [...unstated, ...statedMarks]
}
