import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartInputsHeld } from '../../src/plan/plan-draft'
import { parseHeldInputs, parsePartInputs } from './part-inputs'

const mocks = vi.hoisted(() => ({
  stock: vi.fn(),
  ruleSets: vi.fn(),
  versions: vi.fn(),
  libraries: vi.fn(),
  material: vi.fn(),
  process: vi.fn(),
}))
/**
 * Versions of the workspace's uploaded libraries: A at v1 and v2, B at v1, and D, since deleted.
 */
const A_V1 = 'a1f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c0a'
const A_V2 = 'a2f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c0a'
const B_V1 = 'b1f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c0b'
const D_V1 = 'd1f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c0d'
/** Another workspace's version, and one never made: the workspace's lookups find neither. */
const THEIR_VERSION = 'e9f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c0e'
const NO_VERSION = 'f0f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c0f'
const VERSIONS = new Map([
  [A_V1, { id: A_V1, libraryId: 'lib-a', deleted: false }],
  [A_V2, { id: A_V2, libraryId: 'lib-a', deleted: false }],
  [B_V1, { id: B_V1, libraryId: 'lib-b', deleted: false }],
  [D_V1, { id: D_V1, libraryId: 'lib-d', deleted: true }],
])
const DEFAULT_LIBRARY = 'c5f0a3f2-6a8e-4c43-9c0c-7c3c1f2f5c01'
const STEEL_LIBRARY = 'd2b8e1a4-3f6c-4b9a-8e2d-5a7c9b1e3f02'
/** An implicit library the workspace no longer has. */
const GONE_LIBRARY = '9a9a9a9a-3f6c-4b9a-8e2d-5a7c9b1e3f09'
const STEEL = '6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
// The ISO class of each material the tests name; any other is aluminium's.
const FAMILIES: Record<string, string> = { [STEEL]: 'P' }
vi.mock('../lib/profiles', () => ({
  ensureFallbackImplicitToolLibrary: async () => DEFAULT_LIBRARY,
  // The workspace has every implicit library it is asked about but the one gone.
  implicitToolLibraries: {
    findMany: mocks.libraries,
    list: async () => [
      { id: DEFAULT_LIBRARY, isFallback: true, materialFamilies: [] },
      { id: STEEL_LIBRARY, isFallback: false, materialFamilies: ['P'] },
    ],
  },
  materials: { find: mocks.material },
  machineProfiles: { find: async () => ({}) },
  stockProfiles: { find: mocks.stock },
  dfmRuleSets: { findMany: mocks.ruleSets },
}))
vi.mock('../lib/explicit-tool-libraries', () => ({ cribVersions: mocks.versions }))
vi.mock('../lib/processes', () => ({ processes: { find: mocks.process } }))
const inputs = {
  materialId: 'bb4590de-959b-41e4-97af-4b5e6679c780',
  machineProfileId: '31f99ed8-899b-49ef-8331-6d58cc4f24d0',
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.libraries.mockImplementation(
    async (_workspaceId: string, ids: Array<string>) =>
      // A version's id is no implicit library's.
      new Map(ids.filter((id) => id !== GONE_LIBRARY && !VERSIONS.has(id)).map((id) => [id, {}])),
  )
  mocks.material.mockImplementation(async (_workspaceId: string, id: string) => ({
    family: FAMILIES[id] ?? 'N',
  }))
  mocks.versions.mockImplementation(
    async (_workspaceId: string, ids: Array<string>) =>
      new Map(ids.flatMap((id) => (VERSIONS.has(id) ? [[id, VERSIONS.get(id)!]] : []))),
  )
})

describe('the process a part is started from', () => {
  const PROCESS = '7a1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'

  it('is kept where it is the workspace’s, the inputs the request’s own', async () => {
    mocks.process.mockResolvedValue({ id: PROCESS, materialId: 'not-this-one' })
    expect(await parsePartInputs({ ...inputs, processId: PROCESS }, 'workspace-1')).toMatchObject({
      processId: PROCESS,
      materialId: inputs.materialId,
    })
    expect(mocks.process).toHaveBeenCalledWith('workspace-1', PROCESS)
  })

  it('is refused where it is another workspace’s or no id, and absent where none is sent', async () => {
    mocks.process.mockResolvedValue(null)
    for (const processId of [PROCESS, 'not-an-id']) {
      expect(await parsePartInputs({ ...inputs, processId }, 'workspace-1')).toMatchObject({
        refused: 'unknown_process',
      })
    }
    expect(await parsePartInputs(inputs, 'workspace-1')).not.toHaveProperty('processId')
    expect(await parsePartInputs({ ...inputs, processId: null }, 'workspace-1')).not.toHaveProperty(
      'processId',
    )
  })
})

