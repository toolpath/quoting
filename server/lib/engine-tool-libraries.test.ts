import { In, IsNull } from 'typeorm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EnginePlanToolLibraries } from './engine'
import {
  cribFusion,
  engineToolLibraryVersions,
  planToolLibraries,
  refusedCopies,
  resolveEngineToolLibraries,
  SOME_LIBRARY_NOT_SENT,
  supersedeEngineToolLibraries,
  toolLibraryLabels,
  toolLibraryRefusalWords,
  UNKNOWN_LIBRARY,
  type CribFusion,
} from './engine-tool-libraries'
import type { CribVersion } from './explicit-tool-libraries'
import { log } from '../log'

/** A live copy as the table holds it. */
interface Copy {
  workspaceId: string
  versionId: string
  engineToolLibraryId: string
  supersededAt: Date | null
}

const mocks = vi.hoisted(() => ({
  /**
   * `engine_tool_libraries`, in memory, its unique indexes kept as the migration makes them: one
   * live copy per version (on `versionId` alone, whatever the workspace) and each Toolpath id once.
   */
  rows: [] as Array<Copy>,
  find: vi.fn(),
  update: vi.fn(),
  inserted: vi.fn(),
  findOne: vi.fn(),
  store: { get: vi.fn() },
  create: vi.fn(),
  upload: vi.fn(),
  cribVersions: vi.fn(),
}))

vi.mock('../data/db', () => ({
  getDb: async () => ({
    getRepository: () => ({
      find: mocks.find,
      update: mocks.update,
      findOne: mocks.findOne,
      createQueryBuilder: () => {
        let values: Copy
        const builder = {
          insert: () => builder,
          values: (row: Omit<Copy, 'supersededAt'>) => {
            values = { ...row, supersededAt: null }
            return builder
          },
          orIgnore: () => builder,
          execute: async () => {
            mocks.inserted(values)
            // ON CONFLICT DO NOTHING, on either unique index.
            const conflicts = mocks.rows.some(
              (row) =>
                (row.versionId === values.versionId && row.supersededAt === null) ||
                row.engineToolLibraryId === values.engineToolLibraryId,
            )
            if (!conflicts) {
              mocks.rows.push(values)
            }
          },
        }
        return builder
      },
    }),
  }),
}))
vi.mock('./storage', () => ({ getObjectStore: () => mocks.store }))
vi.mock('./engine', () => ({
  createEngineToolLibrary: mocks.create,
  uploadEngineToolLibrary: mocks.upload,
}))
vi.mock('./explicit-tool-libraries', () => ({ cribVersions: mocks.cribVersions }))

const WORKSPACE = 'workspace-1'
const KEY = 'tp_key'
const BYTES = new Uint8Array([123, 125])

const version = (fields: Partial<CribVersion> = {}): CribVersion => ({
  id: 'ver-1',
  libraryId: 'lib-1',
  deleted: false,
  name: 'Shop tools',
  number: 2,
  filename: 'shop.json',
  s3Key: `orgs/${WORKSPACE}/tool-libraries/lib-1/ver-1.json`,
  ...fields,
})

/** Toolpath making copies: each new library a new id, its file put without fault. */
let made = 0
const toolpathMakes = () => {
  mocks.create.mockImplementation(async () => {
    made += 1
    return { toolLibraryId: `engine-new-${made}`, uploadUrl: 'https://storage.example/u' }
  })
  mocks.upload.mockResolvedValue(true)
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(log, 'warn').mockImplementation(() => undefined)
  mocks.rows = []
  made = 0
  mocks.find.mockImplementation(async ({ where }: { where: { workspaceId: string } }) =>
    mocks.rows.filter((row) => row.workspaceId === where.workspaceId && row.supersededAt === null),
  )
  // Superseded copies are found too, unless the caller asks for the live one (`supersededAt`).
  mocks.findOne.mockImplementation(
    async ({
      where,
    }: {
      where: { workspaceId: string; versionId: string; supersededAt?: unknown }
    }) =>
      mocks.rows.find(
        (row) =>
          row.workspaceId === where.workspaceId &&
          row.versionId === where.versionId &&
          (where.supersededAt === undefined || row.supersededAt === null),
      ) ?? null,
  )
  mocks.store.get.mockResolvedValue(BYTES)
  toolpathMakes()
})

