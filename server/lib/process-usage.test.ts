import { In, type EntityManager } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Process } from '../data/entities/process'
import { clearProcessesUsing, processesUsing, type ProcessUse } from './process-usage'

const WORKSPACE = 'workspace-1'
const USING = [
  { id: 'p1', name: '3-axis aluminium', isDefault: true },
  { id: 'p2', name: 'Prototype', isDefault: false },
]

const manager = { query: vi.fn(), delete: vi.fn() }
const asManager = manager as unknown as EntityManager

beforeEach(() => {
  vi.resetAllMocks()
  manager.query.mockResolvedValue(USING)
})

describe('processesUsing', () => {
  it.each<[ProcessUse, RegExp, unknown]>([
    [{ kind: 'material', id: 'm' }, /"materialId" = \$2/, 'm'],
    [{ kind: 'machine', id: 'm' }, /"machineProfileId" = \$2/, 'm'],
    [{ kind: 'stock', id: 's' }, /"stockProfileId" = \$2/, 's'],
    [{ kind: 'dfmRuleSet', id: 'd' }, /"dfmRuleSetIds" @> ARRAY\[\$2\]::uuid\[\]/, 'd'],
    [
      { kind: 'implicitLibrary', id: 'i' },
      /"toolCrib" @> \$2::jsonb/,
      '[{"kind":"implicit","id":"i"}]',
    ],
    [
      { kind: 'explicitLibrary', versionIds: ['v1', 'v2'] },
      /entry->>'kind' = 'explicit' AND entry->>'id' = ANY\(\$2::text\[\]\)/,
      ['v1', 'v2'],
    ],
  ])('finds the workspace’s processes using a %o', async (use, condition, parameter) => {
    expect(await processesUsing(asManager, WORKSPACE, use)).toEqual(USING)
    const [sql, parameters] = manager.query.mock.calls[0]!
    expect(sql).toMatch(/WHERE "workspaceId" = \$1 AND /)
    expect(sql).toMatch(condition)
    expect(parameters).toEqual([WORKSPACE, parameter])
  })

  it('asks nothing for an uploaded library with no versions', async () => {
    expect(
      await processesUsing(asManager, WORKSPACE, { kind: 'explicitLibrary', versionIds: [] }),
    ).toEqual([])
    expect(manager.query).not.toHaveBeenCalled()
  })
})

describe('clearProcessesUsing', () => {
  const use: ProcessUse = { kind: 'material', id: 'm' }

  it('answers the processes in the way, and deletes nothing, until confirmed', async () => {
    expect(await clearProcessesUsing(asManager, WORKSPACE, use, [])).toEqual({
      usedByProcesses: USING,
    })
    expect(manager.delete).not.toHaveBeenCalled()
  })

  it('asks again with the processes now in the way where one was not among those confirmed', async () => {
    // The person saw only p2; p1 came to use the material while they were asked.
    expect(await clearProcessesUsing(asManager, WORKSPACE, use, ['p2'])).toEqual({
      usedByProcesses: USING,
    })
    expect(manager.delete).not.toHaveBeenCalled()
  })

  it('deletes only the processes it finds, never by an id confirmed', async () => {
    manager.query.mockResolvedValue([USING[1]])
    expect(
      await clearProcessesUsing(asManager, WORKSPACE, use, ['p2', 'not-in-the-way']),
    ).toBeNull()
    expect(manager.delete).toHaveBeenCalledExactlyOnceWith(Process, {
      workspaceId: WORKSPACE,
      id: In(['p2']),
    })
  })

  it('deletes the workspace’s processes in the way once each is confirmed, the default among them', async () => {
    expect(await clearProcessesUsing(asManager, WORKSPACE, use, ['p1', 'p2'])).toBeNull()
    expect(manager.delete).toHaveBeenCalledExactlyOnceWith(Process, {
      workspaceId: WORKSPACE,
      id: In(['p1', 'p2']),
    })
  })

  it('has nothing to ask or delete where no process uses it', async () => {
    manager.query.mockResolvedValue([])
    expect(await clearProcessesUsing(asManager, WORKSPACE, use, [])).toBeNull()
    expect(manager.delete).not.toHaveBeenCalled()
  })
})