describe('upload stock inputs', () => {
  it('preserves a validated fixed cylinder for initial planning and persistence', async () => {
    const stock = {
      mode: 'fixedCylinder',
      diameter: 50.8,
      length: 25.4,
      position: 'offsetFromBottom',
      positionOffset: 6.35,
    }
    expect(await parsePartInputs({ ...inputs, stock }, 'workspace-1')).toMatchObject({
      machiningStock: stock,
    })
    expect(mocks.stock).not.toHaveBeenCalled()
  })
  it('refuses a fixed box: it is measured from a first folder, which an upload has none of', async () => {
    const stock = {
      mode: 'fixedBox',
      dimensions: { x: 50.8, y: 25.4, z: 12.7 },
      position: 'offsetFromTop',
      positionOffset: 0.762,
    }
    expect(await parsePartInputs({ ...inputs, stock }, 'workspace-1')).toEqual({
      refused: 'fixed_box_at_upload',
      message: 'Set a fixed box in Plan Part, once the part has a first folder.',
      field: 'stock',
    })
  })
  it('rejects an ambiguous automatic profile plus fixed stock', async () => {
    expect(
      await parsePartInputs(
        {
          ...inputs,
          stockProfileId: inputs.materialId,
          stock: { mode: 'fixedCylinder', diameter: 10, length: 10, position: 'modelCentered' },
        },
        'workspace-1',
      ),
    ).toMatchObject({ refused: 'invalid_stock' })
  })
  it('rejects zero-sized fixed stock before uploading to the Engine', async () => {
    expect(
      await parsePartInputs(
        {
          ...inputs,
          stock: { mode: 'fixedCylinder', diameter: 0, length: 10, position: 'modelCentered' },
        },
        'workspace-1',
      ),
    ).toMatchObject({ refused: 'invalid_stock' })
  })
})

describe('tool crib inputs', () => {
  const implicit = (id: string) => ({ kind: 'implicit', id })

  it('gives an empty crib the library its material starts on, as the dialogs do', async () => {
    expect(
      await parsePartInputs({ ...inputs, materialId: STEEL, toolCrib: [] }, 'workspace-1'),
    ).toEqual({
      ...inputs,
      materialId: STEEL,
      dfmRuleSetIds: [],
      toolCrib: [implicit(STEEL_LIBRARY)],
    })
  })

  it('gives an empty crib the workspace’s fallback library where no library is meant for its material', async () => {
    for (const toolCrib of [undefined, []]) {
      expect(await parsePartInputs({ ...inputs, toolCrib }, 'workspace-1')).toEqual({
        ...inputs,
        dfmRuleSetIds: [],
        toolCrib: [implicit(DEFAULT_LIBRARY)],
      })
    }
  })

  it('keeps the crib’s order, each library once', async () => {
    const toolCrib = [implicit(STEEL_LIBRARY), implicit(DEFAULT_LIBRARY), implicit(STEEL_LIBRARY)]
    expect(await parsePartInputs({ ...inputs, toolCrib }, 'workspace-1')).toEqual({
      ...inputs,
      dfmRuleSetIds: [],
      toolCrib: [implicit(STEEL_LIBRARY), implicit(DEFAULT_LIBRARY)],
    })
  })

  it('refuses an entry that is not one of the workspace’s libraries', async () => {
    expect(
      await parsePartInputs({ ...inputs, toolCrib: [implicit('not-an-id')] }, 'workspace-1'),
    ).toMatchObject({ refused: 'unknown_tool_library' })
  })
})

