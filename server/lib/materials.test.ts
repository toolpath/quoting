import { describe, expect, it } from 'vitest'
import {
  ISO_MATERIALS,
  MATERIAL_OPTIONS,
  MATERIAL_CLASSES as UI_CLASSES,
} from '../../src/common/materials'
import { MATERIAL_CLASSES, isMaterialClass, kernelMaterial } from './materials'

describe('material classes', () => {
  it('name the same set on the client and the server', () => {
    // The split is only the client/server boundary — the server never ships `src/` — not a second
    // opinion on which classes exist, so drift between the two lists is a bug.
    expect([...MATERIAL_CLASSES]).toEqual([...UI_CLASSES])
    expect(ISO_MATERIALS.map((material) => material.code)).toEqual([...MATERIAL_CLASSES])
  })

  it('agree, client and server, on which kernel material a class maps to', () => {
    // The client's `kernel` decides whether a class is offered; the server's `kernelMaterial` sends
    // it to the Engine. The two mappings are stated apart (the boundary again) and must not diverge.
    for (const material of ISO_MATERIALS) {
      expect(kernelMaterial(material.code)).toBe(material.kernel ?? 'Aluminum')
    }
  })

  it('offers only the classes the kernel can model, and hides the rest', () => {
    // Cast iron, superalloy and hardened steel are defined but unmodelled: listed, so the codes
    // match, and hidden, so a shop cannot pick a material the quote would plan as another.
    expect(MATERIAL_OPTIONS.every((material) => material.kernel !== null)).toBe(true)
    expect(MATERIAL_OPTIONS.map((material) => material.code)).toEqual(['P', 'M', 'N'])
    for (const material of ISO_MATERIALS) {
      if (material.kernel === null) {
        expect(MATERIAL_OPTIONS).not.toContain(material)
      }
    }
  })

  it('quotes an unmodelled, unknown, or absent class as aluminium, the kernel default', () => {
    expect(kernelMaterial('K')).toBe('Aluminum')
    expect(kernelMaterial(null)).toBe('Aluminum')
    expect(kernelMaterial('Z')).toBe('Aluminum')
    expect(isMaterialClass('Z')).toBe(false)
    expect(isMaterialClass('N')).toBe(true)
  })
})
