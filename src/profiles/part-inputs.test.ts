import { describe, expect, it } from 'vitest'
import { removeLibrary } from '@toolpath/quoting/inputs'
import type { PartInputs } from '../api'
import {
  chooseCrib,
  chooseDfmRuleSets,
  chooseMachine,
  chooseMaterial,
  chooseProcess,
  chooseStock,
  cribNames,
  cribView,
  EMPTY_PART_INPUTS,
  fillDefaults,
  liveProcessSettings,
  lostPartInput,
  missingPartInput,
  newDraft,
  fallbackStockProfile,
  savedDraft,
  stockSelection,
  updateVersion,
  uploadProblem,
  type PartDraft,
  type PartProfiles,
  type ProcessChoice,
} from './part-inputs'
import {
  crib,
  explicit,
  fusionLibrary,
  library,
  machine,
  material,
  versionId,
} from './test-support'

// As the shop in the bug reports has them: a fallback library for aluminium and one for steel.
const ALUMINIUM = material('al', 'N')
const STEEL = material('steel', 'P')
const STAINLESS = material('ss', 'M')
const MATERIALS = [ALUMINIUM, STEEL, STAINLESS]
const MACHINES = [machine('vf2', 'VF-2')]
const LIBRARIES = [library('std', ['N'], true), library('steel-only', ['P'])]
const PROFILES: PartProfiles = { materials: MATERIALS, machines: MACHINES, libraries: LIBRARIES }
const NONE: PartProfiles = { materials: [], machines: [], libraries: [] }

const inputs = (overrides: Partial<PartInputs> = {}): PartInputs => ({
  materialId: 'al',
  machineProfileId: 'vf2',
  toolCrib: crib('std'),
  ...overrides,
})

describe('chooseMaterial', () => {
  it('moves a crib the dialog started to the library the new material starts on', () => {
    expect(chooseMaterial(newDraft(inputs()), STEEL, PROFILES)).toEqual({
      inputs: inputs({ materialId: 'steel', toolCrib: crib('steel-only') }),
      cribFrom: 'start',
    })
  })

  it('keeps a crib somebody chose, even when it is what the old material starts on', () => {
    // Bug #3: Steel with Steel Only, then Stainless, used to fall back to the fallback library.
    const chosen = chooseCrib(newDraft(inputs({ materialId: 'steel' })), crib('steel-only'))
    expect(chooseMaterial(chosen, STAINLESS, PROFILES)).toEqual({
      inputs: inputs({ materialId: 'ss', toolCrib: crib('steel-only') }),
      cribFrom: 'chosen',
    })
  })

  it('keeps a crib somebody emptied empty', () => {
    const emptied = chooseCrib(newDraft(inputs()), [])
    expect(chooseMaterial(emptied, STEEL, PROFILES).inputs.toolCrib).toEqual([])
  })

  it('moves a saved crib only while it is just the library its material starts on', () => {
    expect(chooseMaterial(savedDraft(inputs()), STEEL, PROFILES).inputs.toolCrib).toEqual(
      crib('steel-only'),
    )
    const built = savedDraft(inputs({ toolCrib: crib('std', 'steel-only') }))
    expect(chooseMaterial(built, STEEL, PROFILES)).toEqual({
      ...built,
      inputs: { ...built.inputs, materialId: 'steel' },
    })
  })

  it('keeps the stock', () => {
    const withStock = newDraft(inputs({ stockProfileId: 'stock-1' }))
    expect(chooseMaterial(withStock, STEEL, PROFILES).inputs.stockProfileId).toBe('stock-1')
  })
})

