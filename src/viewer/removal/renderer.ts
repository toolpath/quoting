import { EXCLUDE_FROM_FRAME, HIGHLIGHT_COLORS } from '@toolpath/viewer'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshLambertMaterial,
} from 'three'
import type { SurfaceMesh } from './surface'
import type { TileSurface } from './anchored'
import { TiledSurfaceGeometry } from './tiled-geometry'
import { removalCuttingSurfaceStyle, REMOVAL_SURFACE_STYLE } from './appearance'

const geometryOf = (mesh: SurfaceMesh) => {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3))
  geometry.setIndex(new BufferAttribute(mesh.indices, 1))
  return geometry
}
const noRaycast = () => {}

/** One action's GPU resources; no clock, worker, seek or checkpoint-fetch ownership. */
export class RemovalStockRenderer {
  readonly object = new Group()
  private readonly endpoint: BufferGeometry
  private readonly outline = new BufferGeometry()
  private readonly material: MeshLambertMaterial
  private readonly cuttingMaterial: MeshLambertMaterial
  private readonly edgeMaterial = new LineBasicMaterial({
    color: 0,
    transparent: true,
    opacity: 0.5,
    depthWrite: true,
  })
  private tiled: TiledSurfaceGeometry
  private readonly surface: Mesh
  private disposed = false
  constructor(endpoint: SurfaceMesh, edges: Float32Array, capacity: number) {
    this.endpoint = geometryOf(endpoint)
    this.outline.setAttribute('position', new BufferAttribute(edges, 3))
    this.material = new MeshLambertMaterial({
      ...REMOVAL_SURFACE_STYLE,
      flatShading: true,
    })
    this.cuttingMaterial = new MeshLambertMaterial({
      ...removalCuttingSurfaceStyle(HIGHLIGHT_COLORS.default),
      flatShading: true,
    })
    this.tiled = new TiledSurfaceGeometry(capacity)
    const base = new Mesh(this.endpoint, this.material)
    this.surface = new Mesh(this.tiled.geometry, this.cuttingMaterial)
    const outline = new LineSegments(this.outline, this.edgeMaterial)
    // Hidden authoritative Stock still supplies framing; sampled cells must not move the pivot.
    this.object.userData[EXCLUDE_FROM_FRAME] = true
    // Opaque stock depth-occludes outlines until actual cutting exposes them.
    for (const item of [base, this.surface, outline]) {
      item.renderOrder = item === outline ? 3 : 2
      item.raycast = noRaycast
      item.frustumCulled = false
      this.object.add(item)
    }
  }
  update(tiles: Array<TileSurface>, reset: boolean, capacity: number) {
    if (this.tiled.capacity !== capacity) {
      if (!reset) {
        throw new Error('Removal capacity changed without an authoritative tile reset.')
      }
      this.tiled.dispose()
      this.tiled = new TiledSurfaceGeometry(capacity)
      this.surface.geometry = this.tiled.geometry
    }
    this.tiled.update(tiles, reset)
    this.surface.visible = this.tiled.hasMaterial
  }
  dispose() {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.object.removeFromParent()
    this.tiled.dispose()
    this.endpoint.dispose()
    this.outline.dispose()
    this.material.dispose()
    this.cuttingMaterial.dispose()
    this.edgeMaterial.dispose()
  }
}