describe('resolveEngineToolLibraries', () => {
  it('sends a version’s live copy, making nothing', async () => {
    mocks.rows.push({
      workspaceId: WORKSPACE,
      versionId: 'ver-1',
      engineToolLibraryId: 'engine-1',
      supersededAt: null,
    })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(['engine-1'])
    expect(mocks.find).toHaveBeenCalledExactlyOnceWith({
      select: { versionId: true, engineToolLibraryId: true },
      where: { workspaceId: WORKSPACE, versionId: In(['ver-1']), supersededAt: IsNull() },
    })
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.store.get).not.toHaveBeenCalled()
  })

  it('makes, uploads and records a copy of a version with none, its file read first', async () => {
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(['engine-new-1'])
    expect(mocks.store.get).toHaveBeenCalledWith(version().s3Key)
    expect(mocks.create).toHaveBeenCalledWith(KEY, 'shop.json')
    expect(mocks.upload).toHaveBeenCalledWith('https://storage.example/u', BYTES)
    expect(mocks.store.get.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.create.mock.invocationCallOrder[0]!,
    )
    expect(mocks.inserted).toHaveBeenCalledExactlyOnceWith({
      workspaceId: WORKSPACE,
      versionId: 'ver-1',
      engineToolLibraryId: 'engine-new-1',
      supersededAt: null,
    })
  })

  it('makes one copy for sends of one version at once in this process, all given it', async () => {
    const all = await Promise.all(
      Array.from({ length: 5 }, () => resolveEngineToolLibraries(WORKSPACE, KEY, [version()])),
    )
    expect(mocks.create).toHaveBeenCalledOnce()
    expect(mocks.upload).toHaveBeenCalledOnce()
    expect(mocks.inserted).toHaveBeenCalledOnce()
    expect(new Set(all.map((ids) => JSON.stringify(ids)))).toEqual(
      new Set([JSON.stringify(['engine-new-1'])]),
    )
  })

  it('gives the copy another process recorded first, one row live', async () => {
    // Another replica records its copy while this one's file is on its way.
    mocks.upload.mockImplementation(async () => {
      mocks.rows.push({
        workspaceId: WORKSPACE,
        versionId: 'ver-1',
        engineToolLibraryId: 'engine-other',
        supersededAt: null,
      })
      return true
    })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(['engine-other'])
    expect(mocks.rows.filter((row) => row.supersededAt === null)).toHaveLength(1)
  })

  it('sends the copy just made, never the version’s superseded one', async () => {
    // Toolpath refused this copy, expired: superseded, kept so its plans still read back.
    mocks.rows.push({
      workspaceId: WORKSPACE,
      versionId: 'ver-1',
      engineToolLibraryId: 'engine-expired',
      supersededAt: new Date('2026-01-01T00:00:00Z'),
    })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(['engine-new-1'])
    expect(mocks.rows.map((row) => [row.engineToolLibraryId, row.supersededAt === null])).toEqual([
      ['engine-expired', false],
      ['engine-new-1', true],
    ])
  })

  it('makes one copy of a version the crib names twice', async () => {
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version(), version()])).toEqual([
      'engine-new-1',
      'engine-new-1',
    ])
    expect(mocks.create).toHaveBeenCalledOnce()
  })

  it('forgets a copy that could not be made, so the next send tries again', async () => {
    mocks.create.mockResolvedValueOnce(null)
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toMatchObject({
      unsent: 'not_sent',
    })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(['engine-new-1'])
    expect(mocks.create).toHaveBeenCalledTimes(2)
  })

  it('records once more a copy whose row was superseded before it was read back, sending no id unrecorded', async () => {
    mocks.findOne.mockResolvedValue(null)
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual({
      unsent: 'not_sent',
      versionId: 'ver-1',
      message: 'The tool library “Shop tools” could not be sent to Toolpath. Try again.',
    })
    expect(mocks.inserted).toHaveBeenCalledTimes(2)
    // Found the second time: that is the one sent.
    mocks.rows = []
    mocks.findOne.mockReset()
    mocks.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({ engineToolLibraryId: 'e-2' })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(['e-2'])
  })

  it('says a version whose file the store or the record failed on, without throwing', async () => {
    const notSent = {
      unsent: 'not_sent',
      versionId: 'ver-1',
      message: 'The tool library “Shop tools” could not be sent to Toolpath. Try again.',
    }
    mocks.store.get.mockRejectedValueOnce(new Error('S3 down'))
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(notSent)
    expect(mocks.create).not.toHaveBeenCalled()
    mocks.inserted.mockImplementationOnce(() => {
      throw new Error('connection reset')
    })
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual(notSent)
  })

  it('sends each version in order, a deleted library’s as any other', async () => {
    mocks.rows.push({
      workspaceId: WORKSPACE,
      versionId: 'ver-2',
      engineToolLibraryId: 'engine-2',
      supersededAt: null,
    })
    const deleted = version({ id: 'ver-9', deleted: true })
    expect(
      await resolveEngineToolLibraries(WORKSPACE, KEY, [deleted, version({ id: 'ver-2' })]),
    ).toEqual(['engine-new-1', 'engine-2'])
  })

  it('says a version whose file is gone from the store, making nothing at Toolpath', async () => {
    mocks.store.get.mockResolvedValue(null)
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual({
      unsent: 'file_missing',
      versionId: 'ver-1',
      message:
        'The tool library “Shop tools” (v2) has no file in this app’s storage. Upload a new version and update it in the tool crib.',
    })
    expect(mocks.create).not.toHaveBeenCalled()
    expect(mocks.inserted).not.toHaveBeenCalled()
  })

  it('says a version Toolpath would not make a library of, or whose file did not arrive', async () => {
    const message = 'The tool library “Shop tools” could not be sent to Toolpath. Try again.'
    mocks.create.mockResolvedValue(null)
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual({
      unsent: 'not_sent',
      versionId: 'ver-1',
      message,
    })
    expect(mocks.upload).not.toHaveBeenCalled()

    toolpathMakes()
    mocks.upload.mockResolvedValue(false)
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [version()])).toEqual({
      unsent: 'not_sent',
      versionId: 'ver-1',
      message,
    })
    expect(mocks.inserted).not.toHaveBeenCalled()
    expect(mocks.rows).toEqual([])
  })

  it('asks nothing for no versions', async () => {
    expect(await resolveEngineToolLibraries(WORKSPACE, KEY, [])).toEqual([])
    expect(mocks.find).not.toHaveBeenCalled()
  })
})

