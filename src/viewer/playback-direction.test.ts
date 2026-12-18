import { expect, it } from 'vitest'
import type { PlanSetup } from '../estimate/adapter'
import { actionDirection } from './playback'

it('uses the action’s calculated setup axis rather than the selected/pricing-table setup', () => {
  const setups = [
    { direction: { x: 0, y: 0, z: 1 }, actions: [{ actionId: 'a' }] },
    { direction: { x: 1, y: 0, z: 0 }, actions: [{ actionId: 'b' }] },
  ] as Array<PlanSetup>
  expect(actionDirection(setups, 'b')).toEqual({ x: 1, y: 0, z: 0 })
  expect(actionDirection(setups, 'a')).toEqual({ x: 0, y: 0, z: 1 })
  expect(actionDirection(setups, 'unknown')).toBeNull()
})

it('aims along each action’s own direction in a 3+2 setup, its setup’s where it has none', () => {
  const tilted = { x: 0, y: 0.5, z: Math.sqrt(3) / 2 }
  const setups = [
    {
      direction: { x: 0, y: 0, z: 1 },
      actions: [{ actionId: 'own' }, { actionId: 'tilted', direction: tilted }],
    },
  ] as Array<PlanSetup>
  expect(actionDirection(setups, 'tilted')).toEqual(tilted)
  expect(actionDirection(setups, 'own')).toEqual({ x: 0, y: 0, z: 1 })
})