describe('tool cribs with uploaded libraries', () => {
  const implicit = (id: string) => ({ kind: 'implicit', id })
  const explicit = (id: string) => ({ kind: 'explicit', id })
  /** Sixteen implicit libraries: a crib as long as any may be. */
  const sixteen = Array.from({ length: 16 }, (_, index) =>
    implicit(`00000000-0000-4000-8000-${String(index).padStart(12, '0')}`),
  )
  const UNKNOWN = {
    refused: 'unknown_tool_library',
    message: 'One of those tool libraries no longer exists.',
    field: 'toolCrib',
  }

  it('takes both kinds, an uploaded one by its version, the uploaded ones kept first', async () => {
    const toolCrib = [implicit(STEEL_LIBRARY), explicit(B_V1), explicit(A_V2)]
    expect(await parsePartInputs({ ...inputs, toolCrib }, 'workspace-1')).toMatchObject({
      toolCrib: [explicit(B_V1), explicit(A_V2), implicit(STEEL_LIBRARY)],
    })
    expect(mocks.versions).toHaveBeenCalledWith('workspace-1', [B_V1, A_V2])
  })

  it.each([
    ['a deleted library', explicit(D_V1)],
    ['another workspace’s version', explicit(THEIR_VERSION)],
    ['a version never made', explicit(NO_VERSION)],
    ['an implicit library gone', implicit(GONE_LIBRARY)],
    ['an id sent under the other kind', implicit(A_V1)],
  ])('refuses an upload naming %s, saying the same of each', async (_label, entry) => {
    expect(
      await parsePartInputs({ ...inputs, toolCrib: [explicit(A_V1), entry] }, 'workspace-1'),
    ).toEqual(UNKNOWN)
  })

  it('gives a crib sent empty the library its material starts on', async () => {
    expect(await parsePartInputs({ ...inputs, toolCrib: [] }, 'workspace-1')).toMatchObject({
      toolCrib: [implicit(DEFAULT_LIBRARY)],
    })
  })

  it('keeps the first of two versions of one library, as it keeps the first of a library twice', async () => {
    expect(
      await parsePartInputs(
        { ...inputs, toolCrib: [explicit(A_V2), implicit(STEEL_LIBRARY), explicit(A_V1)] },
        'workspace-1',
      ),
    ).toMatchObject({ toolCrib: [explicit(A_V2), implicit(STEEL_LIBRARY)] })
  })

  it('refuses an entry of a kind there is none of', async () => {
    expect(
      await parsePartInputs({ ...inputs, toolCrib: [{ kind: 'fusion', id: A_V1 }] }, 'workspace-1'),
    ).toMatchObject({ refused: 'unknown_tool_library' })
  })

  it('takes sixteen libraries, counted once each as the crib is kept', async () => {
    expect(await parsePartInputs({ ...inputs, toolCrib: sixteen }, 'workspace-1')).toMatchObject({
      toolCrib: sixteen,
    })
    // Seventeen sent, one twice: sixteen kept, as an upload always took it.
    expect(
      await parsePartInputs({ ...inputs, toolCrib: [...sixteen, sixteen[3]] }, 'workspace-1'),
    ).toMatchObject({ toolCrib: sixteen })
  })

  it('refuses a seventeenth library rather than cut the crib', async () => {
    expect(
      await parsePartInputs({ ...inputs, toolCrib: [explicit(A_V1), ...sixteen] }, 'workspace-1'),
    ).toEqual({
      refused: 'too_many_tool_libraries',
      message: 'Choose at most 16 tool libraries.',
      field: 'toolCrib',
    })
  })

  it('refuses a crib of more than sixty-four entries before looking anything up', async () => {
    const many = Array.from({ length: 65 }, () => sixteen[0])
    expect(await parsePartInputs({ ...inputs, toolCrib: many }, 'workspace-1')).toMatchObject({
      refused: 'too_many_tool_libraries',
    })
    expect(mocks.material).not.toHaveBeenCalled()
    expect(mocks.libraries).not.toHaveBeenCalled()
    expect(mocks.versions).not.toHaveBeenCalled()
  })

  describe('held on the Plan page', () => {
    const saved: PartInputsHeld = {
      materialId: inputs.materialId,
      machineProfileId: inputs.machineProfileId,
      toolCrib: [{ kind: 'implicit', id: STEEL_LIBRARY }],
      dfmRuleSetIds: [],
      processId: null,
      stock: { policy: null, profileId: null },
    }
    const held = (toolCrib: unknown, savedCrib: unknown = saved.toolCrib) =>
      parseHeldInputs(
        {
          materialId: saved.materialId,
          machineProfileId: saved.machineProfileId,
          toolCrib,
          stock: saved.stock,
        },
        'workspace-1',
        { ...saved, toolCrib: savedCrib as PartInputsHeld['toolCrib'] },
      )

    it('keeps the process as saved where none is sent, takes the workspace’s or none, and holds another as none', async () => {
      const PROCESS = '7a1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
      const OTHER = '8b2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
      const withProcess = { ...saved, processId: PROCESS }
      const { processId: _none, ...unsent } = saved
      const sent = (processId?: unknown) =>
        parseHeldInputs(
          { ...unsent, ...(processId === undefined ? {} : { processId }) },
          'workspace-1',
          withProcess,
        )
      mocks.process.mockImplementation(async (_workspace: string, id: string) =>
        id === OTHER ? { id } : null,
      )
      mocks.ruleSets.mockResolvedValue(new Map())
      // Not sent, as from an older page: as saved, unchecked though it is gone.
      expect(await sent()).toMatchObject({ processId: PROCESS })
      expect(await sent(PROCESS)).toMatchObject({ processId: PROCESS })
      expect(await sent(OTHER)).toMatchObject({ processId: OTHER })
      expect(await sent(null)).toMatchObject({ processId: null })
      // Deleted, another workspace's, or no id: held as none, the other inputs as sent, nothing of
      // theirs.
      for (const theirs of ['9c3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a', 'not-an-id']) {
        expect(await sent(theirs)).toMatchObject({ processId: null, materialId: saved.materialId })
      }
      expect(mocks.process).not.toHaveBeenCalledWith('workspace-1', PROCESS)
    })

    it('takes both kinds, the uploaded ones kept first', async () => {
      expect(await held([implicit(STEEL_LIBRARY), explicit(A_V1)])).toMatchObject({
        toolCrib: [explicit(A_V1), implicit(STEEL_LIBRARY)],
      })
    })

    it('takes an entry updated to a later version in its place', async () => {
      const before = [explicit(A_V1), explicit(B_V1), implicit(STEEL_LIBRARY)]
      expect(
        await held([explicit(A_V2), explicit(B_V1), implicit(STEEL_LIBRARY)], before),
      ).toMatchObject({ toolCrib: [explicit(A_V2), explicit(B_V1), implicit(STEEL_LIBRARY)] })
    })

    it('refuses a library twice, as it always has, two versions of one included', async () => {
      expect(await held([explicit(A_V1), implicit(STEEL_LIBRARY), explicit(A_V1)])).toEqual(UNKNOWN)
      expect(await held([explicit(A_V1), implicit(STEEL_LIBRARY), explicit(A_V2)])).toEqual(UNKNOWN)
    })

    it('drops, without a word, a saved entry whose library was deleted, on an unrelated change', async () => {
      const before = [explicit(D_V1), explicit(B_V1), implicit(STEEL_LIBRARY)]
      expect(
        await held([explicit(D_V1), explicit(B_V1), implicit(DEFAULT_LIBRARY)], before),
      ).toMatchObject({ toolCrib: [explicit(B_V1), implicit(DEFAULT_LIBRARY)] })
    })

    it.each([
      ['a library deleted meanwhile', explicit(D_V1)],
      ['another workspace’s version', explicit(THEIR_VERSION)],
      ['a version never made', explicit(NO_VERSION)],
      ['an implicit library gone', implicit(GONE_LIBRARY)],
    ])('refuses adding %s, saying the same of each', async (_label, entry) => {
      expect(await held([entry, implicit(STEEL_LIBRARY)])).toEqual(UNKNOWN)
    })

    it('refuses an update to a version of a library deleted meanwhile, the crib as saved untouched', async () => {
      // A_V1 saved; the picker offered v2 of a library since deleted (D's, here).
      const before = [explicit(A_V1), implicit(STEEL_LIBRARY)]
      expect(await held([explicit(D_V1), implicit(STEEL_LIBRARY)], before)).toEqual(UNKNOWN)
      expect(before).toEqual([explicit(A_V1), implicit(STEEL_LIBRARY)])
    })

    it('refuses A replaced by C deleted meanwhile as gone, not as an empty crib', async () => {
      expect(await held([explicit(D_V1)], [explicit(A_V1)])).toEqual(UNKNOWN)
    })

    it('refuses a crib emptied by the drops of its saved entries as empty', async () => {
      expect(await held([explicit(D_V1)], [explicit(D_V1), implicit(STEEL_LIBRARY)])).toMatchObject(
        { refused: 'missing_tool_library' },
      )
    })

    it('stores an unchanged crib as saved, a deleted library’s entry and all, checking nothing', async () => {
      const kept = [explicit(D_V1), implicit(STEEL_LIBRARY)]
      expect(await held(kept, kept)).toMatchObject({ toolCrib: kept })
      expect(mocks.versions).not.toHaveBeenCalled()
      expect(mocks.libraries).not.toHaveBeenCalled()
    })

    it('takes sixteen libraries, and refuses a seventeenth', async () => {
      expect(await held(sixteen)).toMatchObject({ toolCrib: sixteen })
      expect(await held([explicit(A_V1), ...sixteen])).toMatchObject({
        refused: 'too_many_tool_libraries',
      })
    })

    it('keeps sixteen of seventeen where one is a saved entry of a library since deleted', async () => {
      const before = [explicit(D_V1), ...sixteen.slice(1)]
      expect(await held([explicit(D_V1), ...sixteen], before)).toMatchObject({
        toolCrib: sixteen,
      })
    })

    it('applies edits that leave a crib saved longer than sixteen alone, but not a change to it', async () => {
      const legacy = [...sixteen, implicit(STEEL_LIBRARY)]
      expect(await held(legacy, legacy)).toMatchObject({ toolCrib: legacy })
      expect(await held([...sixteen, implicit(DEFAULT_LIBRARY)], legacy)).toMatchObject({
        refused: 'too_many_tool_libraries',
      })
    })

    it('refuses a crib of more than sixty-four entries before looking anything up', async () => {
      const many = Array.from({ length: 65 }, () => sixteen[0])
      expect(await held(many)).toMatchObject({ refused: 'too_many_tool_libraries' })
      expect(mocks.libraries).not.toHaveBeenCalled()
      expect(mocks.versions).not.toHaveBeenCalled()
    })
  })
})

