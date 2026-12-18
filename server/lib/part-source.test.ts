import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readPartSource } from './part-source'

const mocks = vi.hoisted(() => ({
  findPart: vi.fn(),
  artifact: vi.fn(),
  read: vi.fn(),
  conditions: [] as Array<[string, unknown]>,
}))

vi.mock('./workspace-records', () => ({ findWorkspacePart: mocks.findPart }))
vi.mock('./part-artifacts', () => ({ readPartArtifact: mocks.read }))
vi.mock('../data/entities/part', () => ({ Part: class Part {} }))
vi.mock('../data/entities/part-artifact', () => ({
  PartArtifact: {
    createQueryBuilder: () => {
      const where = (sql: string, parameters: unknown) => {
        mocks.conditions.push([sql, parameters])
        return query
      }
      const query = { innerJoin: () => query, where, andWhere: where, getOne: mocks.artifact }
      return query
    },
  },
}))

const STEP = new TextEncoder().encode('ISO-10303-21;').buffer

beforeEach(() => {
  vi.resetAllMocks()
  mocks.conditions.length = 0
  mocks.findPart.mockResolvedValue({ id: 'part-2', enginePartId: 'engine-1' })
  mocks.artifact.mockResolvedValue({ partId: 'part-1' })
  mocks.read.mockResolvedValue({ body: STEP, contentType: 'model/step' })
})

describe('readPartSource', () => {
  it('serves the upload’s stored copy, looking only in the workspace', async () => {
    expect(await readPartSource('workspace-1', 'part-2')).toBe(STEP)
    expect(mocks.read).toHaveBeenCalledWith('part-1', 'source')
    expect(mocks.conditions).toContainEqual([
      'quote.workspaceId = :workspaceId',
      { workspaceId: 'workspace-1' },
    ])
  })

  it.each([
    ['none was stored', null, null],
    ['its file is gone', { partId: 'part-1' }, null],
  ])('says no copy is stored when %s', async (_, artifact, stored) => {
    mocks.artifact.mockResolvedValue(artifact)
    mocks.read.mockResolvedValue(stored)

    expect(await readPartSource('workspace-1', 'part-2')).toBe('no_copy')
  })

  it('finds nothing for a part that is not the workspace’s', async () => {
    mocks.findPart.mockResolvedValue(null)

    expect(await readPartSource('workspace-1', 'theirs')).toBe('not_found')
    expect(mocks.artifact).not.toHaveBeenCalled()
  })
})
