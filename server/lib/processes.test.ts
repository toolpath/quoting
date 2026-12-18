import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ImplicitToolLibrary } from '../data/entities/implicit-tool-library'
import { Material } from '../data/entities/material'
import { Process } from '../data/entities/process'
import { StockProfile } from '../data/entities/stock-profile'
import { MAX_PROCESSES } from './process-usage'
import { defaultProcess, processes, seedDefaultProcess, setProcessDefault } from './processes'

const { manager, db, insertUnlessAny, stores, cribVersions } = vi.hoisted(() => {
  const manager = {
    find: vi.fn(),
    findOne: vi.fn(),
    findOneBy: vi.fn(),
    update: vi.fn(),
    save: vi.fn(),
    delete: vi.fn(),
    query: vi.fn(),
    countBy: vi.fn(),
  }
  const store = () => ({ findMany: vi.fn() })
  return {
    manager,
    db: { manager, transaction: vi.fn() },
    insertUnlessAny: vi.fn(),
    cribVersions: vi.fn(),
    stores: {
      materials: store(),
      machineProfiles: store(),
      stockProfiles: store(),
      implicitToolLibraries: store(),
      dfmRuleSets: store(),
    },
  }
})

vi.mock('../data/db', () => ({ getDb: vi.fn(async () => db), insertUnlessAny }))
vi.mock('./profiles', () => stores)
vi.mock('./explicit-tool-libraries', () => ({ cribVersions }))

const WORKSPACE = 'workspace-1'

const row = (fields: Partial<Process> = {}): Process =>
  Object.assign(new Process(), {
    id: 'process-1',
    workspaceId: WORKSPACE,
    name: '3-axis aluminium',
    isDefault: false,
    materialId: null,
    machineProfileId: null,
    stockProfileId: null,
    toolCrib: [],
    dfmRuleSetIds: [],
    ...fields,
  })

const INPUT = {
  name: '3-axis aluminium',
  isDefault: false,
  materialId: 'aluminium',
  machineProfileId: null,
  toolCrib: [],
  stockProfileId: null,
  dfmRuleSetIds: [],
}

const named = (...names: Array<string>) =>
  new Map(names.map((name) => [name, { id: name, name: `${name} name` }]))

/** A unique violation of `constraint`, as the driver reports it. */
const violation = (constraint: string) =>
  Object.assign(new Error('duplicate'), {
    code: '23505',
    constraint,
  })

beforeEach(() => {
  vi.resetAllMocks()
  db.transaction.mockImplementation(async (work: (m: typeof manager) => unknown) => work(manager))
  manager.save.mockImplementation(async (saved: Process) => saved)
  manager.countBy.mockResolvedValue(0)
  for (const store of Object.values(stores)) {
    store.findMany.mockResolvedValue(new Map())
  }
  cribVersions.mockResolvedValue(new Map())
})

describe('processes.list', () => {
  it('lists the workspace’s processes default first, then by name, each setting named', async () => {
    manager.find.mockResolvedValue([
      row({
        materialId: 'aluminium',
        machineProfileId: 'haas',
        stockProfileId: 'flat',
        toolCrib: [
          { kind: 'explicit', id: 'fusion@v1' },
          { kind: 'explicit', id: 'gone@v1' },
          { kind: 'implicit', id: 'tools' },
        ],
        dfmRuleSetIds: ['gone', 'standard'],
      }),
    ])
    stores.materials.findMany.mockResolvedValue(named('aluminium'))
    stores.machineProfiles.findMany.mockResolvedValue(named('haas'))
    stores.stockProfiles.findMany.mockResolvedValue(named('flat'))
    stores.implicitToolLibraries.findMany.mockResolvedValue(named('tools'))
    stores.dfmRuleSets.findMany.mockResolvedValue(named('standard'))
    cribVersions.mockResolvedValue(
      new Map([
        ['fusion@v1', { deleted: false }],
        ['gone@v1', { deleted: true }],
      ]),
    )

    const [listed] = await processes.list(WORKSPACE)

    expect(manager.find).toHaveBeenCalledWith(Process, {
      where: { workspaceId: WORKSPACE },
      order: { isDefault: 'DESC', name: 'ASC' },
    })
    expect(stores.dfmRuleSets.findMany).toHaveBeenCalledWith(WORKSPACE, ['gone', 'standard'])
    expect(cribVersions).toHaveBeenCalledWith(WORKSPACE, ['fusion@v1', 'gone@v1'])
    // A set or uploaded library since deleted is passed over; uploaded libraries are counted.
    expect(listed?.names).toEqual({
      material: 'aluminium name',
      machine: 'haas name',
      implicitLibraries: ['tools name'],
      explicitLibraries: 1,
      stock: 'flat name',
      dfmRuleSets: ['standard name'],
    })
  })

  it('names a setting the process leaves unset as none', async () => {
    manager.find.mockResolvedValue([row()])
    const [listed] = await processes.list(WORKSPACE)
    expect(listed?.names).toEqual({
      material: null,
      machine: null,
      implicitLibraries: [],
      explicitLibraries: 0,
      stock: null,
      dfmRuleSets: [],
    })
  })
})

