import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { PartInputs, ProcessSummary, StockProfileSummary } from '../api'
import { defaultStock, type ToolCrib } from '@toolpath/quoting/inputs'
import { UnitsProvider } from '../common/units-context'
import { chooseCrib, chooseProcess, newDraft, type PartDraft } from '../profiles/part-inputs'
import { loadedProfiles } from '../profiles/part-inputs-fields'
import {
  crib,
  explicit,
  fusionLibrary,
  library,
  loaded,
  loadedStates,
  machine,
  material,
} from '../profiles/test-support'
import { PartInputsTable, type UploadRow } from './part-inputs-table'
import type * as ApiModule from '../api'

const STOCKS: Array<StockProfileSummary> = [
  {
    id: 'bar',
    name: 'Flat bar',
    units: 'mm',
    settings: defaultStock('automaticFlatBar', 'mm'),
  },
  {
    id: 'round',
    name: 'Round bar',
    units: 'mm',
    settings: defaultStock('automaticRoundStock', 'mm'),
  },
]

vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))
// The stock fields a stock cell opens read the workspace's stock profiles themselves.
vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return { ...actual, stockProfileApi: { ...actual.stockProfileApi, list: async () => STOCKS } }
})

const PROFILES = loadedStates({
  materials: [material('al', 'N', 'Aluminium'), material('steel', 'P', 'Steel')],
  machines: [machine('vf2', 'VF-2'), machine('umc', 'UMC-750')],
  libraries: [library('Default tools', ['N'], true), library('Steel Only', ['P'])],
  explicitLibraries: [
    fusionLibrary('Shop mills'),
    fusionLibrary('Old mills', 12, { deleted: true }),
  ],
  ruleSets: [
    { id: 'std', name: 'Standard checks', rules: [] },
    { id: 'fine', name: 'Fine features', rules: [] },
  ],
})

/**
 * A process as the workspace lists it, named for what it sets; every setting it leaves unset blank.
 */
const process = (id: string, settings: Partial<ProcessSummary> = {}): ProcessSummary => ({
  id,
  name: id,
  isDefault: false,
  materialId: null,
  machineProfileId: null,
  toolCrib: [],
  stockProfileId: null,
  dfmRuleSetIds: [],
  names: {
    material: null,
    machine: null,
    implicitLibraries: [],
    explicitLibraries: 0,
    stock: null,
    dfmRuleSets: [],
  },
  ...settings,
})

/** Aluminium on the UMC, its own crib — a library since deleted among it — round bar and fine checks. */
const ALUMINIUM_UMC = process('Aluminium UMC', {
  materialId: 'al',
  machineProfileId: 'umc',
  toolCrib: [
    { kind: 'implicit', id: 'Default tools' },
    { kind: 'implicit', id: 'Gone tools' },
    explicit('Shop mills'),
  ],
  stockProfileId: 'round',
  dfmRuleSetIds: ['fine', 'gone-set'],
})
/** Sets the machine alone, and no DFM rule sets. */
const MACHINE_ONLY = process('Machine only', { machineProfileId: 'umc' })
/** Aluminium with no crib of its own: the crib follows the material, as choosing it does. */
const ALUMINIUM_ONLY = process('Aluminium only', { materialId: 'al' })
const PROCESSES = [ALUMINIUM_UMC, MACHINE_ONLY, ALUMINIUM_ONLY]

const STEEL_ON_VF2: PartInputs = {
  materialId: 'steel',
  machineProfileId: 'vf2',
  toolCrib: crib('Steel Only'),
}
/** A row whose crib the dialog started, which follows a new material. */
const started = (name: string, inputs: PartInputs = STEEL_ON_VF2): UploadRow => ({
  file: new File([], name),
  draft: newDraft(inputs),
  estimateProfileId: '',
})
/** A row whose crib somebody chose, which stays. */
const chosen = (name: string, toolCrib: ToolCrib): UploadRow => ({
  file: new File([], name),
  draft: chooseCrib(newDraft(STEEL_ON_VF2), toolCrib),
  estimateProfileId: '',
})

/** The table as the upload dialog holds it: whatever it hands back is what it is drawn with next. */
const Held = ({
  start,
  onChange,
}: {
  start: Array<UploadRow>
  onChange: (rows: Array<UploadRow>) => void
}) => {
  const [rows, setRows] = useState(start)
  return (
    <UnitsProvider>
      <PartInputsTable
        rows={rows}
        profiles={PROFILES}
        processes={loaded(PROCESSES)}
        stocks={loaded(STOCKS)}
        estimateProfiles={loaded([])}
        disabled={false}
        onChange={(next) => {
          setRows(next)
          onChange(next)
        }}
      />
    </UnitsProvider>
  )
}

