import { createHash } from 'node:crypto'
import { In, IsNull } from 'typeorm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ExplicitToolLibrary } from '../data/entities/explicit-tool-library'
import { ExplicitToolLibraryVersion } from '../data/entities/explicit-tool-library-version'
import {
  addExplicitToolLibraryVersion,
  createExplicitToolLibrary,
  cribVersions,
  deleteExplicitToolLibrary,
  listExplicitToolLibraries,
  MAX_TOOL_LIBRARY_BYTES,
  PARSE_SLOTS,
  PARSE_WAIT_MS,
  parseFusionLibrary,
  renameExplicitToolLibrary,
  toolLibraryNameTaken,
  withParseSlot,
  type ParsedToolLibrary,
} from './explicit-tool-libraries'
import { log } from '../log'

const mocks = vi.hoisted(() => ({
  explicit: { findOne: vi.fn(), find: vi.fn(), update: vi.fn() },
  /** Version rows: added, read, and never anything else. */
  versions: {
    findOne: vi.fn(),
    find: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    remove: vi.fn(),
    save: vi.fn(),
  },
  implicit: { findOne: vi.fn() },
  /** The rows a create's transaction saves, in order. */
  saved: vi.fn(),
  store: { put: vi.fn(), delete: vi.fn(), deletePrefix: vi.fn() },
}))

const repositoryOf = (entity: unknown) =>
  entity === ExplicitToolLibrary
    ? mocks.explicit
    : entity === ExplicitToolLibraryVersion
      ? mocks.versions
      : mocks.implicit

vi.mock('../data/db', () => ({
  getDb: async () => ({
    getRepository: repositoryOf,
    transaction: async (work: (manager: unknown) => Promise<unknown>) =>
      work({
        create: (entity: new () => object, row: object) => Object.assign(new entity(), row),
        save: mocks.saved,
        findOne: (entity: unknown, options: unknown): unknown =>
          repositoryOf(entity).findOne(options),
        // Only a library is ever updated: its versions never are.
        update: (entity: unknown, where: unknown, set: unknown): unknown =>
          entity === ExplicitToolLibrary
            ? mocks.explicit.update(where, set)
            : mocks.versions.update(where, set),
        // No process uses the library.
        query: async () => [],
      }),
  }),
}))
vi.mock('./storage', () => ({ getObjectStore: () => mocks.store }))

const WORKSPACE = 'workspace-1'
const blob = (value: unknown) => new Blob([JSON.stringify(value, null, 2)])
const LIBRARY = {
  data: [
    { type: 'flat end mill', description: '1/4 flat', 'start-values': { presets: [{ f: 1 }] } },
    { type: 'flat end mill', description: '1/2 flat' },
    { type: 'drill', description: '#7' },
  ],
  version: 21,
}

const parsed = async (value: unknown = LIBRARY): Promise<ParsedToolLibrary> => {
  const library = await parseFusionLibrary(blob(value))
  if ('refused' in library) {
    throw new Error(library.message)
  }
  return library
}

const version = (fields: Partial<ExplicitToolLibraryVersion> = {}) =>
  Object.assign(new ExplicitToolLibraryVersion(), {
    id: 'ver-1',
    libraryId: 'lib-1',
    number: 1,
    filename: 'shop.json',
    s3Key: `orgs/${WORKSPACE}/tool-libraries/lib-1/ver-1.json`,
    sha256: 'old',
    sizeBytes: 10,
    toolCount: 1,
    createdAt: new Date('2026-11-04T00:00:00Z'),
    ...fields,
  })

const library = (fields: Partial<ExplicitToolLibrary> = {}) =>
  Object.assign(new ExplicitToolLibrary(), {
    id: 'lib-1',
    workspaceId: WORKSPACE,
    name: 'Shop tools',
    deletedAt: null,
    versions: [version()],
    ...fields,
  })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.explicit.findOne.mockResolvedValue(null)
  mocks.implicit.findOne.mockResolvedValue(null)
  mocks.saved.mockImplementation(async (row: object) =>
    Object.assign(row, { createdAt: new Date('2026-11-11T00:00:00Z') }),
  )
})