describe('DFM rule set inputs', () => {
  const DEEP = '0b7e2c1d-5f3a-4e8b-9c6d-1a2b3c4d5e6f'
  const FINE = '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
  /** Another workspace's set: an id, but not one this workspace's sets are found by. */
  const THEIRS = '7d0e8a51-1b2c-4d3e-9f40-5a6b7c8d9e0f'

  beforeEach(() => {
    mocks.ruleSets.mockImplementation(
      async (_workspaceId: string, ids: Array<string>) =>
        new Map(ids.filter((id) => id === DEEP || id === FINE).map((id) => [id, { id }])),
    )
  })

  it('checks against every set where none are sent, as from an older page', async () => {
    expect(await parsePartInputs(inputs, 'workspace-1')).toMatchObject({ dfmRuleSetIds: [] })
    expect(mocks.ruleSets).not.toHaveBeenCalled()
  })

  it('keeps the workspace’s sets each once and sorted, looked up within the workspace', async () => {
    expect(
      await parsePartInputs(
        { ...inputs, dfmRuleSetIds: [DEEP, FINE, DEEP.toUpperCase()] },
        'workspace-1',
      ),
    ).toMatchObject({ dfmRuleSetIds: [FINE, DEEP] })
    expect(mocks.ruleSets).toHaveBeenCalledWith('workspace-1', [FINE, DEEP])
  })

  it('refuses another workspace’s set as one that no longer exists', async () => {
    expect(
      await parsePartInputs({ ...inputs, dfmRuleSetIds: [DEEP, THEIRS] }, 'workspace-1'),
    ).toEqual({
      refused: 'unknown_dfm_rule_set',
      message: 'One of those rule sets no longer exists.',
      field: 'dfmRules',
    })
  })

  it('refuses an id that is none, or a value that is no list, as malformed, looking nothing up', async () => {
    for (const dfmRuleSetIds of [['not-an-id'], [''], [DEEP, 3], DEEP, null, {}]) {
      expect(await parsePartInputs({ ...inputs, dfmRuleSetIds }, 'workspace-1')).toEqual({
        refused: 'invalid_dfm_rule_sets',
        message: 'Choose rule sets from the list.',
        field: 'dfmRules',
      })
    }
    expect(mocks.ruleSets).not.toHaveBeenCalled()
  })

  it('refuses more than 100 sets before looking any up', async () => {
    const many = Array.from({ length: 101 }, () => DEEP)
    expect(await parsePartInputs({ ...inputs, dfmRuleSetIds: many }, 'workspace-1')).toEqual({
      refused: 'too_many_dfm_rule_sets',
      message: 'Choose at most 100 rule sets.',
      field: 'dfmRules',
    })
    expect(mocks.ruleSets).not.toHaveBeenCalled()
    expect(
      await parsePartInputs({ ...inputs, dfmRuleSetIds: many.slice(1) }, 'workspace-1'),
    ).toMatchObject({ dfmRuleSetIds: [DEEP] })
  })
})