describe('chooseStock', () => {
  const box = {
    mode: 'fixedBox' as const,
    dimensions: { x: 10, y: 20, z: 30 },
    position: 'modelCentered' as const,
  }

  it('replaces a profile with a fixed blank, and a fixed blank with a profile', () => {
    const onProfile = chooseCrib(newDraft(inputs({ stockProfileId: 'flat' })), crib('std'))
    const onBox = chooseStock(onProfile, { stock: box })
    expect(onBox).toEqual({
      ...onProfile,
      inputs: { ...inputs({ toolCrib: crib('std') }), machiningStock: box },
    })
    expect(chooseStock(onBox, { profileId: 'round' })).toEqual({
      ...onProfile,
      inputs: { ...inputs({ toolCrib: crib('std') }), stockProfileId: 'round' },
    })
  })

  it('reads back as the selection it was chosen from', () => {
    for (const selection of [{ stock: box }, { profileId: 'round' }]) {
      expect(stockSelection(chooseStock(newDraft(inputs()), selection))).toEqual(selection)
    }
  })
})

describe('chooseMachine', () => {
  it('changes only the machine', () => {
    const draft = chooseCrib(newDraft(inputs()), crib('steel-only'))
    expect(chooseMachine(draft, machine('umc'))).toEqual({
      ...draft,
      inputs: { ...draft.inputs, machineProfileId: 'umc' },
    })
  })
})

describe('lostPartInput', () => {
  it('refuses only what a change takes away, so what was missing can be chosen in turn', () => {
    const none = inputs({ materialId: '', machineProfileId: '' })
    expect(lostPartInput(none, { ...none, materialId: 'steel' })).toBeNull()
    expect(lostPartInput(none, { ...none, machineProfileId: 'umc' })).toBeNull()
    expect(lostPartInput(inputs(), inputs({ toolCrib: [] }))).toBe(
      'Choose at least one tool library.',
    )
    expect(lostPartInput(inputs(), inputs({ machineProfileId: '' }))).toBe('Choose the machine.')
  })
})

describe('a saved part’s new material (the Plan page’s part details)', () => {
  const steel = PROFILES.materials.find((each) => each.id === 'steel')!
  it('moves a saved crib with a new material while it is just the library the old one starts on', () => {
    expect(chooseMaterial(savedDraft(inputs()), steel, PROFILES).inputs).toEqual(
      inputs({ materialId: 'steel', toolCrib: crib('steel-only') }),
    )
  })

  it('keeps a crib somebody built', () => {
    const built = inputs({ toolCrib: crib('std', 'steel-only') })
    expect(chooseMaterial(savedDraft(built), steel, PROFILES).inputs).toEqual({
      ...built,
      materialId: 'steel',
    })
  })
})

describe('fillDefaults', () => {
  it('fills every blank from the workspace’s defaults', () => {
    expect(fillDefaults(newDraft(), PROFILES)).toEqual(newDraft(inputs()))
  })

  it('starts the crib on the library the chosen material starts on', () => {
    expect(
      fillDefaults(newDraft({ ...EMPTY_PART_INPUTS, materialId: 'steel' }), PROFILES).inputs
        .toolCrib,
    ).toEqual(crib('steel-only'))
  })

  it('moves a started crib with the default material when the materials load last', () => {
    const loadedLibrariesFirst = fillDefaults(newDraft(), { ...NONE, libraries: LIBRARIES })
    expect(
      fillDefaults(loadedLibrariesFirst, {
        ...PROFILES,
        materials: [STEEL],
      }).inputs,
    ).toEqual(inputs({ materialId: 'steel', toolCrib: crib('steel-only') }))
  })

  it('leaves a crib somebody emptied empty', () => {
    const emptied = chooseCrib(newDraft(inputs()), [])
    expect(fillDefaults(emptied, PROFILES)).toBe(emptied)
  })

  it('fills a saved part’s empty crib', () => {
    expect(fillDefaults(savedDraft(inputs({ toolCrib: [] })), PROFILES)).toEqual(newDraft(inputs()))
  })

  it('comes back as it was when there is nothing to fill, stock included', () => {
    const chosen = newDraft(inputs({ machineProfileId: 'other', stockProfileId: 'stock-1' }))
    expect(fillDefaults(chosen, PROFILES)).toBe(chosen)
    expect(fillDefaults(newDraft(), NONE)).toEqual(newDraft())
  })
})

