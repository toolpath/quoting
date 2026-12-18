import { useSyncExternalStore } from 'react'
import { Slider, Toggle } from '@toolpath/ui'
import type { ExplodeMotion } from '@toolpath/viewer'
import { explodeView } from '../viewer/explode/views'
import { Tray } from '../viewer/viewer-tray'

export interface ExplodeControls {
  motion: ExplodeMotion
  enabled: boolean
  active: boolean
  /** The pieces are warming up: the button spins and the slider waits. */
  preparing: boolean
  /** Why nothing can come apart: one line in the tray, and the greyed button's reason. */
  problem: string | null
  /** The Rules view: only what breaks a rule, along its planned approach. */
  rules: boolean
  onToggle: () => void
  /** Switches Plan and Rules, where the page offers its DFM view. */
  onModeToggle?: (() => void) | undefined
}

/**
 * The tray over the bar while exploded: the Plan and Rules switch where the page has both — else
 * which view this is — and the amount. Why nothing comes apart, in its place, where nothing can.
 */
export const ExplodeAmount = ({ controls }: { controls: ExplodeControls }) => {
  const snapshot = useSyncExternalStore(controls.motion.subscribe, controls.motion.getSnapshot)
  const { onModeToggle } = controls
  return (
    <Tray>
      {onModeToggle ? (
        <Toggle
          aria-label="Explosion view"
          value={controls.rules ? 'rules' : 'plan'}
          size="md"
          onValueChange={(value) => {
            if ((value === 'rules') !== controls.rules) {
              onModeToggle()
            }
          }}
        >
          <Toggle.Item value="plan">Plan</Toggle.Item>
          <Toggle.Item value="rules">Rules</Toggle.Item>
        </Toggle>
      ) : (
        <span className="text-xs text-gray-400 dark:text-zinc-300">
          {explodeView(controls.rules).label}
        </span>
      )}
      <Slider
        aria-label="Explosion amount"
        min={0}
        max={1}
        step={0.01}
        disabled={controls.preparing || Boolean(controls.problem)}
        value={snapshot.amount}
        onValueChange={(amount) => controls.motion.set(amount)}
        className="w-40"
      />
      <span className="w-8 text-right text-xs tabular-nums text-gray-400 dark:text-zinc-300">
        {Math.round(snapshot.amount * 100)}%
      </span>
      {controls.problem ? (
        <span className="max-w-64 text-xs text-gray-400 dark:text-zinc-300">
          {controls.problem}
        </span>
      ) : null}
    </Tray>
  )
}
