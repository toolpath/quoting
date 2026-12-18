import { describe, expect, it } from 'vitest'
import type { ProcessChoice } from '../profiles/part-inputs'
import { crib, library, machine, material } from '../profiles/test-support'
import { importInputs } from './import-inputs'

const PROFILES = {
  materials: [material('steel', 'P'), material('aluminium', 'N')],
  machines: [machine('mill'), machine('lathe')],
  libraries: [library('general', [], true), library('steel-tools', ['P'])],
}

const process = (
  id: string,
  settings: Partial<ProcessChoice> = {},
  isDefault = false,
): ProcessChoice & { isDefault: boolean } => ({
  id,
  isDefault,
  materialId: null,
  machineProfileId: null,
  toolCrib: [],
  stockProfileId: null,
  dfmRuleSetIds: [],
  ...settings,
})

const STEEL_ON_LATHE = process('steel-on-lathe', { materialId: 'steel', machineProfileId: 'lathe' })
const DEFAULT = process('default', { materialId: 'steel', machineProfileId: 'lathe' }, true)

describe('importInputs', () => {
  it('fills the workspace’s defaults where nothing is chosen and there is no default process', () => {
    expect(importInputs({}, PROFILES, [STEEL_ON_LATHE])).toEqual({
      materialId: 'aluminium',
      machineProfileId: 'mill',
      toolCrib: crib('general'),
    })
  })

  it('starts from the workspace’s default process where the process is left out', () => {
    expect(importInputs({}, PROFILES, [STEEL_ON_LATHE, DEFAULT])).toMatchObject({
      processId: 'default',
      materialId: 'steel',
      machineProfileId: 'lathe',
      toolCrib: crib('steel-tools'),
    })
  })

  it('starts from the process chosen, and from none for null', () => {
    expect(
      importInputs({ processId: 'steel-on-lathe' }, PROFILES, [STEEL_ON_LATHE, DEFAULT]),
    ).toMatchObject({ processId: 'steel-on-lathe', materialId: 'steel', machineProfileId: 'lathe' })
    const none = importInputs({ processId: null }, PROFILES, [STEEL_ON_LATHE, DEFAULT])
    expect(none).toEqual({
      materialId: 'aluminium',
      machineProfileId: 'mill',
      toolCrib: crib('general'),
    })
  })

  it('takes the material and machine chosen over the process’s, the crib following the material', () => {
    expect(
      importInputs({ materialId: 'aluminium', machineProfileId: 'mill' }, PROFILES, [DEFAULT]),
    ).toMatchObject({
      processId: 'default',
      materialId: 'aluminium',
      machineProfileId: 'mill',
      toolCrib: crib('general'),
    })
  })

  it('names a process, material or machine not the workspace’s as sent, for the server to refuse', () => {
    expect(
      importInputs(
        { processId: 'gone', materialId: 'theirs', machineProfileId: 'theirs' },
        PROFILES,
        [DEFAULT],
      ),
    ).toMatchObject({ processId: 'gone', materialId: 'theirs', machineProfileId: 'theirs' })
  })
})