describe('missingPartInput', () => {
  it('asks for the material, then the machine, then a tool library', () => {
    expect(missingPartInput(EMPTY_PART_INPUTS)).toBe('Choose the material.')
    expect(missingPartInput(inputs({ machineProfileId: '' }))).toBe('Choose the machine.')
    expect(missingPartInput(inputs({ toolCrib: [] }))).toBe('Choose at least one tool library.')
    expect(missingPartInput(inputs())).toBeNull()
  })
})

describe('uploadProblem', () => {
  const file = (name: string) => ({ name })

  it('asks for a file first', () => {
    expect(uploadProblem([])).toBe('Choose a CAD file to upload.')
  })

  it('says what one file still needs', () => {
    expect(uploadProblem([{ file: file('a.step'), inputs: inputs({ toolCrib: [] }) }])).toBe(
      'Choose at least one tool library.',
    )
  })

  it('names the file that still needs something, of several', () => {
    expect(
      uploadProblem([
        { file: file('a.step'), inputs: inputs() },
        { file: file('b.step'), inputs: inputs({ toolCrib: [] }) },
      ]),
    ).toBe('b.step: Choose at least one tool library.')
    expect(
      uploadProblem([
        { file: file('a.step'), inputs: inputs() },
        { file: file('b.step'), inputs: inputs() },
      ]),
    ).toBeNull()
  })
})

