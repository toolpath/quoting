import { Html, Line } from '@react-three/drei'
import { EXCLUDE_FROM_FRAME, useContentBox } from '@toolpath/viewer'
import { cn } from '@toolpath/ui'
import { useEffect, useMemo, useRef, type FC } from 'react'
import { DoubleSide, type Group } from 'three'
import { cssColor } from '../plan/plan-tree'
import {
  capGeometry,
  capTurn,
  frameLine,
  type MarkerLook,
  reachMarkers,
  reachSphere,
  type TiltReach,
} from './tilt-reach'

/** Furniture, not part: left out when the camera fits the part. */
const FURNITURE = { [EXCLUDE_FROM_FRAME]: true }

/** How much of the cap's colour shows: the part stays readable through it. */
const CAP_OPACITY = 0.22

/**
 * A 3+2 setup's reach round the part (`TiltReach`): the section of a sphere its tool reaches,
 * translucent in its colour, a line from the part to a numbered marker, in the frame's colour,
 * for each of its frames, and machine Z's (`reachMarkers`); a frame drawn alone, no cap. Owns its
 * cap's geometry, and lets it go.
 */
export const TiltReachView: FC<{ reach: TiltReach }> = ({ reach }) => {
  const frame = useRef<Group>(null)
  const box = useContentBox({ frame })
  const geometry = useMemo(() => capGeometry(reach.maxTiltDeg), [reach.maxTiltDeg])
  useEffect(() => () => geometry?.dispose(), [geometry])
  const { x, y, z } = reach.direction
  const turn = useMemo(() => capTurn({ x, y, z }), [x, y, z])
  const sphere = box.isEmpty() ? null : reachSphere(box)
  return (
    <group ref={frame} userData={FURNITURE}>
      {sphere && geometry && !reach.alone ? (
        <mesh
          geometry={geometry}
          position={sphere.center}
          quaternion={turn}
          scale={sphere.radius}
          renderOrder={2}
        >
          <meshBasicMaterial
            color={reach.color}
            transparent
            opacity={CAP_OPACITY}
            side={DoubleSide}
            depthWrite={false}
          />
        </mesh>
      ) : null}
      {sphere
        ? reachMarkers(reach).map(({ direction, label, color, z, look }, at) => {
            const [from, to] = frameLine(box, sphere, direction)
            return (
              <group key={at}>
                <Line points={[from, to]} color={color} lineWidth={look === 'open' ? 3 : 2} />
                <Html position={to} center zIndexRange={[10, 0]}>
                  <Badge label={label} z={z} color={color} look={look} />
                </Html>
              </group>
            )
          })
        : null}
    </group>
  )
}

/**
 * A marker's badge at the end of its line: a frame's number in a circle, machine Z's "Z" in a
 * square, both on one pill ("1 · Z"); filled in its colour, or outlined (`MarkerLook`).
 */
const Badge: FC<{ label: string | null; z: boolean; color: number; look: MarkerLook }> = ({
  label,
  z,
  color: own,
  look,
}) => {
  const color = cssColor(own)
  const shape = label === null ? 'square' : z ? 'pill' : 'round'
  return (
    <span
      aria-hidden
      data-frame-marker={label === null ? undefined : look}
      data-machine-z={z ? look : undefined}
      className={cn(
        'flex select-none items-center justify-center whitespace-nowrap text-xs font-bold shadow',
        shape === 'square' ? 'rounded' : 'rounded-full',
        shape === 'pill'
          ? cn('px-2', look === 'open' ? 'h-7' : 'h-6')
          : look === 'open'
            ? 'size-7'
            : 'size-6',
        look === 'outlined' ? 'border-2 bg-white dark:bg-zinc-900' : 'text-white',
      )}
      style={look === 'outlined' ? { borderColor: color, color } : { backgroundColor: color }}
    >
      {label === null ? 'Z' : z ? `${label} · Z` : label}
    </span>
  )
}
