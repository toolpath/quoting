import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_CRIB_LIBRARIES, type ToolCrib } from '@toolpath/quoting/inputs'
import {
  cribEntries,
  MAX_CRIB_ENTRIES,
  MISSING_LIBRARY,
  parseCrib,
  TOO_MANY_LIBRARIES,
  UNKNOWN_LIBRARY,
  type CribRules,
} from './crib-input'
import { isRefusal } from './refusal'

const { mocks } = vi.hoisted(() => ({
  mocks: { libraries: vi.fn(), versions: vi.fn() },
}))

vi.mock('./profiles', () => ({ implicitToolLibraries: { findMany: mocks.libraries } }))
vi.mock('./explicit-tool-libraries', () => ({ cribVersions: mocks.versions }))

const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001'
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
/** Implicit libraries the workspace has. */
const A = id(0xa1)
const B = id(0xa2)
/** Two versions of one uploaded library of the workspace's, and a version of a library deleted. */
const FUSION_V1 = id(0xb1)
const FUSION_V2 = id(0xb2)
const DELETED_V1 = id(0xb3)
/** Not the workspace's, or since deleted. */
const GONE = id(0xee)

const implicit = (each: string) => ({ kind: 'implicit' as const, id: each })
const explicit = (each: string) => ({ kind: 'explicit' as const, id: each })

const UPLOAD: CribRules = { saved: [], unchanged: 'checked', repeats: 'first', empty: 'allow' }
const HELD = (saved: ToolCrib): CribRules => ({
  saved,
  unchanged: 'stands',
  repeats: 'refuse',
  empty: 'refuse',
})

const parse = (value: unknown, rules: CribRules) => {
  const entries = cribEntries(value)
  if (isRefusal(entries)) {
    return Promise.resolve(entries)
  }
  return parseCrib(WORKSPACE_ID, entries, rules)
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.libraries.mockImplementation(
    async (_workspaceId, ids: Array<string>) =>
      new Map(ids.filter((each) => each === A || each === B).map((each) => [each, { id: each }])),
  )
  mocks.versions.mockImplementation(
    async (_workspaceId, ids: Array<string>) =>
      new Map(
        ids.flatMap((each) =>
          each === FUSION_V1 || each === FUSION_V2
            ? [[each, { id: each, libraryId: 'fusion', deleted: false }]]
            : each === DELETED_V1
              ? [[each, { id: each, libraryId: 'deleted', deleted: true }]]
              : [],
        ),
      ),
  )
})

describe('cribEntries', () => {
  it('reads each entry as its kind and id, null where it names no library', () => {
    expect(
      cribEntries([
        implicit(A),
        { kind: 'nonsense', id: A },
        { kind: 'implicit' },
        explicit(FUSION_V1),
      ]),
    ).toEqual([implicit(A), null, null, explicit(FUSION_V1)])
  })

  it('reads anything not a list as none', () => {
    expect(cribEntries(undefined)).toEqual([])
    expect(cribEntries({ kind: 'implicit', id: A })).toEqual([])
  })

  it('refuses more than MAX_CRIB_ENTRIES before anything is looked up', () => {
    expect(cribEntries(Array.from({ length: MAX_CRIB_ENTRIES }, () => implicit(A)))).toHaveLength(
      MAX_CRIB_ENTRIES,
    )
    expect(cribEntries(Array.from({ length: MAX_CRIB_ENTRIES + 1 }, () => implicit(A)))).toBe(
      TOO_MANY_LIBRARIES,
    )
  })
})

describe('parseCrib', () => {
  it('keeps the workspace’s libraries, explicit ones first', async () => {
    expect(await parse([implicit(A), explicit(FUSION_V1), implicit(B)], UPLOAD)).toEqual([
      explicit(FUSION_V1),
      implicit(A),
      implicit(B),
    ])
  })

  it('refuses an entry naming no library, or a library not the workspace’s or deleted', async () => {
    expect(await parse([implicit(A), { kind: 'nonsense', id: B }], UPLOAD)).toBe(UNKNOWN_LIBRARY)
    expect(await parse([implicit(GONE)], UPLOAD)).toBe(UNKNOWN_LIBRARY)
    expect(await parse([explicit(DELETED_V1)], UPLOAD)).toBe(UNKNOWN_LIBRARY)
  })

  it('drops without a word an entry of the crib as saved whose library is gone', async () => {
    const saved = [implicit(A), implicit(GONE)]
    expect(await parse([implicit(A), implicit(GONE), implicit(B)], { ...UPLOAD, saved })).toEqual([
      implicit(A),
      implicit(B),
    ])
  })

  describe('unchanged', () => {
    const saved = [implicit(A), implicit(GONE)]

    it('stands: a crib sent as saved is kept unchecked', async () => {
      expect(await parse(saved, HELD(saved))).toBe(saved)
      expect(mocks.libraries).not.toHaveBeenCalled()
    })

    it('checked: a crib sent as saved is checked as any other', async () => {
      expect(await parse(saved, { ...HELD(saved), unchanged: 'checked' })).toEqual([implicit(A)])
    })
  })

  describe('repeats', () => {
    const twice = [implicit(A), explicit(FUSION_V1), implicit(B), explicit(FUSION_V2), implicit(A)]

    it('first: keeps each library at its first place', async () => {
      expect(await parse(twice, UPLOAD)).toEqual([explicit(FUSION_V1), implicit(A), implicit(B)])
    })

    it('refuse: refuses a library named twice, or two versions of one', async () => {
      expect(await parse(twice, HELD([]))).toBe(UNKNOWN_LIBRARY)
      expect(await parse([explicit(FUSION_V1), explicit(FUSION_V2)], HELD([]))).toBe(
        UNKNOWN_LIBRARY,
      )
    })
  })

  describe('empty', () => {
    const saved = [implicit(GONE)]

    it('allow: keeps a crib with nothing left empty', async () => {
      expect(await parse([], UPLOAD)).toEqual([])
      expect(await parse([implicit(GONE), implicit(GONE)], { ...UPLOAD, saved })).toEqual([])
    })

    it('refuse: refuses a crib with nothing left', async () => {
      expect(await parse([], HELD(saved))).toBe(MISSING_LIBRARY)
      expect(await parse([implicit(GONE), implicit(GONE)], HELD(saved))).toBe(MISSING_LIBRARY)
    })
  })

  it('refuses more than MAX_CRIB_LIBRARIES, counted as kept', async () => {
    const libraries = Array.from({ length: MAX_CRIB_LIBRARIES + 1 }, (_, index) =>
      id(0x100 + index),
    )
    mocks.libraries.mockImplementation(
      async (_workspaceId, ids: Array<string>) => new Map(ids.map((each) => [each, { id: each }])),
    )
    const crib = libraries.map(implicit)
    const atMost = crib.slice(0, MAX_CRIB_LIBRARIES)
    const over = crib.slice(0, MAX_CRIB_LIBRARIES + 1)
    expect(await parse(atMost, UPLOAD)).toEqual(atMost)
    expect(await parse([...atMost, ...atMost], UPLOAD)).toEqual(atMost)
    expect(await parse(over, UPLOAD)).toBe(TOO_MANY_LIBRARIES)
    expect(await parse(over, HELD([]))).toBe(TOO_MANY_LIBRARIES)
  })
})
