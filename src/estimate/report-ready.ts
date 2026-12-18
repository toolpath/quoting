/**
 * Whether a report is complete enough to draw.
 *
 * A report is not written atomically: the row carries its mesh counts before the regions that
 * index that mesh have been inserted, so a read landing mid-analysis sees a full triangle count
 * and no regions. Handing that to `EnginePart` throws `PartReportFormatError` — "regions cover 0
 * triangles but the mesh has 4874" — which is a true statement about a report that simply is not
 * finished, and a confusing thing to show somebody who just uploaded a part.
 *
 * So the shape is checked first and an incomplete report is waited on rather than rendered. This
 * is deliberately the same rule the viewer applies (regions tile the mesh exactly), not a looser
 * one: anything this lets through, `EnginePart` validates properly, and the error boundary is
 * still there for a report that is wrong rather than merely early.
 */
export const isRenderable = (report: unknown): report is object => {
  if (typeof report !== 'object' || report === null) {
    return false
  }
  const { regions, meshTriangleCount } = report as {
    regions?: Array<{ triangleEnd?: number }>
    meshTriangleCount?: number
  }
  if (!Array.isArray(regions) || regions.length === 0 || typeof meshTriangleCount !== 'number') {
    return false
  }
  const covered = regions.reduce((most, region) => Math.max(most, region.triangleEnd ?? 0), 0)
  return covered === meshTriangleCount
}