describe('cribFusion', () => {
  it('makes no query for a crib of implicit libraries alone', async () => {
    expect(await cribFusion(WORKSPACE, KEY, [{ kind: 'implicit', id: 'lib-a' }])).toEqual({
      named: [],
      versions: [],
      sent: [],
    })
    expect(mocks.cribVersions).not.toHaveBeenCalled()
    expect(mocks.find).not.toHaveBeenCalled()
  })

  it('resolves the crib’s versions in its order, another workspace’s none', async () => {
    const other = version({ id: 'ver-2', name: 'Other' })
    mocks.cribVersions.mockResolvedValue(
      new Map([
        ['ver-1', version()],
        ['ver-2', other],
      ]),
    )
    const crib = [
      { kind: 'explicit' as const, id: 'ver-2' },
      { kind: 'explicit' as const, id: 'theirs' },
      { kind: 'explicit' as const, id: 'ver-1' },
      { kind: 'implicit' as const, id: 'lib-a' },
    ]
    const fusion = await cribFusion(WORKSPACE, KEY, crib)
    expect(mocks.cribVersions).toHaveBeenCalledExactlyOnceWith(WORKSPACE, [
      'ver-2',
      'theirs',
      'ver-1',
    ])
    expect(fusion).toEqual({
      named: ['ver-2', 'theirs', 'ver-1'],
      versions: [other, version()],
      sent: ['engine-new-1', 'engine-new-2'],
    })
    // Read again for the same entries, it is what it was; for others, resolved again.
    expect(await cribFusion(WORKSPACE, KEY, crib, [fusion])).toBe(fusion)
    expect(mocks.cribVersions).toHaveBeenCalledOnce()
    await cribFusion(WORKSPACE, KEY, crib.slice(1), [fusion])
    expect(mocks.cribVersions).toHaveBeenCalledTimes(2)
  })
})

