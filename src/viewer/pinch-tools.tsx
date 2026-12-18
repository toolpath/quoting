import { useEffect, useMemo, type FC } from 'react'
import type { BufferGeometry } from 'three'
import { SceneLabel, ToolMarks } from '@toolpath/viewer'
import { engineGeometryCache, normalizePartReport } from '@toolpath/viewer/engine'
import type { Units } from '@toolpath/quoting/units'
import { NO_ROOM, pinchDrawings, type PartBounds, type ShownPinches } from '../plan/pinch-points'

/** The measure tool's chip, taking no pointer: nothing here to click. */
const LABEL_CLASS =
  'pointer-events-none rounded bg-white/90 px-1 py-0.5 text-xs font-medium text-gray-600 shadow-sm dark:bg-zinc-900/90 dark:text-zinc-100'

/** The part's bounds, as its mesh has them. */
const boundsOf = (geometry: BufferGeometry): PartBounds => {
  if (!geometry.boundingBox) {
    geometry.computeBoundingBox()
  }
  const box = geometry.boundingBox
  if (!box) {
    throw new Error('The part geometry has no bounds')
  }
  const { min, max } = box
  return { min: { x: min.x, y: min.y, z: min.z }, max: { x: max.x, y: max.y, z: max.z } }
}

const PinchDrawings: FC<{ pinches: ShownPinches; geometry: BufferGeometry; units: Units }> = ({
  pinches,
  geometry,
  units,
}) => {
  const drawings = useMemo(
    () => pinchDrawings(pinches, boundsOf(geometry), units),
    [pinches, geometry, units],
  )
  return drawings.map((drawing) =>
    drawing.kind === 'tool' ? (
      <ToolMarks key={drawing.key} marks={drawing.marks} labelClassName={LABEL_CLASS} />
    ) : (
      <SceneLabel
        key={drawing.key}
        kind="tool"
        position={[drawing.at.x, drawing.at.y, drawing.at.z]}
        text={NO_ROOM}
        className={LABEL_CLASS}
      />
    ),
  )
}

/**
 * The pinch points shown (`ShownPinches`), as the CAD viewer draws a feature's: the widest tool
 * that fits, see-through and to scale, standing to the top of the part, or a label where none does.
 * In part coordinates inside the fixtured group, so they turn with the part. Reads the bounds from
 * EnginePart's own geometry resource, suspending until it is in. Loaded only behind the viewer's
 * lazy boundary.
 */
export const PinchTools: FC<{ report: unknown; pinches: ShownPinches; units: Units }> = ({
  report,
  pinches,
  units,
}) => {
  const part = useMemo(() => normalizePartReport(report), [report])
  const resource = engineGeometryCache.get(part)
  useEffect(() => {
    engineGeometryCache.retain(resource)
    return () => engineGeometryCache.release(resource)
  }, [resource])
  if (resource.status === 'pending') {
    throw resource.promise
  }
  const geometry = resource.geometry
  if (resource.status === 'rejected' || geometry === undefined) {
    throw resource.error ?? new Error('The part geometry for its pinch points did not load')
  }
  return <PinchDrawings pinches={pinches} geometry={geometry} units={units} />
}