/** A row's draft as an edit in the table leaves it: its process decided (`processChosen`). */
const edited = (draft: PartDraft): PartDraft => ({ ...draft, processChosen: true })

const drafts = (onChange: ReturnType<typeof vi.fn>): Array<PartDraft> =>
  (onChange.mock.lastCall![0] as Array<UploadRow>).map((row) => row.draft)

const choose = async (cell: RegExp, option: RegExp) => {
  await userEvent.click(screen.getByRole('button', { name: cell }))
  await userEvent.click(await screen.findByRole('option', { name: option }))
}

/**
 * A cell's popup, once it has taken focus: it moves focus in a moment after opening, which would
 * otherwise close a search opened in it before then.
 */
const openedPopup = async (name: string): Promise<HTMLElement> => {
  const popup = await screen.findByRole('dialog', { name })
  await waitFor(() => expect(popup.contains(document.activeElement)).toBe(true))
  return popup
}

/** Each of these lines ticked, or unticked, in a rule set cell's checkboxes, which is closed again. */
const tick = async (cell: RegExp, ...options: Array<RegExp>) => {
  await userEvent.click(screen.getByRole('button', { name: cell }))
  for (const option of options) {
    await userEvent.click(await screen.findByRole('checkbox', { name: option }))
  }
  await userEvent.keyboard('{Escape}')
}