describe('supersedeEngineToolLibraries', () => {
  it('supersedes only the workspace’s live copies of the versions that were sent', async () => {
    await supersedeEngineToolLibraries(WORKSPACE, ['ver-1', 'ver-2'], ['engine-1', 'engine-2'])
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith(
      {
        workspaceId: WORKSPACE,
        versionId: In(['ver-1', 'ver-2']),
        engineToolLibraryId: In(['engine-1', 'engine-2']),
        supersededAt: IsNull(),
      },
      { supersededAt: expect.any(Date) },
    )
  })

  it('touches nothing for none', async () => {
    await supersedeEngineToolLibraries(WORKSPACE, [], [])
    await supersedeEngineToolLibraries(WORKSPACE, ['ver-1'], [])
    expect(mocks.update).not.toHaveBeenCalled()
  })
})

describe('toolLibraryRefusalWords', () => {
  const fusion: CribFusion = {
    named: ['ver-1', 'ver-2'],
    versions: [version(), version({ id: 'ver-2', name: 'Harvey', number: 1 })],
    sent: ['ENGINE-1', 'engine-2'],
  }

  it('names the library whose copy Toolpath named, else none', () => {
    expect(
      toolLibraryRefusalWords('tool_library_expired', 'Tool library engine-2 went unused', fusion),
    ).toBe('The tool library “Harvey” could not be sent to Toolpath. Try again.')
    expect(
      toolLibraryRefusalWords(
        'tool_library_not_found',
        'This organization has no tool library engine-1.',
        fusion,
      ),
    ).toBe('The tool library “Shop tools” could not be sent to Toolpath. Try again.')
    expect(toolLibraryRefusalWords('tool_library_source_changed', 'Changed.', fusion)).toBe(
      SOME_LIBRARY_NOT_SENT,
    )
  })

  it('says a library too large to plan with, by name where it can', () => {
    expect(
      toolLibraryRefusalWords('tool_library_too_large', 'Tool library engine-2 is over', fusion),
    ).toBe(
      'The tool library “Harvey” (v1) is larger than Toolpath plans with. Upload a smaller version and update it in the tool crib.',
    )
    expect(toolLibraryRefusalWords('tool_library_too_large', undefined, fusion)).toBe(
      'A tool library in this part’s tool crib is larger than Toolpath plans with. Upload a smaller version and update it in the tool crib.',
    )
  })

  it('supersedes the copy Toolpath named, else every copy sent', () => {
    expect(refusedCopies('Tool library engine-2 went unused', fusion)).toEqual({
      versionIds: ['ver-2'],
      toolLibraryIds: ['engine-2'],
    })
    expect(refusedCopies('Gone.', fusion)).toEqual({
      versionIds: ['ver-1', 'ver-2'],
      toolLibraryIds: ['ENGINE-1', 'engine-2'],
    })
  })

  it('says nothing of any other refusal', () => {
    expect(toolLibraryRefusalWords('quota_exceeded', 'engine-1', fusion)).toBeUndefined()
    expect(toolLibraryRefusalWords(undefined, 'engine-1', fusion)).toBeUndefined()
  })
})

