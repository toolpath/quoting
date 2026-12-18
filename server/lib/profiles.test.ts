import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MachineProfile } from '../data/entities/machine-profile'
import { ImplicitToolLibrary } from '../data/entities/implicit-tool-library'
import type { Material } from '../data/entities/material'
import { engineSettings } from '../../src/common/implicit-tool-libraries'
import { defaultStock, type ToolCribEntry } from '@toolpath/quoting/inputs'
import {
  machineProfiles,
  materials,
  missingSetupProfile,
  planOptions,
  planOptionsFor,
  implicitToolLibraries,
  stockProfiles,
  type QuotingInputs,
} from './profiles'
import type { EngineToolLibrary } from './engine'

const db = vi.hoisted(() => ({ transaction: vi.fn(), query: vi.fn() }))

vi.mock('../data/db', () => ({
  getDb: async () => ({
    getRepository: () => ({
      findOne: async () => ({ id: 'set-1', name: 'Deep work', rules: [] }),
    }),
    transaction: db.transaction,
    manager: { query: db.query },
  }),
  insertUnlessAny: vi.fn(),
}))

const material = (family: string): Material => ({ family }) as Material

type ImplicitSent = Extract<EngineToolLibrary, { kind: 'implicit' }>
const isImplicit = (library: EngineToolLibrary): library is ImplicitSent =>
  library.kind === 'implicit'

/**
 * The plan options of a crib of implicit libraries alone, asserted to send no `fusion` entry, its
 * libraries read as the implicit ones they are.
 */
const implicitPlanOptions = (inputs: QuotingInputs) => {
  const options = planOptions(inputs)
  const toolCrib = options.toolCrib.filter(isImplicit)
  expect(toolCrib).toEqual(options.toolCrib)
  return { ...options, toolCrib }
}

const tool = (fields: Partial<ImplicitToolLibrary>): ImplicitToolLibrary =>
  fields as ImplicitToolLibrary

/** Every family bar the two the tests supply, and corner rounders, which are never filled in. */
const REST = ['faceMill', 'bullNose', 'ballEndmill', 'chamfer', 'keyseat', 'tap'] as const

/** A family filled in at the defaults: drills and taps in both systems, the rest in `system`. */
const filled = (family: string, system: 'inch' | 'metric') =>
  family === 'drill' || family === 'tap'
    ? { enabled: true, inch: { enabled: true }, metric: { enabled: true } }
    : { enabled: true, [system]: { enabled: true } }

