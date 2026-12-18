import { useThree } from '@react-three/fiber'
import { engineGeometryCache, normalizePartReport } from '@toolpath/viewer/engine'
import { useEffect, useMemo, type FC } from 'react'
import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, ShaderMaterial } from 'three'
import { NO_RAYCAST } from './inert'
import { useSameJson } from '../common/use-same-list'

/** Diagonal lines across one face, in one colour. */
export interface RegionHatchInput {
  region: number
  color: number
}

/** The lines on screen, in CSS pixels. */
const PITCH = 18
const LINE = 1

const VERTEX = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

/*
  Diagonal stripes at a fixed pitch on screen, anti-aliased over one pixel, as the viewer hatches
  a section's cap; between them, nothing. Each colour is set off along the stripes (`uPhase`), so a
  face hatched in two colours shows both.
*/
const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uPitch;
uniform float uLine;
uniform float uPhase;

void main() {
  float along = mod(gl_FragCoord.x + gl_FragCoord.y + uPhase, uPitch);
  float stripe = 1.0 - smoothstep(uLine, uLine + 1.0, along);
  if (stripe < 0.01) {
    discard;
  }
  gl_FragColor = vec4(uColor, stripe);
  #include <colorspace_fragment>
}
`

/**
 * Lines across faces of the part, in their colours, over whatever paints them: what another folder
 * takes, with one open (`sharedFaces`, coloured by `faceHatches`).
 *
 * Copies the faces' triangles out of the EnginePart's own geometry resource — never a second fetch,
 * and never its buffers, which disposing a geometry sharing them would free under the part. One
 * mesh per colour, drawn just in front of the surface (polygon offset), and out of the pointer's
 * reach: a click goes to the part below.
 */
export const RegionHatch: FC<{
  report: unknown
  hatches: ReadonlyArray<RegionHatchInput>
}> = ({ report, hatches }) => {
  const part = useMemo(() => normalizePartReport(report), [report])
  const resource = engineGeometryCache.get(part)
  useEffect(() => {
    engineGeometryCache.retain(resource)
    return () => engineGeometryCache.release(resource)
  }, [resource])
  // Every hook before the mesh is waited on: a render that suspends runs the same hooks.
  const position =
    resource.status === 'fulfilled' ? (resource.geometry?.getAttribute('position') ?? null) : null
  const dpr = useThree((state) => state.viewport.dpr)
  // Keyed on what is hatched, not the list naming it.
  const sameHatches = useSameJson(hatches)
  const meshes = useMemo(() => {
    if (!position) {
      return []
    }
    const byColor = new Map<number, Array<number>>()
    for (const { region, color } of sameHatches) {
      byColor.set(color, [...(byColor.get(color) ?? []), region])
    }
    return [...byColor].flatMap(([color, regions], index) => {
      // The mesh is non-indexed: triangle t is vertices 3t to 3t + 2.
      const ranges = regions.flatMap((region) => {
        const range = part.regionIndex.rangeForRegion(region)
        return range ? [range] : []
      })
      const vertices = ranges.reduce((sum, range) => sum + (range.end - range.start) * 3, 0)
      if (vertices === 0) {
        return []
      }
      const positions = new Float32Array(vertices * 3)
      let at = 0
      for (const range of ranges) {
        for (let vertex = range.start * 3; vertex < range.end * 3; vertex += 1) {
          positions[at++] = position.getX(vertex)
          positions[at++] = position.getY(vertex)
          positions[at++] = position.getZ(vertex)
        }
      }
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
      const material = new ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          uColor: { value: new Color(color) },
          uPitch: { value: PITCH },
          uLine: { value: LINE },
          uPhase: { value: index * (LINE + 1) },
        },
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      })
      return [{ color, geometry, material, index }]
    })
  }, [sameHatches, part, position])
  useEffect(
    () => () => {
      for (const { geometry, material } of meshes) {
        geometry.dispose()
        material.dispose()
      }
    },
    [meshes],
  )
  if (resource.status === 'pending') {
    throw resource.promise
  }
  if (resource.status === 'rejected') {
    throw resource.error ?? new Error('The part geometry for its hatching did not load')
  }
  // On screen pixels, at the canvas's own pixel ratio.
  for (const { material, index } of meshes) {
    const { uPitch, uLine, uPhase } = material.uniforms
    if (uPitch === undefined || uLine === undefined || uPhase === undefined) {
      throw new Error('A hatch material has no line uniforms')
    }
    uPitch.value = PITCH * dpr
    uLine.value = LINE * dpr
    uPhase.value = index * (LINE + 1) * dpr
  }
  return (
    <>
      {meshes.map(({ color, geometry, material }) => (
        <mesh key={color} geometry={geometry} material={material} raycast={NO_RAYCAST} />
      ))}
    </>
  )
}