describe('PartInputsTable', () => {
  it('sets a material for every row from All parts, each row’s crib following by its own rule', async () => {
    const onChange = vi.fn()
    render(
      <Held
        start={[started('a.step'), chosen('b.step', crib('Steel Only', 'Default tools'))]}
        onChange={onChange}
      />,
    )

    await choose(/^Material for all parts/, /^Aluminium/)

    expect(drafts(onChange)).toEqual([
      // Started by the dialog, so it moves to the library aluminium starts on.
      edited(newDraft({ ...STEEL_ON_VF2, materialId: 'al', toolCrib: crib('Default tools') })),
      // Chosen by somebody, so it stays.
      edited({
        inputs: {
          ...STEEL_ON_VF2,
          materialId: 'al',
          toolCrib: crib('Steel Only', 'Default tools'),
        },
        cribFrom: 'chosen',
      }),
    ])
  })

  it('sets a machine for every row from All parts, and nothing else', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    await choose(/^Machine for all parts/, /^UMC-750/)

    const onUmc = edited(newDraft({ ...STEEL_ON_VF2, machineProfileId: 'umc' }))
    expect(drafts(onChange)).toEqual([onUmc, onUmc])
  })

  it('changes only its own row from a row’s cell', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    await choose(/^Material for b\.step/, /^Aluminium/)

    expect(drafts(onChange)).toEqual([
      newDraft(STEEL_ON_VF2),
      edited(newDraft({ ...STEEL_ON_VF2, materialId: 'al', toolCrib: crib('Default tools') })),
    ])
  })

  it('says Mixed where rows differ, and a crib chosen there becomes every row’s', async () => {
    const onChange = vi.fn()
    render(
      <Held
        start={[
          started('a.step'),
          started('b.step', { ...STEEL_ON_VF2, materialId: 'al', toolCrib: crib('Default tools') }),
        ]}
        onChange={onChange}
      />,
    )

    expect(
      screen.getByRole('button', { name: 'Material for all parts: Mixed. Change' }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Machine for all parts: VF-2. Change' })).toBeTruthy()

    await userEvent.click(
      screen.getByRole('button', { name: 'Tool crib for all parts: Mixed. Change' }),
    )
    const popup = await openedPopup('Tool crib for all parts')
    // Mixed opens empty: what is chosen replaces every row's crib rather than adding to one.
    expect(within(popup).queryByRole('button', { name: /^Remove/ })).toBeNull()
    await userEvent.click(within(popup).getByRole('combobox'))
    await userEvent.click(await screen.findByRole('option', { name: /^Steel Only/ }))

    expect(drafts(onChange).map(({ inputs, cribFrom }) => [inputs.toolCrib, cribFrom])).toEqual([
      [crib('Steel Only'), 'chosen'],
      [crib('Steel Only'), 'chosen'],
    ])
  })

  it('opens the same crib control as the single-part fields, every library offered', async () => {
    render(<Held start={[started('a.step'), started('b.step')]} onChange={vi.fn()} />)

    await userEvent.click(screen.getByRole('button', { name: /^Tool crib for a\.step/ }))
    const popup = await openedPopup('Tool crib for a.step')
    await userEvent.click(within(popup).getByRole('combobox'))

    // Uploaded libraries first; a library meant for another material is offered, saying so,
    // rather than left out.
    const offered = await screen.findAllByRole('option')
    expect(offered.map((option) => option.textContent)).toEqual([
      'Shop millsFusion',
      'Default toolsMeant for Aluminium & non-ferrous (N)',
    ])
  })

  it('names a crib’s uploaded libraries in its cell, ahead of the implicit ones, a deleted one said so', () => {
    render(
      <Held
        start={[
          chosen('a.step', [explicit('Shop mills'), explicit('Old mills'), ...crib('Steel Only')]),
        ]}
        onChange={vi.fn()}
      />,
    )
    expect(
      screen.getByRole('button', {
        name: 'Tool crib for a.step: Shop mills, Old mills (deleted), Steel Only. Change',
      }),
    ).toBeTruthy()
  })

  it('lets a row’s crib be emptied, and says so in the cell', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    await userEvent.click(screen.getByRole('button', { name: /^Tool crib for b\.step/ }))
    const popup = await screen.findByRole('dialog', { name: 'Tool crib for b.step' })
    await userEvent.click(
      within(popup).getByRole('button', { name: 'Remove Steel Only for b.step' }),
    )

    expect(drafts(onChange)).toEqual([
      newDraft(STEEL_ON_VF2),
      edited({ inputs: { ...STEEL_ON_VF2, toolCrib: [] }, cribFrom: 'chosen' }),
    ])
    expect(
      screen.getByRole('button', { name: 'Tool crib for b.step: No tool library. Change' }),
    ).toBeTruthy()
  })

  it('ticks a row’s DFM rule sets in its own cell, starting on All sets, sorted', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    expect(
      screen.getByRole('button', {
        name: 'Rules for all parts: All sets. Change',
      }),
    ).toBeTruthy()
    await tick(/^Rules for b\.step/, /^Standard checks/, /^Fine features/)

    expect(drafts(onChange)).toEqual([
      newDraft(STEEL_ON_VF2),
      edited(newDraft({ ...STEEL_ON_VF2, dfmRuleSetIds: ['fine', 'std'] })),
    ])
    expect(
      screen.getByRole('button', {
        name: 'Rules for b.step: Standard checks, Fine features. Change',
      }),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Rules for all parts: Mixed. Change' })).toBeTruthy()
  })

  it('sets every row’s DFM rule sets from All parts, Mixed ticking none', async () => {
    const onChange = vi.fn()
    render(
      <Held
        start={[started('a.step'), started('b.step', { ...STEEL_ON_VF2, dfmRuleSetIds: ['fine'] })]}
        onChange={onChange}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Rules for all parts: Mixed. Change' }),
    )
    for (const option of await screen.findAllByRole('checkbox')) {
      expect(option).toHaveAttribute('aria-checked', 'false')
    }
    await userEvent.click(screen.getByRole('checkbox', { name: /^All sets/ }))
    await userEvent.keyboard('{Escape}')

    const onAll = edited(newDraft({ ...STEEL_ON_VF2, dfmRuleSetIds: [] }))
    expect(drafts(onChange)).toEqual([onAll, onAll])

    await tick(/^Rules for all parts/, /^Fine features/)

    const onFine = edited(newDraft({ ...STEEL_ON_VF2, dfmRuleSetIds: ['fine'] }))
    expect(drafts(onChange)).toEqual([onFine, onFine])
  })

  it('opens a row’s stock in its own cell, on the first stock profile where it names none', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    expect(screen.getByRole('button', { name: 'Stock for b.step: Flat bar. Change' })).toBeTruthy()
    await userEvent.click(
      screen.getByRole('button', { name: 'Stock for b.step: Flat bar. Change' }),
    )
    const popup = await screen.findByRole('dialog', { name: 'Stock for b.step' })
    await userEvent.click(within(popup).getByRole('button', { name: /^Stock settings/ }))
    await userEvent.click(await screen.findByRole('option', { name: 'Round bar' }))

    expect(drafts(onChange)[0]).toEqual(newDraft(STEEL_ON_VF2))
    expect(drafts(onChange)[1]?.inputs).toMatchObject({ stockProfileId: 'round' })
    expect(screen.getByRole('button', { name: 'Stock for all parts: Mixed. Change' })).toBeTruthy()
  })

  it('sets every row’s stock from All parts, offering no fixed box', async () => {
    const onChange = vi.fn()
    render(
      <Held
        start={[started('a.step'), started('b.step', { ...STEEL_ON_VF2, stockProfileId: 'round' })]}
        onChange={onChange}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Stock for all parts: Mixed. Change' }),
    )
    const popup = await screen.findByRole('dialog', { name: 'Stock for all parts' })
    // Opening it changes nothing: Mixed opens on the first stock profile, and only a choice is applied.
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(within(popup).getByRole('combobox', { name: 'Mode' }))
    const modes = await screen.findAllByRole('option')
    expect(modes.map((option) => option.textContent)).toEqual(['Automatic', 'Fixed Cylinder'])
    await userEvent.click(screen.getByRole('option', { name: 'Fixed Cylinder' }))

    const [a, b] = drafts(onChange)
    expect(a?.inputs.machiningStock).toMatchObject({ mode: 'fixedCylinder' })
    expect(b?.inputs.machiningStock).toEqual(a?.inputs.machiningStock)
    expect(b?.inputs).not.toHaveProperty('stockProfileId')
    expect(
      screen.getByRole('button', { name: 'Stock for all parts: Fixed Cylinder. Change' }),
    ).toBeTruthy()
  })
})