describe('planOptions', () => {
  it('forwards the saved machining policy independently of the current stock settings profile', async () => {
    const stock = defaultStock('automaticRoundStock')
    expect(
      await planOptionsFor('workspace-1', {
        materialId: null,
        machineProfileId: null,
        toolCrib: [],
        machiningStock: stock,
        stockProfileId: 'profile-edited-since',
      }),
    ).toMatchObject({ stock })
    expect(
      await planOptionsFor('workspace-1', {
        materialId: null,
        machineProfileId: null,
        toolCrib: [],
        machiningStock: null,
      }),
    ).not.toHaveProperty('stock')
  })
  it('forwards the crib’s libraries in order, named, the first with defaults for the rest', () => {
    const endmills = tool({
      name: 'Inch endmills',
      settings: { flatEndmill: { enabled: true, inch: { enabled: true, maxDiameter: 12.7 } } },
    })
    const drills = tool({
      name: 'Drills',
      settings: { drill: { enabled: true, inch: { enabled: true }, metric: { enabled: true } } },
    })
    const { material: kernel, toolCrib } = implicitPlanOptions({
      material: material('P'),
      machine: null,
      libraries: [endmills, drills],
    })
    expect(kernel).toBe('LowCarbonSteel')
    // The families neither supplies, at the defaults — inch, since not every tool the crib's
    // libraries make is metric, taps in both; no corner rounders — in the first library, the
    // crib's first priority, rather than in a library of their own after the shop's.
    expect(toolCrib).toEqual([
      {
        kind: 'implicit',
        name: 'Inch endmills',
        ...engineSettings(endmills.settings),
        ...engineSettings(
          Object.fromEntries(REST.map((family) => [family, filled(family, 'inch')])),
        ),
      },
      { kind: 'implicit', name: 'Drills', ...engineSettings(drills.settings) },
    ])
    // A blank minimum goes as this app's smallest tool.
    expect(toolCrib[0]?.flatEndmill?.inch?.minDiameter).toBe(0.794)
    expect(toolCrib[1]?.drill?.metric?.minDiameter).toBe(1)
  })

  it('fills in a family none of the libraries supplies on the first alone', () => {
    const endmills = tool({
      name: 'Endmills',
      settings: { flatEndmill: { enabled: true, inch: { enabled: true } } },
    })
    const chamfers = tool({
      name: 'Chamfers',
      settings: { chamfer: { enabled: true, inch: { enabled: true } } },
    })
    const [first, second] = implicitPlanOptions({
      material: null,
      machine: null,
      libraries: [endmills, chamfers],
    }).toolCrib
    expect(first?.drill).toEqual(engineSettings({ drill: filled('drill', 'inch') }).drill)
    // Supplied by the second, so not filled in on the first to take its passes.
    expect(first?.chamfer).toBeUndefined()
    expect(second).toEqual({
      kind: 'implicit',
      name: 'Chamfers',
      ...engineSettings(chamfers.settings),
    })
  })

  it('sends only the fields the Engine takes', () => {
    const bullNoses = tool({
      name: 'Bull noses',
      settings: {
        bullNose: {
          enabled: true,
          inch: { enabled: true, maxDiameter: 12.7, cornerRadii: [1.5] },
        },
      },
    })
    const [sent] = implicitPlanOptions({
      material: null,
      machine: null,
      libraries: [bullNoses],
    }).toolCrib
    expect(sent?.bullNose).toEqual({
      enabled: true,
      inch: { enabled: true, minDiameter: 0.794, maxDiameter: 12.7 },
    })
  })

  it('sizes the defaults metric when every library in the crib is metric', () => {
    const metric = tool({
      name: 'Metric drills',
      settings: { drill: { enabled: true, metric: { enabled: true } } },
    })
    const [sent] = implicitPlanOptions({
      material: material('N'),
      machine: null,
      libraries: [metric],
    }).toolCrib
    expect(sent?.flatEndmill).toEqual({
      enabled: true,
      metric: { enabled: true, minDiameter: 1, maxDiameter: 12 },
    })
    // Taps come in both, whatever the crib's system.
    expect(sent?.tap).toEqual({
      enabled: true,
      inch: { enabled: true },
      metric: { enabled: true },
    })
    // The shop's own drills stay as it described them.
    expect(sent?.drill).toEqual({ enabled: true, metric: { enabled: true, minDiameter: 1 } })
  })

  it('sends the crib as it is when it covers every family it would fill', () => {
    const all = tool({
      name: 'Everything',
      settings: Object.fromEntries(
        ['flatEndmill', 'drill', ...REST].map((family) => [
          family,
          { enabled: true, inch: { enabled: true } },
        ]),
      ),
    })
    expect(
      implicitPlanOptions({ material: material('N'), machine: null, libraries: [all] }).toolCrib,
    ).toEqual([{ kind: 'implicit', name: 'Everything', ...engineSettings(all.settings) }])
  })

  it('counts a family switched off, or with no system on, as not supplied', () => {
    const off = tool({
      name: 'Off',
      settings: {
        flatEndmill: { enabled: false, inch: { enabled: true } },
        drill: { enabled: true, inch: { enabled: false } },
      },
    })
    const [sent] = implicitPlanOptions({
      material: material('N'),
      machine: null,
      libraries: [off],
    }).toolCrib
    expect(sent?.flatEndmill).toEqual({
      enabled: true,
      inch: { enabled: true, minDiameter: 0.794, maxDiameter: 12.7 },
    })
    expect(sent?.drill).toEqual(engineSettings({ drill: filled('drill', 'inch') }).drill)
  })

  it('plans a part with nothing chosen with the defaults, bar corner rounders', () => {
    const { material: kernel, toolCrib } = implicitPlanOptions({
      material: null,
      machine: null,
      libraries: [],
    })
    expect(kernel).toBe('Aluminum')
    expect(toolCrib).toHaveLength(1)
    expect(toolCrib[0]?.name).toBe('Defaults')
    expect(toolCrib[0]?.flatEndmill).toEqual({
      enabled: true,
      inch: { enabled: true, minDiameter: 0.794, maxDiameter: 12.7 },
    })
    expect(toolCrib[0]?.drill).toEqual(engineSettings({ drill: filled('drill', 'inch') }).drill)
    expect(toolCrib[0]?.cornerRounding).toBeUndefined()
  })

  it('plans with a library’s own list for the part’s material, else its shared one', () => {
    const shared = { drill: { enabled: true, inch: { enabled: true } } }
    const aluminium = { drill: { enabled: true, inch: { enabled: true, maxDiameter: 12.7 } } }
    const library = tool({ name: 'Shop', settings: shared, materialSettings: { N: aluminium } })
    const inAluminium = implicitPlanOptions({
      material: material('N'),
      machine: null,
      libraries: [library],
    })
    expect(inAluminium.toolCrib[0]?.drill?.inch?.maxDiameter).toBe(12.7)
    const inSteel = implicitPlanOptions({
      material: material('P'),
      machine: null,
      libraries: [library],
    })
    // Steel has no list of its own, so the shared one: no largest drill set.
    expect(inSteel.toolCrib[0]?.drill?.inch?.maxDiameter).toBeUndefined()
  })

  it('forwards the machine it runs on, and leaves none out', () => {
    const haas = { name: 'Haas VF-2', maxRpm: 8100, toolChangeSeconds: '4.20' } as MachineProfile
    expect(implicitPlanOptions({ material: null, machine: haas, libraries: [] }).machine).toEqual({
      name: 'Haas VF-2',
      maxRpm: 8100,
      toolChangeSeconds: 4.2,
    })
    // None is left out: the Engine takes no null machine.
    expect(
      implicitPlanOptions({ material: null, machine: null, libraries: [] }),
    ).not.toHaveProperty('machine')
  })
})