describe('parseFusionLibrary', () => {
  it('minifies the JSON, changing nothing else — presets kept — and hashes what it stores', async () => {
    const library = await parsed()
    const text = new TextDecoder().decode(library.bytes)
    expect(text).toBe(JSON.stringify(LIBRARY))
    expect(library.sha256).toBe(createHash('sha256').update(library.bytes).digest('hex'))
    expect(library.toolCount).toBe(3)
  })

  it.each([
    ['not JSON', new Blob(['{"data": ['])],
    ['no data list', blob({ tools: [] })],
    ['an outer list', blob([{ type: 'drill' }])],
    ['an entry not an object', blob({ data: [{ type: 'drill' }, 7] })],
  ])('refuses a file that is %s', async (_label, file) => {
    const refusal = await parseFusionLibrary(file)
    expect(refusal).toMatchObject({ refused: 'invalid_tool_library', status: 400 })
    // Said in the person's words: no field of the file is named.
    expect(refusal).toMatchObject({
      message: expect.stringMatching(
        /^That file is not .*Export the library from Fusion as JSON\.$/,
      ),
    })
    expect(JSON.stringify(refusal)).not.toContain('"data"')
  })

  it('refuses a library over 64 MiB once minified, saying the limit as sizes are shown', async () => {
    const large = { data: [{ type: 'drill', description: 'x'.repeat(MAX_TOOL_LIBRARY_BYTES) }] }
    expect(await parseFusionLibrary(blob(large))).toMatchObject({
      refused: 'tool_library_too_large',
      status: 413,
      message: 'That library is larger than 67.1 MB.',
    })
  })
})

const KEY = new RegExp(`^orgs/${WORKSPACE}/tool-libraries/[0-9a-f-]{36}/[0-9a-f-]{36}\\.json$`)
const NEW_VERSION_KEY = new RegExp(`^orgs/${WORKSPACE}/tool-libraries/lib-1/[0-9a-f-]{36}\\.json$`)

/** The rows a create's transaction saved, as `[entity, row]`. */
const savedRows = () =>
  mocks.saved.mock.calls.map(([row]) => [(row as object).constructor, { ...(row as object) }])