describe('cribView', () => {
  it('offers every library not in the crib, those meant for another material last and said so', () => {
    // Bug #2: a steel part was offered only the steel library in the upload table.
    const view = cribView(LIBRARIES, [], 'P', [])
    expect(view.offered.map(({ library, suits }) => [library.id, suits])).toEqual([
      ['steel-only', true],
      ['std', false],
    ])
  })

  it('lists the crib in its priority order, flagging what does not suit', () => {
    const view = cribView(LIBRARIES, crib('steel-only', 'std'), 'P', [])
    expect(view.attached.map(({ library, suits }) => [library.id, suits])).toEqual([
      ['steel-only', true],
      ['std', false],
    ])
    expect(view.offered).toEqual([])
  })

  describe('with uploaded libraries', () => {
    const UPLOADED = [
      fusionLibrary('shop'),
      fusionLibrary('harvey', 12, { latest: 3 }),
      fusionLibrary('old', 12, { deleted: true }),
    ]

    it('lists them ahead of the implicit ones and offers the rest, the fallback tried last', () => {
      const view = cribView(LIBRARIES, [explicit('harvey'), ...crib('steel-only')], 'P', UPLOADED)
      // The version the entry names, not the library's latest.
      expect(
        view.explicitAttached.map(({ library, version }) => [library.id, version.number]),
      ).toEqual([['harvey', 1]])
      // Neither one in the crib at another version, nor one deleted.
      expect(view.explicitOffered.map((library) => library.id)).toEqual(['shop'])
      expect(cribNames(view)).toEqual(['harvey', 'steel-only'])
      // Planned behind the uploads where the crib does not have it, so no family is filled in.
      expect(view.fallback?.id).toBe('std')
      expect(view.uncovered).toEqual([])
      expect(
        cribView(LIBRARIES, [explicit('harvey'), ...crib('std')], 'P', UPLOADED).fallback,
      ).toBeNull()
    })

    /** Fifteen implicit libraries the workspace has, beside its own two. */
    const FIFTEEN = Array.from({ length: 15 }, (_, index) => library(`lib-${index}`, []))
    const MANY = [...LIBRARIES, ...FIFTEEN]
    const fifteen = crib(...FIFTEEN.map((each) => each.id))

    it('offers nothing more, and plans no default behind, once the crib holds sixteen', () => {
      const full = [explicit('shop'), ...fifteen]
      const view = cribView(MANY, full, 'P', UPLOADED)
      expect(view.sent).toEqual(full)
      expect(view.explicitOffered).toEqual([])
      expect(view.offered).toEqual([])
      expect(view.fallback).toBeNull()
      expect(cribView(MANY, full.slice(1), 'P', UPLOADED).offered).not.toEqual([])
    })

    it('still offers libraries where a deleted library’s entry holds the sixteenth place', () => {
      const view = cribView(MANY, [explicit('old'), ...fifteen], 'P', UPLOADED)
      // What an edit sends: the fifteen, with room for one more.
      expect(view.sent).toEqual(fifteen)
      expect(view.explicitOffered.map((each) => each.id)).toEqual(['shop', 'harvey'])
      expect(view.offered).not.toEqual([])
    })

    it('leaves in what an edit sends every entry of a kind whose list did not load', () => {
      const stored = [explicit('old'), explicit('nobody'), ...crib('gone', 'std')]
      // The uploaded list unavailable: its entries stay as stored, deleted or not; implicit ones
      // are still judged.
      const noUploads = cribView(LIBRARIES, stored, 'P', UPLOADED, {
        implicit: true,
        explicit: false,
      })
      expect(noUploads.sent).toEqual([explicit('old'), explicit('nobody'), ...crib('std')])
      // The implicit list unavailable: the reverse.
      const noImplicit = cribView(LIBRARIES, stored, 'P', UPLOADED, {
        implicit: false,
        explicit: true,
      })
      expect(noImplicit.sent).toEqual(crib('gone', 'std'))
    })

    it('counts the crib full by what an edit sends, whichever list did not load', () => {
      const stored = [explicit('old'), ...fifteen]
      // Both loaded: the deleted entry is not sent, so there is room.
      expect(cribView(MANY, stored, 'P', UPLOADED).offered).not.toEqual([])
      // The uploaded list unavailable: the deleted entry is sent, so the crib is full.
      const full = cribView(MANY, stored, 'P', UPLOADED, { implicit: true, explicit: false })
      expect(full.sent).toHaveLength(16)
      expect(full.offered).toEqual([])
      expect(full.explicitOffered).toEqual([])
    })

    it('leaves out of what an edit sends every entry not of a live library the workspace has', () => {
      const view = cribView(
        LIBRARIES,
        [explicit('old'), explicit('shop'), explicit('nobody'), ...crib('gone', 'std')],
        'P',
        UPLOADED,
      )
      expect(view.sent).toEqual([explicit('shop'), ...crib('std')])
    })

    it('names a deleted library still in the crib as deleted, and plans behind it as the server does', () => {
      const view = cribView(LIBRARIES, [explicit('old'), ...crib('steel-only')], 'P', UPLOADED)
      expect(cribNames(view)).toEqual(['old (deleted)', 'steel-only'])
      // Its version is still sent with the plan: the fallback tried last behind it, no family filled.
      expect(view.fallback?.id).toBe('std')
      expect(view.uncovered).toEqual([])
      expect(view.explicitOffered.map((library) => library.id)).toEqual(['shop', 'harvey'])
    })

    it('reads a crib of a deleted library alone as one still planned with', () => {
      const toolCrib = [explicit('old')]
      expect(missingPartInput(inputs({ toolCrib }))).toBeNull()
      const view = cribView(LIBRARIES, toolCrib, 'P', UPLOADED)
      expect(view.fallback?.id).toBe('std')
      expect(view.sent).toEqual([])
    })

    it('updates an entry to another version in its place', () => {
      const before = [explicit('shop'), explicit('harvey'), ...crib('std')]
      expect(updateVersion(before, versionId('harvey'), versionId('harvey', 3))).toEqual([
        explicit('shop'),
        explicit('harvey', 3),
        ...crib('std'),
      ])
    })

    it('reads a crib of uploaded libraries alone as one to plan with', () => {
      expect(missingPartInput(inputs({ toolCrib: [explicit('shop')] }))).toBeNull()
    })

    it('keeps a crib chosen with the uploaded libraries first', () => {
      expect(chooseCrib(newDraft(), [...crib('std'), explicit('shop')]).inputs.toolCrib).toEqual([
        explicit('shop'),
        ...crib('std'),
      ])
    })

    it('keeps a crib saved longer than sixteen as long, one taken out leaving the rest', () => {
      const legacy = [
        ...crib(...Array.from({ length: 17 }, (_, index) => `lib-${index}`)),
        explicit('shop'),
      ]
      const chosen = chooseCrib(newDraft(), legacy).inputs.toolCrib
      expect(chosen).toHaveLength(18)
      expect(chosen[0]).toEqual(explicit('shop'))
      expect(chooseCrib(newDraft(), removeLibrary(legacy, 'lib-3')).inputs.toolCrib).toHaveLength(
        17,
      )
    })

    it('reads the same id under both kinds as two entries, each of its own kind', () => {
      const both = [{ kind: 'implicit' as const, id: versionId('shop') }, explicit('shop')]
      const view = cribView(LIBRARIES, both, 'P', UPLOADED)
      expect(view.attached).toEqual([])
      expect(view.explicitAttached.map(({ library }) => library.id)).toEqual(['shop'])
      expect(view.sent).toEqual([explicit('shop')])
    })
  })

  it('leaves out an entry naming a library the workspace no longer has', () => {
    expect(
      cribView(LIBRARIES, crib('gone', 'std'), 'N', []).attached.map((each) => each.library.id),
    ).toEqual(['std'])
  })
})