describe('planOptions with explicit libraries', () => {
  const endmills = tool({
    id: 'endmills',
    name: 'Endmills',
    settings: { flatEndmill: { enabled: true, inch: { enabled: true } } },
  })

  it('sends no fusion entry for a crib of implicit libraries alone', () => {
    for (const libraries of [[], [endmills]]) {
      const { toolCrib } = planOptions({ material: null, machine: null, libraries })
      expect(toolCrib.map((library) => library.kind)).toEqual(['implicit'])
    }
  })
  const fallback = tool({
    id: 'default',
    name: 'Default tools',
    isFallback: true,
    settings: { drill: { enabled: true, inch: { enabled: true } } },
  })

  it('sends the uploads first, the implicit libraries as they are, and the fallback last', () => {
    const { toolCrib } = planOptions(
      { material: null, machine: null, libraries: [endmills], fallbackLibrary: fallback },
      ['engine-a', 'engine-b'],
    )
    expect(toolCrib).toEqual([
      { kind: 'fusion', toolLibraryId: 'engine-a' },
      { kind: 'fusion', toolLibraryId: 'engine-b' },
      // Nothing filled into the first implicit library: the fallback comes after it instead.
      { kind: 'implicit', name: 'Endmills', ...engineSettings(endmills.settings) },
      { kind: 'implicit', name: 'Default tools', ...engineSettings(fallback.settings) },
    ])
  })

  it('sends the fallback once, where the crib already has it', () => {
    const { toolCrib } = planOptions(
      { material: null, machine: null, libraries: [fallback, endmills], fallbackLibrary: fallback },
      ['engine-a'],
    )
    expect(toolCrib).toEqual([
      { kind: 'fusion', toolLibraryId: 'engine-a' },
      { kind: 'implicit', name: 'Default tools', ...engineSettings(fallback.settings) },
      { kind: 'implicit', name: 'Endmills', ...engineSettings(endmills.settings) },
    ])
  })

  it('leaves the fallback off a crib already sixteen long', () => {
    const uploads = Array.from({ length: 15 }, (_, index) => `engine-${index}`)
    const { toolCrib } = planOptions(
      { material: null, machine: null, libraries: [endmills], fallbackLibrary: fallback },
      uploads,
    )
    expect(toolCrib).toHaveLength(16)
    expect(toolCrib.at(-1)).toEqual({
      kind: 'implicit',
      name: 'Endmills',
      ...engineSettings(endmills.settings),
    })
  })

  it('sends a crib’s explicit libraries as Toolpath’s copies of them, first, the fallback last', async () => {
    const findDefault = vi.spyOn(ImplicitToolLibrary, 'findOneBy').mockResolvedValue(fallback)
    const { toolCrib } = await planOptionsFor(
      'workspace-1',
      {
        materialId: null,
        machineProfileId: null,
        toolCrib: [{ kind: 'explicit', id: 'ver-2' }],
      },
      ['engine-a'],
    )
    expect(toolCrib).toEqual([
      { kind: 'fusion', toolLibraryId: 'engine-a' },
      { kind: 'implicit', name: 'Default tools', ...engineSettings(fallback.settings) },
    ])
    expect(findDefault).toHaveBeenCalledExactlyOnceWith({
      workspaceId: 'workspace-1',
      isFallback: true,
    })
    findDefault.mockRestore()
  })

  it('reads no fallback library for a crib sent with no copy', async () => {
    const findDefault = vi.spyOn(ImplicitToolLibrary, 'findOneBy').mockResolvedValue(fallback)
    const { toolCrib } = await planOptionsFor('workspace-1', {
      materialId: null,
      machineProfileId: null,
      toolCrib: [],
    })
    // Planned as a crib with no library at all is.
    expect(toolCrib).toEqual(planOptions({ material: null, machine: null, libraries: [] }).toolCrib)
    expect(findDefault).not.toHaveBeenCalled()
    findDefault.mockRestore()
  })
})

