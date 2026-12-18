import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { Axes, Grid, useContentBox } from '@toolpath/viewer'
import { Vector3, type Box3 } from 'three'

/*
  What a part, or an assembly, is looked at against: the grid and the axes, sized to what they are
  mounted round (`useContentBox`): the part as it is held now, or a collection's bounds when mounted as
  its children, which hold its items placed and, while exploded, pulled apart. Loaded only behind
  the viewer's lazy boundaries, with the rest of three.js.
*/

/** Furniture mounted while the demand-rendered canvas is idle needs a frame to learn its bounds. */
export const useMeasuredBox = () => {
  const invalidate = useThree((state) => state.invalidate)
  const box = useContentBox({ live: true })
  useEffect(() => invalidate(), [box, invalidate])
  return box
}

export const largestSide = (box: Box3): number => {
  const size = box.getSize(new Vector3())
  return Math.max(size.x, size.y, size.z)
}

/** Match the legacy frontend: 5 mm cells spanning twice the part's largest side. */
export const PartGrid = () => {
  const box = useMeasuredBox()
  if (box.isEmpty()) {
    return null
  }
  return <Grid step={5} extent={Math.ceil(largestSide(box) / 5) * 5} color={0x888888} />
}

export const PartAxes = () => {
  const box = useMeasuredBox()
  if (box.isEmpty()) {
    return null
  }
  const centre = box.getCenter(new Vector3())
  return (
    <group position={[centre.x, centre.y, centre.z]}>
      <Axes size={largestSide(box) * 2} />
    </group>
  )
}
