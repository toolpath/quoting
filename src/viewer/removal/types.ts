import type { PlaybackClock } from '../playback'

export interface StockCheckpoints {
  scope: string
  actionId: string | null
  status: 'loading' | 'ready' | 'unavailable'
  before: ArrayBuffer | null
  after: ArrayBuffer | null
  /**
   * Why there is no preview of this operation, where its stock models are absent: the Material
   * Removal button's disabled reason. Null while loading or ready, and where they failed to load.
   */
  message: string | null
}

/**
 * What the Material Removal button shows of the preview: still working (preparing an operation, or
 * catching up with a seek), not possible for this operation and why, or failed. Null: nothing.
 */
export type RemovalStatus =
  | { readonly kind: 'busy' }
  | { readonly kind: 'unavailable'; readonly reason: string }
  | { readonly kind: 'failed' }

export const REMOVAL_BUSY: RemovalStatus = { kind: 'busy' }
export const REMOVAL_FAILED: RemovalStatus = { kind: 'failed' }

/** Mutable canvas-only coordination; it never advances the existing playback clock. */
export interface RemovalBridge {
  enabled: boolean
  stockShown: boolean
  actionId: string | null
  phase: 'loading' | 'ready' | 'fallback'
  completedActionId: string | null
  seekEpoch: number
  acknowledgedEpoch: number
  acknowledgedSeconds: number
  pump: ((actionId: string, seconds: number) => void) | null
}
export const createRemovalBridge = (): RemovalBridge => ({
  enabled: false,
  stockShown: false,
  actionId: null,
  phase: 'fallback',
  completedActionId: null,
  seekEpoch: 0,
  acknowledgedEpoch: -1,
  acknowledgedSeconds: NaN,
  pump: null,
})
/** A paused seek must supersede pending attachment before the next canvas frame starts. */
export const subscribeRemovalSeeks = (clock: PlaybackClock, bridge: RemovalBridge) =>
  clock.subscribe(() => {
    if (
      clock.actionId !== null &&
      (!clock.playing || bridge.acknowledgedEpoch !== bridge.seekEpoch)
    ) {
      bridge.pump?.(clock.actionId, clock.seconds)
    }
  })
/** Start/resume only at attached geometry; continuous playback still coalesces worker targets. */
export const canAdvanceRemoval = (
  bridge: RemovalBridge,
  actionId: string,
  seconds: number,
  running: boolean,
): boolean =>
  !bridge.enabled ||
  (bridge.actionId === actionId &&
    (bridge.phase === 'fallback' ||
      (bridge.phase === 'ready' &&
        bridge.acknowledgedEpoch === bridge.seekEpoch &&
        (running || Math.abs(bridge.acknowledgedSeconds - seconds) < 1e-8))))
export const canFinishRemoval = (bridge: RemovalBridge, actionId: string): boolean =>
  !bridge.enabled ||
  bridge.actionId !== actionId ||
  bridge.phase === 'fallback' ||
  bridge.completedActionId === actionId