describe('PartInputsTable processes', () => {
  it('fills a row from the process picked, checked against the lists, and records it', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    await choose(/^Process for b\.step/, /^Aluminium UMC/)

    expect(drafts(onChange)).toEqual([
      newDraft(STEEL_ON_VF2),
      edited({
        inputs: {
          materialId: 'al',
          machineProfileId: 'umc',
          // The library deleted since the process was saved left out; uploaded ones first.
          toolCrib: [explicit('Shop mills'), ...crib('Default tools')],
          stockProfileId: 'round',
          dfmRuleSetIds: ['fine'],
          processId: 'Aluminium UMC',
        },
        cribFrom: 'chosen',
      }),
    ])
  })

  it('keeps a row’s own value where the process sets none', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step')]} onChange={onChange} />)

    await choose(/^Process for a\.step/, /^Machine only/)

    expect(drafts(onChange)).toEqual([
      edited({
        inputs: {
          ...STEEL_ON_VF2,
          machineProfileId: 'umc',
          dfmRuleSetIds: [],
          processId: 'Machine only',
        },
        cribFrom: 'start',
      }),
    ])
  })

  it('moves a started crib with the process’s material where it gives none', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step')]} onChange={onChange} />)

    await choose(/^Process for a\.step/, /^Aluminium only/)

    expect(drafts(onChange)[0]).toMatchObject({
      inputs: { materialId: 'al', toolCrib: crib('Default tools') },
      cribFrom: 'start',
    })
  })

  it('keeps a process’s crib and the process when a cell is changed afterwards', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step')]} onChange={onChange} />)

    await choose(/^Process for a\.step/, /^Aluminium UMC/)
    await choose(/^Material for a\.step/, /^Steel/)

    expect(drafts(onChange)[0]).toMatchObject({
      inputs: {
        materialId: 'steel',
        toolCrib: [explicit('Shop mills'), ...crib('Default tools')],
        processId: 'Aluminium UMC',
      },
      cribFrom: 'chosen',
    })
  })

  it('sets every row’s process from All parts, and No process keeps the values', async () => {
    const onChange = vi.fn()
    render(<Held start={[started('a.step'), started('b.step')]} onChange={onChange} />)

    await choose(/^Process for all parts/, /^Machine only/)
    expect(drafts(onChange).map((draft) => draft.inputs.processId)).toEqual([
      'Machine only',
      'Machine only',
    ])
    expect(
      screen.getByRole('button', { name: /^Process for all parts: Machine only/ }),
    ).toBeInTheDocument()

    await choose(/^Process for all parts/, /^No process/)
    // As the rules leave a row given the process, then none: its values, the process forgotten.
    const lists = loadedProfiles(PROFILES)
    const none = chooseProcess(
      chooseProcess(started('a.step').draft, MACHINE_ONLY, lists),
      null,
      lists,
    )
    expect(none.inputs).toEqual({ ...STEEL_ON_VF2, machineProfileId: 'umc', dfmRuleSetIds: [] })
    expect(drafts(onChange)).toEqual([none, none])
  })

  it('shows the stock a row naming none is saved with: its process’s, else the first by name', () => {
    render(
      <Held
        start={[
          started('a.step', { ...STEEL_ON_VF2, processId: ALUMINIUM_UMC.id }),
          started('b.step', { ...STEEL_ON_VF2, processId: MACHINE_ONLY.id }),
        ]}
        onChange={vi.fn()}
      />,
    )
    // As `fallbackStock` saves them: the process's stock profile, else the first by name —
    // never the stock of a process the row was not started from.
    expect(screen.getByRole('button', { name: 'Stock for a.step: Round bar. Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stock for b.step: Flat bar. Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stock for all parts: Mixed. Change' })).toBeTruthy()
  })
})