describe('processes.create and update', () => {
  it('unmarks the workspace’s default in the same transaction before making a new one the default', async () => {
    const created = await processes.create(WORKSPACE, { ...INPUT, isDefault: true })
    expect(manager.update).toHaveBeenCalledWith(
      Process,
      { workspaceId: WORKSPACE, isDefault: true },
      { isDefault: false },
    )
    expect(manager.update.mock.invocationCallOrder[0]).toBeLessThan(
      manager.save.mock.invocationCallOrder[0]!,
    )
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE, isDefault: true, materialId: 'aluminium' }),
    )
    expect(created).toMatchObject({ name: '3-axis aluminium', isDefault: true })
  })

  it('leaves the workspace’s default alone for a process that is not one', async () => {
    await processes.create(WORKSPACE, INPUT)
    expect(manager.update).not.toHaveBeenCalled()
    expect(manager.save).toHaveBeenCalledWith(expect.objectContaining({ isDefault: false }))
  })

  it('tells a name taken from a default made at the same moment by the index each trips', async () => {
    manager.save.mockRejectedValueOnce(violation('UQ_processes_workspace_name'))
    expect(await processes.create(WORKSPACE, INPUT)).toBe('duplicate_name')
    manager.save.mockRejectedValueOnce(violation('UQ_processes_workspace_default'))
    expect(await processes.create(WORKSPACE, { ...INPUT, isDefault: true })).toBe('default_changed')
    manager.save.mockRejectedValueOnce(violation('UQ_something_else'))
    await expect(processes.create(WORKSPACE, INPUT)).rejects.toThrow('duplicate')
  })

  it('refuses a setting deleted between the check and the save, as the check would have', async () => {
    for (const [constraint, refused] of [
      ['FK_processes_material', 'unknown_material'],
      ['FK_processes_machine_profile', 'unknown_machine'],
      ['FK_processes_stock_profile', 'unknown_stock'],
    ]) {
      manager.save.mockRejectedValueOnce(
        Object.assign(new Error('foreign key'), { code: '23503', constraint }),
      )
      expect(await processes.create(WORKSPACE, INPUT)).toMatchObject({ refused })
    }
    manager.save.mockRejectedValueOnce(
      Object.assign(new Error('foreign key'), {
        code: '23503',
        constraint: 'FK_processes_workspace',
      }),
    )
    await expect(processes.create(WORKSPACE, INPUT)).rejects.toThrow('foreign key')
  })

  it('refuses a new process past the workspace’s most, counted under its row lock, saving nothing', async () => {
    manager.countBy.mockResolvedValue(MAX_PROCESSES - 1)
    expect(await processes.create(WORKSPACE, INPUT)).toMatchObject({ name: '3-axis aluminium' })
    expect(manager.query).toHaveBeenCalledWith(expect.stringContaining('FOR NO KEY UPDATE'), [
      WORKSPACE,
    ])
    expect(manager.query.mock.invocationCallOrder[0]).toBeLessThan(
      manager.countBy.mock.invocationCallOrder[0]!,
    )
    expect(manager.countBy).toHaveBeenCalledWith(Process, { workspaceId: WORKSPACE })

    manager.save.mockClear()
    manager.countBy.mockResolvedValue(MAX_PROCESSES)
    expect(await processes.create(WORKSPACE, { ...INPUT, isDefault: true })).toEqual({
      refused: 'too_many_processes',
      message: `An organization has at most ${MAX_PROCESSES} processes. Delete one before adding another.`,
    })
    expect(manager.update).not.toHaveBeenCalled()
    expect(manager.save).not.toHaveBeenCalled()
  })

  it('edits only one of the workspace’s processes, and may unmark the default', async () => {
    manager.findOneBy.mockResolvedValueOnce(null)
    expect(await processes.update(WORKSPACE, 'other', INPUT)).toBe('not_found')
    expect(manager.findOneBy).toHaveBeenCalledWith(Process, { id: 'other', workspaceId: WORKSPACE })

    // An edit adds none: it is not counted, at the most or not.
    manager.countBy.mockResolvedValue(MAX_PROCESSES)
    manager.findOneBy.mockResolvedValueOnce(row({ isDefault: true }))
    expect(
      await processes.update(WORKSPACE, 'process-1', { ...INPUT, name: 'Renamed' }),
    ).toMatchObject({
      name: 'Renamed',
      isDefault: false,
    })
    expect(manager.countBy).not.toHaveBeenCalled()
  })
})

