import type { SurfaceMesh } from './surface'
import type { AnchoredStats, TileSurface } from './anchored'
import type { PackedAction } from './action'
export interface RemovalScope {
  partRun: string
  actionId: string
  generation: number
}
/** What `initialize` and `prepare` carry. Each is its own union member, so its type narrows. */
interface ActionSources {
  before: ArrayBuffer
  after: ArrayBuffer
  priority?: number
  playing?: boolean
  action: PackedAction
  room?: number
  scratchBytes?: number
  parentActionId?: string
  cacheOnly?: boolean
}
export type RemovalRequest = RemovalScope & { sequence: number } & (
    | ({ type: 'initialize' } & ActionSources)
    | ({ type: 'prepare' } & ActionSources)
    | { type: 'target'; seconds: number; meshVersion: number }
    | { type: 'interrupt' }
    | { type: 'lookahead'; actionIds: Array<string> }
    | { type: 'activity'; playing: boolean }
    | { type: 'room'; bytes: number }
    | { type: 'permit'; milliseconds: number }
    | { type: 'release' }
  )
export type RemovalReply = RemovalScope & { sequence: number } & (
    | {
        type: 'ready'
        prepared?: boolean
        tiles: Array<TileSurface>
        reset: boolean
        endpoint: SurfaceMesh
        edges: Float32Array
        meshVersion: number
        stats: AnchoredStats
        seconds: number
      }
    | {
        type: 'geometry'
        tiles?: Array<TileSurface>
        reset?: boolean
        meshVersion: number
        seconds: number
        stats: AnchoredStats
      }
    | { type: 'failure'; error: string }
    | { type: 'interrupted' }
    | {
        type: 'preparation'
        cached: boolean
        bytes: number
        entries?: Array<{ actionId: string; bytes: number; priority: number }>
      }
    | { type: 'released' }
    | { type: 'reservation'; admitted: boolean }
    | { type: 'pressure' }
  )