describe('a process a part starts from', () => {
  const FUSION = fusionLibrary('fusion')
  const LISTS: PartProfiles = {
    ...PROFILES,
    explicitLibraries: [FUSION, fusionLibrary('gone', 1, { deleted: true })],
    ruleSets: [{ id: 'std', name: 'Standard checks', rules: [] }],
  }
  const STEEL_PROCESS: ProcessChoice = {
    id: 'steel-process',
    materialId: 'steel',
    machineProfileId: 'vf2',
    toolCrib: [...crib('steel-only', 'deleted-implicit'), explicit('fusion'), explicit('gone')],
    stockProfileId: 'round',
    dfmRuleSetIds: ['std', 'deleted-set'],
  }
  const BLANK_PROCESS: ProcessChoice = {
    id: 'blank',
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    stockProfileId: null,
    dfmRuleSetIds: [],
  }

  it('is taken with only the crib entries and rule sets the workspace still has', () => {
    const { id: _id, ...settings } = STEEL_PROCESS
    expect(liveProcessSettings(STEEL_PROCESS, LISTS)).toEqual({
      ...settings,
      toolCrib: [...crib('steel-only'), explicit('fusion')],
      dfmRuleSetIds: ['std'],
    })
  })

  it('starts a new part where the workspace has a default process, and only once', () => {
    const started = fillDefaults(newDraft(), LISTS, STEEL_PROCESS)
    expect(started).toEqual({
      inputs: {
        materialId: 'steel',
        machineProfileId: 'vf2',
        toolCrib: [explicit('fusion'), ...crib('steel-only')],
        stockProfileId: 'round',
        dfmRuleSetIds: ['std'],
        processId: 'steel-process',
      },
      cribFrom: 'chosen',
      processChosen: true,
    })
    // Once decided, never put back over what was chosen after.
    const edited = chooseMaterial(started, ALUMINIUM, LISTS)
    expect(fillDefaults(edited, LISTS, STEEL_PROCESS)).toBe(edited)
    expect(edited.inputs).toMatchObject({
      materialId: 'al',
      toolCrib: [explicit('fusion'), ...crib('steel-only')],
      processId: 'steel-process',
    })
  })

  it('leaves a new part to the defaults alone where the workspace has no default process', () => {
    expect(fillDefaults(newDraft(), LISTS, null)).toEqual(fillDefaults(newDraft(), LISTS))
    expect(fillDefaults(newDraft(), LISTS).inputs).not.toHaveProperty('processId')
  })

  it('keeps a part’s own value where the process sets none', () => {
    const draft = chooseStock(newDraft({ ...EMPTY_PART_INPUTS, materialId: 'steel' }), {
      profileId: 'flat',
    })
    expect(chooseProcess(draft, BLANK_PROCESS, LISTS)).toEqual({
      inputs: { ...draft.inputs, dfmRuleSetIds: [], processId: 'blank' },
      cribFrom: 'start',
      processChosen: true,
    })
  })

  it('replaces a fixed stock with the process’s stock profile', () => {
    const fixed = chooseStock(newDraft(), {
      stock: {
        mode: 'fixedBox',
        dimensions: { x: 10, y: 20, z: 30 },
        position: 'modelCentered',
      },
    })
    const { inputs } = chooseProcess(fixed, STEEL_PROCESS, LISTS)
    expect(inputs.stockProfileId).toBe('round')
    expect(inputs).not.toHaveProperty('machiningStock')
  })

  it('forgets the process for No process, keeping the values', () => {
    const started = chooseProcess(newDraft(), STEEL_PROCESS, LISTS)
    const { processId: _process, ...kept } = started.inputs
    expect(chooseProcess(started, null, LISTS)).toEqual({ ...started, inputs: kept })
  })
})

