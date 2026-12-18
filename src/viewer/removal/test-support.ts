import { Cutter, DexelGrid, DexelSimulation } from './dexels'
import { validateJob, type RemovalJob, type TriangleMesh } from './input'
import { projectMoves } from './spatial'
import type { TileSurface } from './anchored'
import type { SurfaceMesh } from './surface'

export const boxMesh = (): TriangleMesh => ({
  positions: new Float32Array([
    0, 0, 0, 60, 0, 0, 60, 40, 0, 0, 40, 0, 0, 0, 20, 60, 0, 20, 60, 40, 20, 0, 40, 20,
  ]),
  indices: new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0,
    4, 3, 4, 7,
  ]),
})

/** Exercise the production indexed cutter/replay path without a worker or GLB fixture. */
export const simulationOf = (job: RemovalJob, stock: TriangleMesh, quality = 96) => {
  validateJob(job)
  const grid = new DexelGrid(stock, job.direction, quality)
  return new DexelSimulation(job, grid, {
    moves: Uint32Array.from(job.timeline.ends, (_, i) => i),
    projected: projectMoves(job, grid.basis),
    cutter: new Cutter(job),
  })
}

/** Combine production tiles only for numerical assertions; no alternate runtime output mode. */
export const meshOf = (tiles: Array<TileSurface>): SurfaceMesh => {
  const positions = new Float32Array(
      tiles.reduce((sum, { mesh }) => sum + mesh.positions.length, 0),
    ),
    normals = new Float32Array(positions.length),
    indices = new Uint32Array(tiles.reduce((sum, { mesh }) => sum + mesh.indices.length, 0))
  let vertexAt = 0,
    indexAt = 0
  for (const { mesh } of tiles) {
    positions.set(mesh.positions, vertexAt)
    normals.set(mesh.normals, vertexAt)
    indices.set(
      mesh.indices.map((index) => index + vertexAt / 3),
      indexAt,
    )
    vertexAt += mesh.positions.length
    indexAt += mesh.indices.length
  }
  return { positions, normals, indices }
}