describe('processes.remove', () => {
  it('deletes any of the workspace’s processes, the default too, and nothing of another workspace’s', async () => {
    manager.delete.mockResolvedValueOnce({ affected: 1 })
    expect(await processes.remove(WORKSPACE, 'process-1')).toBe(true)
    expect(manager.delete).toHaveBeenCalledWith(Process, {
      id: 'process-1',
      workspaceId: WORKSPACE,
    })
    manager.delete.mockResolvedValueOnce({ affected: 0 })
    expect(await processes.remove(WORKSPACE, 'theirs')).toBe('not_found')
  })
})

describe('setProcessDefault', () => {
  it('makes one of the workspace’s processes the default, or unmarks it, and refuses another workspace’s', async () => {
    manager.findOneBy.mockResolvedValueOnce(row())
    expect(await setProcessDefault(WORKSPACE, 'process-1', true)).toMatchObject({ isDefault: true })
    expect(manager.update).toHaveBeenCalledOnce()

    manager.findOneBy.mockResolvedValueOnce(row({ isDefault: true }))
    expect(await setProcessDefault(WORKSPACE, 'process-1', false)).toMatchObject({
      isDefault: false,
    })
    expect(manager.update).toHaveBeenCalledOnce()

    manager.findOneBy.mockResolvedValueOnce(null)
    expect(await setProcessDefault(WORKSPACE, 'theirs', true)).toBe('not_found')
  })
})

describe('defaultProcess', () => {
  it('is the workspace’s default, or none', async () => {
    manager.findOneBy.mockResolvedValueOnce(null)
    expect(await defaultProcess(WORKSPACE)).toBeNull()
    expect(manager.findOneBy).toHaveBeenCalledWith(Process, {
      workspaceId: WORKSPACE,
      isDefault: true,
    })
  })
})

describe('seedDefaultProcess', () => {
  it('makes "Default" of what the workspace’s new parts start with, unless it has a process', async () => {
    manager.findOne.mockImplementation(async (entity: unknown, { where }: { where: object }) =>
      entity === Material
        ? 'family' in where
          ? { id: 'aluminium' }
          : { id: 'brass' }
        : entity === StockProfile
          ? { id: 'flat' }
          : { id: 'haas' },
    )
    manager.findOneBy.mockImplementation(async (entity: unknown) =>
      entity === ImplicitToolLibrary ? { id: 'tools' } : null,
    )

    await seedDefaultProcess(WORKSPACE)

    expect(manager.findOne).toHaveBeenCalledWith(Material, {
      where: { workspaceId: WORKSPACE, family: 'N' },
      order: { name: 'ASC', id: 'ASC' },
    })
    // The first stock profile by name; the fallback library as the crib.
    expect(manager.findOne).toHaveBeenCalledWith(StockProfile, {
      where: { workspaceId: WORKSPACE },
      order: { name: 'ASC', id: 'ASC' },
    })
    expect(manager.findOneBy).toHaveBeenCalledWith(ImplicitToolLibrary, {
      workspaceId: WORKSPACE,
      isFallback: true,
    })
    expect(insertUnlessAny).toHaveBeenCalledWith(
      Process,
      { workspaceId: WORKSPACE },
      {
        workspaceId: WORKSPACE,
        name: 'Default',
        isDefault: true,
        materialId: 'aluminium',
        machineProfileId: 'haas',
        stockProfileId: 'flat',
        toolCrib: [{ kind: 'implicit', id: 'tools' }],
        // No rule sets: every set.
        dfmRuleSetIds: [],
      },
      // Outside a transaction of the caller's.
      undefined,
    )
  })

  it('leaves unset what the workspace has none of', async () => {
    manager.findOne.mockResolvedValue(null)
    manager.findOneBy.mockResolvedValue(null)

    await seedDefaultProcess(WORKSPACE)

    expect(insertUnlessAny).toHaveBeenCalledWith(
      Process,
      { workspaceId: WORKSPACE },
      expect.objectContaining({
        materialId: null,
        machineProfileId: null,
        stockProfileId: null,
        toolCrib: [],
        dfmRuleSetIds: [],
      }),
      undefined,
    )
  })
})