describe('deleting a profile processes use', () => {
  const USING = [{ id: 'p1', name: 'Aluminium', isDefault: true }]
  beforeEach(() => {
    db.transaction.mockReset()
    db.query.mockReset()
  })
  /** A transaction on a manager that finds `row`, the processes given, and `stocks` stock profiles. */
  const inTransaction = (row: object | null, using: Array<object>, stocks = 2) => {
    const manager = {
      getRepository: () => ({ findOne: async () => row }),
      count: vi.fn(async () => stocks),
      query: vi.fn(async () => using),
      delete: vi.fn(),
      remove: vi.fn(),
    }
    db.transaction.mockImplementationOnce(async (work: (m: typeof manager) => unknown) =>
      work(manager),
    )
    return manager
  }

  it('keeps one its kind keeps before asking about processes', async () => {
    const manager = inTransaction({ id: 'std', isFallback: true }, USING)
    expect(await implicitToolLibraries.remove('workspace-1', 'std', ['p1'])).toEqual({
      kept: 'The fallback library is planned behind uploaded libraries and is what new cribs start on. Edit it instead.',
    })
    expect(manager.query).not.toHaveBeenCalled()
    expect(manager.remove).not.toHaveBeenCalled()
  })

  it('deletes one of two stock profiles no process uses: none is kept as a default any more', async () => {
    const manager = inTransaction({ id: 'flat' }, [], 2)
    expect(await stockProfiles.remove('workspace-1', 'flat')).toBe(true)
    expect(manager.remove).toHaveBeenCalledOnce()
  })

  it('keeps the workspace’s last stock profile, before asking about the processes using it', async () => {
    const manager = inTransaction({ id: 'flat', workspaceId: 'workspace-1' }, USING, 1)
    expect(await stockProfiles.remove('workspace-1', 'flat', ['p1'])).toEqual({
      kept: 'Keep at least one stock profile. Add another before deleting this one.',
    })
    expect(manager.count).toHaveBeenCalledWith(expect.anything(), {
      where: { workspaceId: 'workspace-1' },
    })
    expect(manager.query).not.toHaveBeenCalled()
    expect(manager.delete).not.toHaveBeenCalled()
    expect(manager.remove).not.toHaveBeenCalled()
  })

  it('answers the processes a process made meanwhile names it by, through its foreign key', async () => {
    db.transaction.mockRejectedValueOnce(
      Object.assign(new Error('foreign key'), {
        code: '23503',
        constraint: 'FK_processes_material',
      }),
    )
    db.query.mockResolvedValueOnce(USING)
    expect(await materials.remove('workspace-1', 'al', ['p1'])).toEqual({ usedByProcesses: USING })
  })

  it('tries once more where the process that tripped the key is gone again', async () => {
    const tripped = () =>
      Object.assign(new Error('foreign key'), { code: '23503', constraint: 'FK_other' })
    db.transaction.mockRejectedValueOnce(tripped())
    db.query.mockResolvedValue([])
    const manager = inTransaction({ id: 'al' }, [])
    expect(await materials.remove('workspace-1', 'al')).toBe(true)
    expect(manager.remove).toHaveBeenCalledOnce()

    // Tripped again: the failure as it came, not a third try.
    db.transaction.mockRejectedValueOnce(tripped()).mockRejectedValueOnce(tripped())
    await expect(materials.remove('workspace-1', 'al')).rejects.toThrow('foreign key')
    expect(db.transaction).toHaveBeenCalledTimes(4)
  })

  it('deletes the processes in the way only where each was confirmed', async () => {
    const asked = inTransaction({ id: 'al' }, USING)
    expect(await materials.remove('workspace-1', 'al')).toEqual({ usedByProcesses: USING })
    expect(asked.remove).not.toHaveBeenCalled()

    const confirmed = inTransaction({ id: 'al' }, USING)
    expect(await materials.remove('workspace-1', 'al', ['p1'])).toBe(true)
    expect(confirmed.delete).toHaveBeenCalledOnce()
    expect(confirmed.remove).toHaveBeenCalledOnce()
  })
})