describe('an edit after the default process', () => {
  const LISTS: PartProfiles = { ...PROFILES, explicitLibraries: [], ruleSets: [] }
  const process = (settings: Partial<ProcessChoice>): ProcessChoice => ({
    id: 'default',
    materialId: null,
    machineProfileId: null,
    toolCrib: [],
    stockProfileId: null,
    dfmRuleSetIds: [],
    ...settings,
  })
  /** The default put on a new part, the edit made, and the dialog's next render: the edit stands. */
  const survives = (defaultProcess: ProcessChoice, edit: (draft: PartDraft) => PartDraft) => {
    const edited = edit(fillDefaults(newDraft(), LISTS, defaultProcess))
    expect(edited.processChosen).toBe(true)
    expect(fillDefaults(edited, LISTS, defaultProcess)).toEqual(edited)
    return edited
  }

  it('keeps a crib edited over a default process’s crib', () => {
    const edited = survives(process({ toolCrib: crib('steel-only') }), (draft) =>
      chooseCrib(draft, crib('std')),
    )
    expect(edited.inputs.toolCrib).toEqual(crib('std'))
  })

  it('keeps a material edited over a default process’s material with no crib', () => {
    const edited = survives(process({ materialId: 'steel' }), (draft) =>
      chooseMaterial(draft, ALUMINIUM, LISTS),
    )
    expect(edited.inputs).toMatchObject({ materialId: 'al', toolCrib: crib('std') })
  })

  it('keeps a machine, a stock and DFM rule sets edited where the process set no material', () => {
    const blank = process({ machineProfileId: 'vf2' })
    expect(
      survives(blank, (draft) => chooseMachine(draft, machine('umc'))).inputs.machineProfileId,
    ).toBe('umc')
    expect(
      survives(blank, (draft) => chooseStock(draft, { profileId: 'round' })).inputs.stockProfileId,
    ).toBe('round')
    expect(
      survives(blank, (draft) => chooseDfmRuleSets(draft, ['fine'])).inputs.dfmRuleSetIds,
    ).toEqual(['fine'])
  })
})

describe('fallbackStockProfile', () => {
  // As the server lists them: by name.
  const STOCKS = [{ id: 'angle' }, { id: 'flat' }, { id: 'round' }]

  it('is the process’s stock profile, else the workspace’s first by name', () => {
    expect(fallbackStockProfile(STOCKS, { stockProfileId: 'round' })).toEqual({ id: 'round' })
    expect(fallbackStockProfile(STOCKS, { stockProfileId: null })).toEqual({ id: 'angle' })
    expect(fallbackStockProfile(STOCKS)).toEqual({ id: 'angle' })
    // A process's profile not among those loaded can't be shown: the first, until it loads.
    expect(fallbackStockProfile(STOCKS, { stockProfileId: 'gone' })).toEqual({ id: 'angle' })
    expect(fallbackStockProfile<{ id: string }>([])).toBeUndefined()
  })
})
