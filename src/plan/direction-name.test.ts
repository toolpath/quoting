import { describe, expect, it } from 'vitest'
import { directionName } from './direction-name'

describe('directionName', () => {
  it('names an axis as the viewer does', () => {
    expect(directionName({ x: 0, y: 0, z: 1 })).toBe('+Z')
    expect(directionName({ x: 0, y: -1, z: 0 })).toBe('−Y')
  })

  it('names any other way from its nearest axis, tilted toward the next', () => {
    expect(directionName({ x: 0.927, y: 0, z: 0.374 })).toBe('+X tilted 22° toward +Z')
    expect(directionName({ x: 0, y: -0.5, z: -0.866 })).toBe('−Z tilted 30° toward −Y')
  })

  it('names both tilts where it leans two ways, so two such directions never read alike', () => {
    const a = directionName({ x: 0.9, y: 0.3, z: 0.3 })
    const b = directionName({ x: 0.9, y: 0.3, z: -0.3 })
    expect(a).toBe('+X tilted 18° toward +Y and 18° toward +Z')
    expect(b).toBe('+X tilted 18° toward +Y and 18° toward −Z')
  })
})