describe('createExplicitToolLibrary', () => {
  it('stores the file under its version’s key, then records the library and its version 1 together', async () => {
    const file = await parsed()
    const summary = await createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'shop.json', file)
    const [key, stored, type] = mocks.store.put.mock.calls[0]!
    expect(key).toMatch(KEY)
    expect([stored, type]).toEqual([file.bytes, 'application/json'])
    const [[, row], [, first]] = savedRows() as [
      [unknown, { id: string } & Record<string, unknown>],
      [unknown, { id: string } & Record<string, unknown>],
    ]
    expect(row).toMatchObject({ workspaceId: WORKSPACE, name: 'Shop tools', deletedAt: null })
    expect(first).toMatchObject({
      libraryId: row.id,
      number: 1,
      filename: 'shop.json',
      s3Key: key,
      sha256: file.sha256,
      sizeBytes: file.bytes.byteLength,
      toolCount: 3,
    })
    // The key is the library's and the version's ids, made before the file was written.
    expect(key).toBe(`orgs/${WORKSPACE}/tool-libraries/${row.id}/${first.id}.json`)
    expect(mocks.store.put.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.saved.mock.invocationCallOrder[0]!,
    )
    expect(summary).toEqual({
      id: row.id,
      name: 'Shop tools',
      deleted: false,
      latest: {
        id: first.id,
        number: 1,
        filename: 'shop.json',
        sizeBytes: file.bytes.byteLength,
        toolCount: 3,
        createdAt: '2026-11-11T00:00:00.000Z',
      },
      versions: [{ id: first.id, number: 1, toolCount: 3 }],
    })
  })

  it('refuses a name either kind of the workspace’s live libraries has, storing nothing', async () => {
    mocks.implicit.findOne.mockResolvedValueOnce({ id: 'implicit-1' })
    expect(
      await createExplicitToolLibrary(WORKSPACE, 'Default tools', 'a.json', await parsed()),
    ).toBe('duplicate_name')
    expect(mocks.implicit.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: WORKSPACE, name: 'Default tools' } }),
    )
    mocks.explicit.findOne.mockResolvedValueOnce({ id: 'lib-2' })
    expect(await createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'a.json', await parsed())).toBe(
      'duplicate_name',
    )
    expect(mocks.explicit.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: WORKSPACE, name: 'Shop tools', deletedAt: IsNull() },
      }),
    )
    expect(mocks.store.put).not.toHaveBeenCalled()
  })

  it('takes its file back when the record loses a race for the name', async () => {
    mocks.saved.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }))
    expect(await createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'a.json', await parsed())).toBe(
      'duplicate_name',
    )
    expect(mocks.store.delete).toHaveBeenCalledExactlyOnceWith(mocks.store.put.mock.calls[0]![0])
  })

  it('still answers a lost name race when its file cannot be taken back, warning with the prefix alone', async () => {
    mocks.saved.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }))
    mocks.store.delete.mockRejectedValueOnce(
      Object.assign(new Error('denied'), { name: 'AccessDenied' }),
    )
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    expect(await createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'a.json', await parsed())).toBe(
      'duplicate_name',
    )
    const key = mocks.store.put.mock.calls[0]![0] as string
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      prefix: key.slice(0, key.lastIndexOf('/') + 1),
      errorName: 'AccessDenied',
      errorStack: expect.any(Array),
    })
  })

  it('records nothing when the file cannot be stored', async () => {
    mocks.store.put.mockRejectedValueOnce(new Error('store down'))
    await expect(
      createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'a.json', await parsed()),
    ).rejects.toThrow('store down')
    expect(mocks.saved).not.toHaveBeenCalled()
  })

  it('takes its file back and rethrows when either record fails otherwise', async () => {
    mocks.saved
      .mockImplementationOnce(async (row: object) => row)
      .mockRejectedValueOnce(new Error('db down'))
    await expect(
      createExplicitToolLibrary(WORKSPACE, 'Shop tools', 'a.json', await parsed()),
    ).rejects.toThrow('db down')
    expect(mocks.store.delete).toHaveBeenCalledExactlyOnceWith(mocks.store.put.mock.calls[0]![0])
  })

  it.each([
    ['path separators', '../../etc\\shop.json', 'shop.json'],
    ['control characters', '\u0000shop\u0007\n.json', '_shop__.json'],
    ['nothing recognizable', '\u0000\u0001.json', 'tool-library.json'],
  ])('keeps a filename with %s as its safe basename', async (_label, name, kept) => {
    await createExplicitToolLibrary(WORKSPACE, 'Shop tools', name, await parsed())
    expect(savedRows()[1]![1]).toMatchObject({ filename: kept })
  })

  it('keeps an extremely long filename short', async () => {
    await createExplicitToolLibrary(
      WORKSPACE,
      'Shop tools',
      `${'x'.repeat(10_000)}.json`,
      await parsed(),
    )
    expect(savedRows()[1]![1]).toMatchObject({ filename: `${'x'.repeat(100)}.json` })
  })
})

describe('toolLibraryNameTaken', () => {
  it('leaves an implicit library its own name, but not an explicit one with the same id', async () => {
    const self = { kind: 'implicit', id: 'implicit-1' } as const
    mocks.implicit.findOne.mockResolvedValueOnce({ id: 'implicit-1' })
    expect(await toolLibraryNameTaken(WORKSPACE, 'Shop tools', self)).toBe(false)
    mocks.explicit.findOne.mockResolvedValueOnce({ id: 'implicit-1' })
    expect(await toolLibraryNameTaken(WORKSPACE, 'Shop tools', self)).toBe(true)
    mocks.implicit.findOne.mockResolvedValueOnce({ id: 'implicit-2' })
    expect(await toolLibraryNameTaken(WORKSPACE, 'Shop tools', self)).toBe(true)
  })

  it('reads a deleted library’s name as free', async () => {
    expect(await toolLibraryNameTaken(WORKSPACE, 'Old tools')).toBe(false)
    expect(mocks.explicit.findOne).toHaveBeenCalledWith({
      select: { id: true },
      where: { workspaceId: WORKSPACE, name: 'Old tools', deletedAt: IsNull() },
    })
  })
})

