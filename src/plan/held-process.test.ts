import { describe, expect, it } from 'vitest'
import type { StockProfileSummary } from '../api'
import type { PartProfiles, ProcessChoice } from '../profiles/part-inputs'
import { crib, explicit, fusionLibrary, library, machine, material } from '../profiles/test-support'
import { heldWithProcess } from './held-process'
import type { PartInputsHeld } from './plan-draft'

const PROFILES: PartProfiles = {
  materials: [material('al', 'N'), material('steel', 'P')],
  machines: [machine('vf2'), machine('umc')],
  libraries: [library('std', ['N'], true), library('steel-only', ['P'])],
  explicitLibraries: [fusionLibrary('fusion')],
  ruleSets: [{ id: 'std-rules', name: 'Standard checks', rules: [] }],
}
const flatBar = { mode: 'automaticFlatBar' as const }
const roundStock = { mode: 'automaticRoundStock' as const }
const STOCKS: Array<StockProfileSummary> = [
  { id: 'flat', name: 'Flat Bar', units: 'mm', settings: flatBar },
  { id: 'round', name: 'Round Stock', units: 'mm', settings: roundStock },
]

const HELD: PartInputsHeld = {
  materialId: 'al',
  machineProfileId: 'vf2',
  toolCrib: crib('std'),
  stock: { policy: flatBar, profileId: 'flat' },
  dfmRuleSetIds: [],
  processId: null,
}

const STEEL_PROCESS: ProcessChoice = {
  id: 'steel-process',
  materialId: 'steel',
  machineProfileId: 'umc',
  toolCrib: [...crib('steel-only', 'deleted-library'), explicit('fusion')],
  stockProfileId: 'round',
  dfmRuleSetIds: ['std-rules', 'deleted-rules'],
}

describe('heldWithProcess', () => {
  it('replaces the five settings with the process’s, its dangling entries left out, and records it', () => {
    expect(heldWithProcess(HELD, STEEL_PROCESS, PROFILES, STOCKS)).toEqual({
      materialId: 'steel',
      machineProfileId: 'umc',
      toolCrib: [explicit('fusion'), ...crib('steel-only')],
      stock: { policy: roundStock, profileId: 'round' },
      dfmRuleSetIds: ['std-rules'],
      processId: 'steel-process',
    })
  })

  it('keeps the part’s value where the process sets none', () => {
    const blank: ProcessChoice = {
      id: 'blank',
      materialId: null,
      machineProfileId: null,
      toolCrib: [],
      stockProfileId: null,
      dfmRuleSetIds: [],
    }
    expect(
      heldWithProcess({ ...HELD, dfmRuleSetIds: ['std-rules'] }, blank, PROFILES, STOCKS),
    ).toEqual({
      ...HELD,
      dfmRuleSetIds: [],
      processId: 'blank',
    })
  })

  it.each([
    [
      'cut from a body',
      { policy: { mode: 'body' as const, bodyIndex: 1, shapeIndex: 1 }, profileId: null },
    ],
    [
      'a fixed box',
      {
        policy: {
          mode: 'fixedBox' as const,
          dimensions: { x: 1, y: 2, z: 3 },
          position: 'modelCentered' as const,
        },
        profileId: null,
      },
    ],
    [
      'a fixed cylinder',
      {
        policy: {
          mode: 'fixedCylinder' as const,
          diameter: 10,
          length: 20,
          position: 'modelCentered' as const,
        },
        profileId: null,
      },
    ],
  ])('keeps stock %s', (_, stock) => {
    const kept = heldWithProcess({ ...HELD, stock }, STEEL_PROCESS, PROFILES, STOCKS)
    expect(kept.stock).toBe(stock)
    expect(kept.materialId).toBe('steel')
  })

  it('keeps the held stock where the process’s profile is not among those loaded', () => {
    expect(heldWithProcess(HELD, STEEL_PROCESS, PROFILES, []).stock).toBe(HELD.stock)
  })
})
