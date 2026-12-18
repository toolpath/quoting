/** Existing byte/geometry gates shared by input, workers and renderer. Not a total RSS/GPU cap. */
export const REMOVAL_LIMITS = {
  inputBytes: 40 * 1024 ** 2,
  triangles: 1_250_000,
  timelineBytes: 16 * 1024 ** 2,
  pathBuildBytes: 64 * 1024 ** 2,
  cpuBytes: 320 * 1024 ** 2,
  // Extra room is for active/prepared coexistence, never a larger individual simulation.
  overlapBytes: 512 * 1024 ** 2,
  standbyScratchBytes: 512 * 1024,
  intervals: 8,
  overflowBytes: 2 * 1024 ** 2,
  hitBytes: 8 * 1024 ** 2,
  quality: 256,
  quads: 100_000,
  checkpoints: 3,
  tileSize: 32,
  tiles: 2048,
  indexBytes: 8 * 1024 ** 2,
}

/** Six Float32 coordinates, one Float64 end time and one Uint8 kind per move. */
export const TIMELINE_MOVE_BYTES = 33