describe('addExplicitToolLibraryVersion', () => {
  beforeEach(() => {
    mocks.explicit.findOne.mockImplementation(
      async ({ where }: { where: { id: string; workspaceId: string } }) =>
        where.workspaceId === WORKSPACE && where.id === 'lib-1' ? library() : null,
    )
    mocks.versions.findOne.mockResolvedValue(version({ number: 2, sha256: 'old' }))
  })

  it('stores the file under a key of its own, then adds it numbered one past the latest', async () => {
    const file = await parsed()
    mocks.explicit.findOne
      .mockResolvedValueOnce(library())
      .mockResolvedValueOnce(
        library({ versions: [version(), version({ id: 'ver-3', number: 3, toolCount: 3 })] }),
      )
    const summary = await addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'v3.json', file)
    expect(mocks.explicit.findOne).toHaveBeenNthCalledWith(1, {
      select: { id: true },
      where: { id: 'lib-1', workspaceId: WORKSPACE, deletedAt: IsNull() },
    })
    expect(mocks.versions.findOne).toHaveBeenCalledWith({
      select: { number: true, sha256: true },
      where: { libraryId: 'lib-1' },
      order: { number: 'DESC' },
    })
    const [key, bytes] = mocks.store.put.mock.calls[0]!
    expect(key).toMatch(NEW_VERSION_KEY)
    expect(bytes).toBe(file.bytes)
    const [inserted] = mocks.versions.insert.mock.calls[0]!
    expect(inserted).toEqual({
      id: expect.any(String),
      libraryId: 'lib-1',
      number: 3,
      s3Key: key,
      filename: 'v3.json',
      sha256: file.sha256,
      sizeBytes: file.bytes.byteLength,
      toolCount: 3,
    })
    expect(key).toBe(
      `orgs/${WORKSPACE}/tool-libraries/lib-1/${(inserted as { id: string }).id}.json`,
    )
    expect(mocks.store.put.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.versions.insert.mock.invocationCallOrder[0]!,
    )
    expect(summary).toMatchObject({
      latest: { id: 'ver-3', number: 3 },
      versions: [
        { id: 'ver-1', number: 1 },
        { id: 'ver-3', number: 3 },
      ],
    })
  })

  it('refuses the latest version’s very file, storing nothing', async () => {
    const file = await parsed()
    mocks.versions.findOne.mockResolvedValue(version({ number: 2, sha256: file.sha256 }))
    expect(await addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'same.json', file)).toBe(
      'same_file',
    )
    expect(mocks.store.put).not.toHaveBeenCalled()
    expect(mocks.versions.insert).not.toHaveBeenCalled()
  })

  it('loses a race for the number cleanly: its own file taken back, the winner’s left', async () => {
    mocks.versions.insert.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }))
    expect(await addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'v3.json', await parsed())).toBe(
      'library_changed',
    )
    expect(mocks.store.delete).toHaveBeenCalledExactlyOnceWith(mocks.store.put.mock.calls[0]![0])
  })

  it('still answers a lost number race when its file cannot be taken back', async () => {
    mocks.versions.insert.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }))
    mocks.store.delete.mockRejectedValueOnce(
      Object.assign(new Error('denied'), { name: 'AccessDenied' }),
    )
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    expect(await addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'v3.json', await parsed())).toBe(
      'library_changed',
    )
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      prefix: `orgs/${WORKSPACE}/tool-libraries/lib-1/`,
      errorName: 'AccessDenied',
      errorStack: expect.any(Array),
    })
  })

  it('takes its file back and rethrows when the record fails otherwise', async () => {
    mocks.versions.insert.mockRejectedValueOnce(new Error('db down'))
    await expect(
      addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'v3.json', await parsed()),
    ).rejects.toThrow('db down')
    expect(mocks.store.delete).toHaveBeenCalledExactlyOnceWith(mocks.store.put.mock.calls[0]![0])
  })

  it('records nothing when the file cannot be stored', async () => {
    mocks.store.put.mockRejectedValueOnce(new Error('store down'))
    await expect(
      addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'v3.json', await parsed()),
    ).rejects.toThrow('store down')
    expect(mocks.versions.insert).not.toHaveBeenCalled()
  })

  it('finds nothing of another workspace’s, nor a deleted library, storing nothing', async () => {
    expect(
      await addExplicitToolLibraryVersion('workspace-2', 'lib-1', 'a.json', await parsed()),
    ).toBe('not_found')
    mocks.explicit.findOne.mockResolvedValue(null)
    expect(await addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'a.json', await parsed())).toBe(
      'not_found',
    )
    expect(mocks.store.put).not.toHaveBeenCalled()
  })
})