describe('reading a plan’s libraries back', () => {
  /** A copy as read with its version and library, the library's versions numbered as given. */
  const copy = (
    engineToolLibraryId: string,
    number: number,
    library: { name: string; deletedAt?: Date | null; numbers: Array<number> },
  ) => ({
    id: `row-${engineToolLibraryId}`,
    engineToolLibraryId,
    version: {
      id: `ver-${engineToolLibraryId}`,
      number,
      library: {
        id: `lib-${library.name}`,
        name: library.name,
        deletedAt: library.deletedAt ?? null,
        versions: library.numbers.map((each) => ({ id: `v${each}`, number: each })),
      },
    },
  })

  /** A plan's libraries in Toolpath's terms: those its job read, and each tool's, by key. */
  const planLibraries = (
    reports: Array<string>,
    fromLibrary: Record<string, string> = {},
  ): EnginePlanToolLibraries => ({
    reports: reports.map((toolLibraryId) => ({ toolLibraryId })),
    fromLibrary: new Map(Object.entries(fromLibrary)),
  })

  it('reads the workspace’s copies back, superseded ones too, scoped to the workspace', async () => {
    mocks.find.mockResolvedValue([copy('engine-1', 2, { name: 'Shop tools', numbers: [1, 2] })])
    expect(await engineToolLibraryVersions(WORKSPACE, ['engine-1', 'engine-1', 'theirs'])).toEqual(
      new Map([['engine-1', { name: 'Shop tools', version: 2, deleted: false, latest: 2 }]]),
    )
    expect(mocks.find).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        where: {
          workspaceId: WORKSPACE,
          engineToolLibraryId: In(['engine-1', 'theirs']),
          version: { library: { workspaceId: WORKSPACE } },
        },
      }),
    )
  })

  it('maps current, older and deleted libraries, and one it has no record of, counting tools used', async () => {
    mocks.find.mockResolvedValue([
      copy('engine-current', 2, { name: 'Shop tools', numbers: [1, 2] }),
      copy('engine-older', 1, { name: 'Harvey', numbers: [1, 2, 3] }),
      copy('engine-deleted', 4, { name: 'Fixture', deletedAt: new Date(), numbers: [4] }),
    ])
    expect(
      await planToolLibraries(
        WORKSPACE,
        planLibraries(['engine-current', 'engine-older', 'engine-deleted', 'engine-unknown'], {
          k1: 'engine-current',
          k2: 'engine-current',
          k3: 'engine-older',
          k4: 'engine-unknown',
        }),
      ),
    ).toEqual([
      { name: 'Shop tools', version: 2, used: 2, deleted: false, newerVersion: null },
      { name: 'Harvey', version: 1, used: 1, deleted: false, newerVersion: 3 },
      // A library that supplied no tool still has its line.
      { name: 'Fixture', version: 4, used: 0, deleted: true, newerVersion: null },
      { name: UNKNOWN_LIBRARY, version: null, used: 1, deleted: false, newerVersion: null },
    ])
  })

  it('gives each line of a library listed twice that library’s count', async () => {
    mocks.find.mockResolvedValue([copy('engine-1', 1, { name: 'Shop tools', numbers: [1] })])
    const used = (
      await planToolLibraries(
        WORKSPACE,
        planLibraries(['engine-1', 'engine-1'], { k1: 'engine-1' }),
      )
    ).map((library) => library.used)
    expect(used).toEqual([1, 1])
  })

  it('reads none, asking nothing, for a plan sent with none', async () => {
    expect(await planToolLibraries(WORKSPACE, planLibraries([]))).toEqual([])
    expect(mocks.find).not.toHaveBeenCalled()
  })

  it('labels each key in fromLibrary with its library, and no key absent from it', () => {
    const labels = toolLibraryLabels(
      // Only the keys listed here get a label; which tools are listed is `parseToolSources`'s.
      planLibraries(['engine-1', 'engine-2'], {
        k1: 'engine-1',
        k2: 'engine-2',
        k3: 'engine-1',
        stray: 'engine-unlisted',
      }),
      [
        { name: 'Shop tools', version: 2 },
        { name: UNKNOWN_LIBRARY, version: null },
      ],
    )
    expect(labels).toEqual(
      new Map([
        ['k1', { name: 'Shop tools', version: 2 }],
        ['k2', { name: UNKNOWN_LIBRARY, version: null }],
        ['k3', { name: 'Shop tools', version: 2 }],
        // A library the plan's reports do not list: not this app's to name.
        ['stray', { name: UNKNOWN_LIBRARY, version: null }],
      ]),
    )
    // An empty fromLibrary (as a plan whose `tools` is null parses to) labels nothing.
    expect(
      toolLibraryLabels(planLibraries(['engine-1']), [{ name: 'Shop tools', version: 2 }]),
    ).toEqual(new Map())
  })
})