describe('missingSetupProfile', () => {
  const MILL = '7a1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
  const LIBRARY = '8b2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'

  it('names a setup’s machine or library not the workspace’s, never looking one up by no id', async () => {
    const machine = vi.spyOn(machineProfiles, 'find')
    const libraries = vi.spyOn(implicitToolLibraries, 'findMany')
    machine.mockImplementation(async (_workspace, id) => (id === MILL ? ({ id } as never) : null))
    libraries.mockImplementation(
      async (_workspace, ids) =>
        new Map(ids.filter((id) => id === LIBRARY).map((id) => [id, { id } as never])),
    )
    const setup = (machineProfileId: string, toolCrib: Array<ToolCribEntry> = []) => ({
      machineProfileId,
      toolCrib,
    })
    // No machine is none chosen, as a part with none.
    expect(await missingSetupProfile('workspace-1', setup(''))).toBeNull()
    expect(await missingSetupProfile('workspace-1', setup(MILL))).toBeNull()
    expect(
      await missingSetupProfile('workspace-1', setup('', [{ kind: 'implicit', id: LIBRARY }])),
    ).toBeNull()
    expect(
      await missingSetupProfile('workspace-1', setup('9c3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a')),
    ).toBe('machine')
    expect(
      await missingSetupProfile(
        'workspace-1',
        setup('', [{ kind: 'implicit', id: '9c3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a' }]),
      ),
    ).toBe('library')
    machine.mockClear()
    libraries.mockClear()
    // An id that can't be one is refused as not the workspace's, with no lookup made by it.
    expect(await missingSetupProfile('workspace-1', setup('not-an-id'))).toBe('machine')
    expect(
      await missingSetupProfile('workspace-1', setup('', [{ kind: 'explicit', id: 'not-an-id' }])),
    ).toBe('library')
    expect(machine).not.toHaveBeenCalled()
    expect(libraries).not.toHaveBeenCalled()
  })
})