describe('renameExplicitToolLibrary', () => {
  it('writes the name alone of a live library, keeping its own name and refusing another’s', async () => {
    mocks.explicit.update.mockResolvedValue({ affected: 1 })
    // The name check finds the library itself: no clash.
    mocks.explicit.findOne.mockResolvedValueOnce({ id: 'lib-1' }).mockResolvedValueOnce(library())
    expect(await renameExplicitToolLibrary(WORKSPACE, 'lib-1', 'Shop tools')).toMatchObject({
      name: 'Shop tools',
      latest: { id: 'ver-1' },
    })
    expect(mocks.explicit.update).toHaveBeenCalledWith(
      { id: 'lib-1', workspaceId: WORKSPACE, deletedAt: IsNull() },
      { name: 'Shop tools' },
    )
    mocks.explicit.findOne.mockResolvedValueOnce({ id: 'lib-2' })
    expect(await renameExplicitToolLibrary(WORKSPACE, 'lib-1', 'Other')).toBe('duplicate_name')
  })

  it('finds nothing of another workspace’s, nor a deleted library', async () => {
    mocks.explicit.update.mockResolvedValue({ affected: 0 })
    expect(await renameExplicitToolLibrary('workspace-2', 'lib-1', 'Mine')).toBe('not_found')
    expect(mocks.explicit.update).toHaveBeenLastCalledWith(
      { id: 'lib-1', workspaceId: 'workspace-2', deletedAt: IsNull() },
      { name: 'Mine' },
    )
  })

  it('refuses a name an implicit library of the workspace has', async () => {
    mocks.implicit.findOne.mockResolvedValueOnce({ id: 'implicit-1' })
    expect(await renameExplicitToolLibrary(WORKSPACE, 'lib-1', 'Default tools')).toBe(
      'duplicate_name',
    )
    expect(mocks.explicit.update).not.toHaveBeenCalled()
  })
})

describe('listExplicitToolLibraries', () => {
  it('lists the workspace’s libraries by name with every version, the deleted ones flagged', async () => {
    mocks.explicit.find.mockResolvedValue([
      library({
        versions: [
          version({ id: 'ver-2', number: 2, filename: 'v2.json', sizeBytes: 20, toolCount: 63 }),
          version(),
        ],
      }),
      library({
        id: 'lib-2',
        name: 'Old tools',
        deletedAt: new Date(),
        versions: [version({ id: 'ver-9', libraryId: 'lib-2' })],
      }),
    ])
    expect(await listExplicitToolLibraries(WORKSPACE)).toEqual([
      {
        id: 'lib-1',
        name: 'Shop tools',
        deleted: false,
        latest: {
          id: 'ver-2',
          number: 2,
          filename: 'v2.json',
          sizeBytes: 20,
          toolCount: 63,
          createdAt: '2026-11-04T00:00:00.000Z',
        },
        versions: [
          { id: 'ver-1', number: 1, toolCount: 1 },
          { id: 'ver-2', number: 2, toolCount: 63 },
        ],
      },
      expect.objectContaining({
        id: 'lib-2',
        deleted: true,
        versions: [{ id: 'ver-9', number: 1, toolCount: 1 }],
      }),
    ])
    expect(mocks.explicit.find).toHaveBeenCalledWith({
      where: { workspaceId: WORKSPACE },
      relations: { versions: true },
      order: { name: 'ASC' },
    })
  })
})

describe('deleteExplicitToolLibrary', () => {
  it('marks the live library deleted, and nothing else', async () => {
    mocks.explicit.findOne.mockResolvedValue(library())
    mocks.explicit.update.mockResolvedValue({ affected: 1 })
    expect(await deleteExplicitToolLibrary(WORKSPACE, 'lib-1')).toBe(true)
    expect(mocks.explicit.findOne).toHaveBeenCalledWith({
      where: { id: 'lib-1', workspaceId: WORKSPACE, deletedAt: IsNull() },
      relations: { versions: true },
    })
    expect(mocks.explicit.update).toHaveBeenCalledExactlyOnceWith(
      { id: 'lib-1', workspaceId: WORKSPACE, deletedAt: IsNull() },
      { deletedAt: expect.any(Date) },
    )
  })

  it('finds nothing of another workspace’s, nor one already deleted', async () => {
    mocks.explicit.findOne.mockResolvedValue(null)
    mocks.explicit.update.mockResolvedValue({ affected: 0 })
    expect(await deleteExplicitToolLibrary('workspace-2', 'lib-1')).toBe('not_found')
    expect(await deleteExplicitToolLibrary(WORKSPACE, 'lib-1')).toBe('not_found')
  })
})

describe('a version, once made', () => {
  it('is never updated or deleted, nor its file, by any change to its library', async () => {
    mocks.explicit.findOne.mockResolvedValue(library())
    mocks.versions.findOne.mockResolvedValue(version())
    mocks.explicit.update.mockResolvedValue({ affected: 1 })
    await addExplicitToolLibraryVersion(WORKSPACE, 'lib-1', 'v2.json', await parsed())
    await renameExplicitToolLibrary(WORKSPACE, 'lib-1', 'Renamed')
    await deleteExplicitToolLibrary(WORKSPACE, 'lib-1')
    for (const write of [
      mocks.versions.update,
      mocks.versions.delete,
      mocks.versions.remove,
      mocks.versions.save,
      mocks.store.delete,
      mocks.store.deletePrefix,
    ]) {
      expect(write).not.toHaveBeenCalled()
    }
    // The one file written is the new version's own.
    expect(mocks.store.put).toHaveBeenCalledOnce()
    expect(mocks.store.put.mock.calls[0]![0]).not.toBe(version().s3Key)
  })
})

describe('cribVersions', () => {
  it('reads the workspace’s versions through their libraries, a deleted library’s too', async () => {
    mocks.versions.find.mockResolvedValue([
      Object.assign(version(), { library: library() }),
      Object.assign(version({ id: 'ver-9', libraryId: 'lib-2', number: 3, s3Key: 'k9' }), {
        library: library({ id: 'lib-2', name: 'Old tools', deletedAt: new Date() }),
      }),
    ])
    const file = { filename: 'shop.json' }
    expect(await cribVersions(WORKSPACE, ['ver-1', 'ver-9', 'theirs', 'ver-1'])).toEqual(
      new Map([
        [
          'ver-1',
          {
            id: 'ver-1',
            libraryId: 'lib-1',
            deleted: false,
            name: 'Shop tools',
            number: 1,
            s3Key: version().s3Key,
            ...file,
          },
        ],
        [
          'ver-9',
          {
            id: 'ver-9',
            libraryId: 'lib-2',
            deleted: true,
            name: 'Old tools',
            number: 3,
            s3Key: 'k9',
            ...file,
          },
        ],
      ]),
    )
    expect(mocks.versions.find).toHaveBeenCalledExactlyOnceWith({
      select: {
        id: true,
        libraryId: true,
        number: true,
        filename: true,
        s3Key: true,
        library: { id: true, name: true, deletedAt: true },
      },
      where: { id: In(['ver-1', 'ver-9', 'theirs']), library: { workspaceId: WORKSPACE } },
      relations: { library: true },
    })
  })

  it('asks nothing for no ids', async () => {
    expect(await cribVersions(WORKSPACE, [])).toEqual(new Map())
    expect(mocks.versions.find).not.toHaveBeenCalled()
  })
})

/** A promise and the hand that settles it. */
const gate = () => {
  let resolve = (_value: string) => {}
  const promise = new Promise<string>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

describe('withParseSlot', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('parses one at a time, hands the freed slot to the next, and turns one away after 30 s', async () => {
    expect(PARSE_SLOTS).toBe(1)
    const first = gate()
    const running = withParseSlot(() => first.promise)
    const second = vi.fn().mockResolvedValue('second')
    const queued = withParseSlot(second)
    await vi.advanceTimersByTimeAsync(1000)
    expect(second).not.toHaveBeenCalled()
    first.resolve('first')
    expect(await running).toBe('first')
    expect(await queued).toBe('second')

    const held = gate()
    const holding = withParseSlot(() => held.promise)
    const late = vi.fn()
    const waited = withParseSlot(late)
    await vi.advanceTimersByTimeAsync(PARSE_WAIT_MS)
    expect(await waited).toBe('busy')
    expect(late).not.toHaveBeenCalled()
    held.resolve('done')
    await holding
  })

  it('frees the slot when the work throws, for the one waiting', async () => {
    const failing = gate()
    const thrown = withParseSlot(async () => {
      await failing.promise
      throw new Error('bad file')
    })
    const queued = withParseSlot(async () => 'next')
    failing.resolve('go')
    await expect(thrown).rejects.toThrow('bad file')
    expect(await queued).toBe('next')
    expect(await withParseSlot(async () => 'after')).toBe('after')
  })
})
