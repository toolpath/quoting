import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { ImplicitToolLibraryInput } from '../api'
import { defaultLibrarySettings, suggestLibraryName } from '../common/implicit-tool-libraries'
import { ImplicitToolLibraryFields, parseList } from './implicit-tool-library-fields'

/** The form over a library of its own, handing back each change so a test can read what is saved. */
const renderFields = (
  initial: Partial<ImplicitToolLibraryInput> = {},
  onSubmit: () => void = () => undefined,
) => {
  const settings = defaultLibrarySettings('in')
  const saved: { current: ImplicitToolLibraryInput } = {
    current: {
      name: suggestLibraryName(settings),
      settings,
      materialFamilies: [],
      materialSettings: {},
      ...initial,
    },
  }
  const Harness = () => {
    const [value, setValue] = useState(saved.current)
    return (
      <ImplicitToolLibraryFields
        value={value}
        onChange={(next) => {
          saved.current = next
          setValue(next)
        }}
      />
    )
  }
  // Inside a form, as the dialog has it, so Enter's effect on it can be seen.
  render(
    <form
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <Harness />
    </form>,
  )
  return saved
}

const row = (name: string) => screen.getByRole('switch', { name }).closest('tr') as HTMLElement
const ENDMILLS = ['flatEndmill', 'bullNose', 'ballEndmill'] as const
/** Whether a tool's row sits under its group's Disabled tool types heading. */
const afterNotIncluded = (name: string) => {
  const target = row(name)
  const body = target.closest('tbody') as HTMLElement
  const heading = within(body).queryByText('Disabled tool types')
  return heading !== null && Boolean(heading.compareDocumentPosition(target) & 4)
}

/** A row's units, picked from its menu. */
const units = async (name: string, choice: string) => {
  await userEvent.click(screen.getByRole('button', { name: `${name} units` }))
  await userEvent.click(await screen.findByRole('menuitem', { name: choice }))
}

describe('ImplicitToolLibraryFields', () => {
  it('lists every tool as a row, ready to type into, with the ones left out still shown', () => {
    renderFields()
    expect(
      within(screen.getByRole('table'))
        .getAllByRole('switch')
        .map((toggle) => toggle.getAttribute('aria-label')),
    ).toEqual([
      // Milling, then holemaking; what is switched off at the foot of its group.
      'Face mill',
      'Endmills',
      'Chamfer tools',
      'Keyseat cutters',
      'Corner rounders',
      'Drills',
      'Taps',
    ])
    expect(screen.getByLabelText('Endmills min diameter')).toHaveAttribute('placeholder', '0.0313')
    expect(screen.getByLabelText('Endmills max diameter')).toHaveAttribute('placeholder', '0.5')
    // Drills are picked from the chart, starting at a #80; like taps, they come in both systems.
    expect(screen.getByRole('group', { name: 'Drills min diameter, inch' })).toHaveTextContent(
      '#80',
    )
    expect(afterNotIncluded('Corner rounders')).toBe(true)
    expect(afterNotIncluded('Endmills')).toBe(false)
    // Taps come in both systems, a line each.
    expect(screen.getByRole('group', { name: 'Taps min diameter, metric' })).toBeInTheDocument()
  })

  it('sets an endmill value for every kind, and keeps other rows apart', async () => {
    const saved = renderFields()
    // Typed, not pasted: `3` and `3/` must survive as a draft on the way to `3/4`.
    await userEvent.type(screen.getByLabelText('Endmills max diameter'), '3/4')
    for (const family of ENDMILLS) {
      expect(saved.current.settings[family]?.inch?.maxDiameter).toBe(19.05)
    }
    expect(saved.current.settings.drill?.inch?.maxDiameter).toBeUndefined()
  })

  it('opens the endmills onto a line per kind, each switched and sized on its own', async () => {
    const saved = renderFields()
    expect(screen.queryByRole('switch', { name: 'Ball mills' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'More endmills settings' }))
    await userEvent.type(screen.getByLabelText('Ball mills max diameter'), '1')
    expect(saved.current.settings.ballEndmill?.inch?.maxDiameter).toBe(25.4)
    expect(saved.current.settings.flatEndmill?.inch?.maxDiameter).toBeUndefined()
    // The kinds now differ, so the row leaves the value to them.
    expect(screen.getByLabelText('Endmills max diameter')).toHaveAttribute(
      'placeholder',
      'Per type',
    )
    await userEvent.click(screen.getByLabelText('Endmills max diameter'))
    await userEvent.paste('3/4')
    for (const family of ENDMILLS) {
      expect(saved.current.settings[family]?.inch?.maxDiameter).toBe(19.05)
    }
    await userEvent.click(screen.getByRole('switch', { name: 'Ball mills' }))
    expect(saved.current.settings.ballEndmill?.enabled).toBe(false)
    expect(within(row('Endmills')).getByText('2 of 3')).toBeInTheDocument()
  })

  it('switches a whole row off and on', async () => {
    const saved = renderFields()
    await userEvent.click(screen.getByRole('switch', { name: 'Endmills' }))
    for (const family of ENDMILLS) {
      expect(saved.current.settings[family]?.enabled).toBe(false)
    }
    // Switched off, it moves down to its group's Disabled tool types section.
    expect(afterNotIncluded('Endmills')).toBe(true)
    await userEvent.click(screen.getByRole('switch', { name: 'Corner rounders' }))
    expect(saved.current.settings.cornerRounding).toEqual({
      enabled: true,
      inch: { enabled: true },
    })
  })

  it('keeps a row in both systems to one line: diameters side by side, one L/D', async () => {
    const saved = renderFields()
    await units('Endmills', 'Inch and metric')
    expect(screen.getByLabelText('Endmills min diameter, metric')).toHaveAttribute(
      'placeholder',
      '1',
    )
    expect(within(row('Endmills')).getAllByLabelText('Endmills max L/D')).toHaveLength(1)
    await userEvent.type(screen.getByLabelText('Endmills max L/D'), '6')
    expect(saved.current.settings.bullNose?.inch?.maxLengthOverDiameter).toBe(6)
    expect(saved.current.settings.bullNose?.metric?.maxLengthOverDiameter).toBe(6)
    // Flutes, in the panel, stay per system.
    await userEvent.click(screen.getByRole('button', { name: 'More endmills settings' }))
    await userEvent.type(screen.getByLabelText('Endmills max flute count, inch'), '4')
    expect(saved.current.settings.bullNose?.inch?.maxFluteCount).toBe(4)
    expect(saved.current.settings.bullNose?.metric?.maxFluteCount).toBeUndefined()
    // Tip angles have no unit: one list for both.
    await units('Chamfer tools', 'Inch and metric')
    await userEvent.click(screen.getByLabelText('Chamfer tools tip angles'))
    await userEvent.paste('90')
    expect(saved.current.settings.chamfer?.metric?.tipAngles).toEqual([90])
    expect(saved.current.settings.chamfer?.inch?.tipAngles).toEqual([90])
  })

  it('shows only diameter and L/D until a row is opened onto the rest', async () => {
    const saved = renderFields()
    expect(screen.queryByLabelText('Endmills min flute count')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Bull nose endmills corner radii')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'More endmills settings' }))
    expect(screen.getByLabelText('Endmills min flute count')).toBeInTheDocument()
    expect(screen.getByText('Diameter increment')).toBeInTheDocument()
    // On the bull nose line, once the endmills are opened.
    const radii = within(row('Bull nose endmills')).getByLabelText(
      'Bull nose endmills corner radii',
    )
    // Typed, not pasted: every partial list on the way here must survive as a draft.
    await userEvent.type(radii, '1/32, 0.015')
    // Only bull noses have corner radii, a list per system.
    expect(saved.current.settings.bullNose?.inch?.cornerRadii).toEqual([0.381, 0.794])
    await userEvent.tab()
    expect(radii).toHaveValue('0.015, 0.0313')
    await userEvent.click(screen.getByRole('button', { name: 'More face mill settings' }))
    await userEvent.click(screen.getByLabelText('Face mill corner radius'))
    await userEvent.paste('1/32')
    await userEvent.type(screen.getByLabelText('Face mill flute count'), '5')
    expect(saved.current.settings.faceMill?.inch).toMatchObject({
      cornerRadius: 0.794,
      minFluteCount: 5,
      maxFluteCount: 5,
    })
  })

  it('says what a field is in a tooltip on its label or input, not a native title', async () => {
    const user = userEvent.setup()
    renderFields()
    await user.click(screen.getByRole('button', { name: 'More endmills settings' }))
    const increment = screen.getByText('Diameter increment')
    expect(increment).not.toHaveAttribute('title')
    await user.hover(increment)
    expect(await screen.findByText(/Make sizes only in steps of this/)).toBeInTheDocument()

    const field = screen.getByLabelText('Endmills max L/D')
    expect(field.closest('[title]')).toBeNull()
    await user.hover(field)
    expect(
      await screen.findByText('Max stickout over diameter; past this a tool is too whippy to hold'),
    ).toBeInTheDocument()
  })

  it('says on the tooltip of a setting planning does not use yet that it is only saved', async () => {
    const user = userEvent.setup()
    renderFields()
    await user.click(screen.getByRole('button', { name: 'More endmills settings' }))
    await user.hover(screen.getByLabelText('Endmills min flute count'))
    expect(
      await screen.findByText('The fewest flutes a tool of this kind is made with'),
    ).toBeInTheDocument()
    expect(await screen.findByText('Saved; planning doesn’t use it yet')).toBeInTheDocument()
    await user.unhover(screen.getByLabelText('Endmills min flute count'))
    await user.hover(screen.getByLabelText('Endmills max L/D'))
    await screen.findByText(/Max stickout over diameter/)
    expect(screen.queryByText('Saved; planning doesn’t use it yet')).not.toBeInTheDocument()
  })

  it('shows no note about settings planning does not use yet', async () => {
    renderFields()
    await userEvent.click(screen.getByRole('button', { name: 'More endmills settings' }))
    expect(screen.queryByText(/Planning will use these/)).not.toBeInTheDocument()
  })

  it('offers More on every tool that is on', () => {
    renderFields()
    for (const name of [
      'endmills',
      'drills',
      'taps',
      'chamfer tools',
      'keyseat cutters',
      'face mill',
    ]) {
      expect(screen.getByRole('button', { name: `More ${name} settings` })).toBeInTheDocument()
    }
  })

  it('takes a chamfer tool’s tip angles as a list', async () => {
    const saved = renderFields()
    // In the table itself, not behind More.
    const angles = screen.getByLabelText('Chamfer tools tip angles')
    await userEvent.click(angles)
    await userEvent.paste('90, 60 120')
    expect(saved.current.settings.chamfer?.inch?.tipAngles).toEqual([60, 90, 120])
    await userEvent.tab()
    expect(angles).toHaveValue('60, 90, 120')
    await userEvent.clear(angles)
    expect(saved.current.settings.chamfer?.inch?.tipAngles).toBeUndefined()
  })

  it('sizes each row in its own units, and the offered name follows the library', async () => {
    const saved = renderFields()
    await units('Drills', 'Metric')
    expect(saved.current.settings.drill?.metric?.enabled).toBe(true)
    expect(saved.current.settings.drill?.inch?.enabled).toBe(false)
    expect(saved.current.settings.flatEndmill?.inch?.enabled).toBe(true)
    expect(screen.getByRole('group', { name: 'Drills max diameter' })).toHaveTextContent('50.8')
    // Drills and taps come in both systems by default, so the name reads units from the rest.
    expect(saved.current.name).toMatch(/^Inch · /)
    await units('Face mill', 'Metric')
    await userEvent.click(screen.getByRole('switch', { name: 'Keyseat cutters' }))
    // Its rows now differ in units, so the name names none.
    expect(saved.current.name).toBe('All but keyseat cutters, corner rounders')
  })

  it('keeps a name someone typed', async () => {
    const saved = renderFields({ name: 'Shop standard' })
    await userEvent.click(screen.getByRole('switch', { name: 'Taps' }))
    expect(saved.current.settings.tap?.enabled).toBe(false)
    expect(saved.current.name).toBe('Shop standard')
  })

  it('brings a More setting up into the row once set, when the panel closes', async () => {
    renderFields()
    const more = screen.getByRole('button', { name: 'More endmills settings' })
    await userEvent.click(more)
    await userEvent.type(screen.getByLabelText('Endmills max flute count'), '4')
    // Nothing moves while the panel is open.
    expect(
      within(row('Endmills')).queryByLabelText('Endmills max flute count'),
    ).not.toBeInTheDocument()
    await userEvent.click(more)
    expect(within(row('Endmills')).getByLabelText('Endmills max flute count')).toHaveValue('4')
    await userEvent.click(more)
    // Up in the row, it is no longer in the panel.
    expect(screen.getAllByLabelText('Endmills max flute count')).toHaveLength(1)
  })

  it('picks drill sizes from the chart, numbers and letters among the fractions', async () => {
    const saved = renderFields()
    await userEvent.click(
      within(screen.getByRole('group', { name: 'Drills max diameter, inch' })).getByRole('button'),
    )
    await userEvent.click(await screen.findByRole('option', { name: /^F — 0\.2570/ }))
    expect(saved.current.settings.drill?.inch?.maxDiameter).toBe(6.528)
    expect(screen.getByRole('group', { name: 'Drills max diameter, inch' })).toHaveTextContent('F')
  })

  it('keeps a drill row in both systems on one line, with one L/D for both', async () => {
    const saved = renderFields()
    await units('Drills', 'Inch and metric')
    expect(within(row('Drills')).getAllByLabelText('Drills max L/D')).toHaveLength(1)
    await userEvent.click(screen.getByLabelText('Drills max L/D'))
    await userEvent.paste('12')
    expect(saved.current.settings.drill?.inch?.maxLengthOverDiameter).toBe(12)
    expect(saved.current.settings.drill?.metric?.maxLengthOverDiameter).toBe(12)
    expect(screen.getByRole('group', { name: 'Drills min diameter, metric' })).toHaveTextContent(
      '1',
    )
  })

  it('shows a drill size saved off the chart as its decimal', () => {
    const settings = defaultLibrarySettings('in')
    renderFields({
      settings: { ...settings, drill: { enabled: true, inch: { enabled: true, maxDiameter: 7 } } },
    })
    expect(screen.getByRole('group', { name: 'Drills max diameter' })).toHaveTextContent('0.2756')
  })

  it('takes corner rounder radii in the table, like a bull nose’s', async () => {
    const saved = renderFields()
    await userEvent.click(screen.getByRole('switch', { name: 'Corner rounders' }))
    await userEvent.click(screen.getByLabelText('Corner rounders corner radii'))
    await userEvent.paste('0.03, 0.015')
    expect(saved.current.settings.cornerRounding?.inch?.cornerRadii).toEqual([0.381, 0.762])
  })

  it('confirms an entry on Enter, tidied, without submitting the dialog', async () => {
    const submit = vi.fn()
    const saved = renderFields({}, submit)
    const max = screen.getByLabelText('Endmills max diameter')
    await userEvent.click(max)
    await userEvent.paste('3/4')
    await userEvent.keyboard('{Enter}')
    expect(submit).not.toHaveBeenCalled()
    expect(saved.current.settings.flatEndmill?.inch?.maxDiameter).toBe(19.05)
    expect(max).toHaveValue('0.75')
    expect(document.activeElement).toBe(max)
    await userEvent.click(screen.getByLabelText('Chamfer tools tip angles'))
    await userEvent.paste('90 60')
    await userEvent.keyboard('{Enter}')
    expect(screen.getByLabelText('Chamfer tools tip angles')).toHaveValue('60, 90')
    expect(submit).not.toHaveBeenCalled()
  })

  it('says so when a smallest size is larger than the largest', async () => {
    renderFields()
    await userEvent.type(screen.getByLabelText('Endmills min diameter'), '1')
    expect(within(row('Endmills')).getByRole('alert')).toHaveTextContent(
      'Min diameter is larger than max diameter.',
    )
  })

  it('keeps one list for every material until asked for one per material', async () => {
    const saved = renderFields({ materialFamilies: ['P', 'N'] })
    expect(screen.queryByRole('tab')).not.toBeInTheDocument()
    await userEvent.click(screen.getByText('Per material'))
    // A tab per material the library is for, none set up yet.
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Steel (P)not set up',
      'Aluminium & non-ferrous (N)not set up',
    ])
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Start from defaults' }))
    expect(saved.current.materialSettings.P).toEqual(defaultLibrarySettings('in'))
    await userEvent.type(screen.getByLabelText('Endmills max diameter'), '1')
    expect(saved.current.materialSettings.P?.flatEndmill?.inch?.maxDiameter).toBe(25.4)
    // The shared list is untouched.
    expect(saved.current.settings.flatEndmill?.inch?.maxDiameter).toBeUndefined()
  })

  it('sets up a material by copying another’s list', async () => {
    const settings = defaultLibrarySettings('in')
    const steel = {
      ...settings,
      drill: { enabled: true, inch: { enabled: true, maxLengthOverDiameter: 12 } },
    }
    const saved = renderFields({ materialFamilies: ['P', 'N'], materialSettings: { P: steel } })
    await userEvent.click(screen.getByRole('tab', { name: /Aluminium/ }))
    await userEvent.click(screen.getByRole('button', { name: /Copy from/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Steel (P)' }))
    expect(saved.current.materialSettings.N).toEqual(steel)
    expect(screen.getByLabelText('Drills max L/D')).toHaveValue('12')
  })

  it('puts per-material lists aside for one list, and brings them back', async () => {
    const steel = defaultLibrarySettings('mm')
    const saved = renderFields({ materialSettings: { P: steel } })
    await userEvent.click(screen.getByText('Same for all'))
    expect(saved.current.materialSettings).toEqual({})
    await userEvent.click(screen.getByText('Per material'))
    expect(saved.current.materialSettings).toEqual({ P: steel })
  })

  it('says a material’s own list will not be saved once the library is not for it', async () => {
    const steel = defaultLibrarySettings('mm')
    renderFields({ materialFamilies: ['P', 'N'], materialSettings: { P: steel } })
    const warning = /has its own tool list/
    expect(screen.queryByText(warning)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Steel (P)' }))
    expect(screen.getByText(warning)).toHaveTextContent(
      'Steel (P) has its own tool list: not saved unless the library is used with it',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Steel (P)' }))
    expect(screen.queryByText(warning)).not.toBeInTheDocument()
  })

  it('shows every material, lighting the ones chosen or else All materials', async () => {
    const saved = renderFields()
    const all = screen.getByRole('button', { name: 'All materials' })
    expect(all).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Steel (P)' }))
    expect(saved.current.materialFamilies).toEqual(['P'])
    expect(all).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(all)
    expect(saved.current.materialFamilies).toEqual([])
  })
})

describe('parseList', () => {
  it('reads angles however they are separated, once each and in order', () => {
    expect(parseList('90, 60 120; 90°', 'angle', 'in')).toEqual([60, 90, 120])
    expect(parseList('90, x', 'angle', 'in')).toBeUndefined()
    expect(parseList('180', 'angle', 'in')).toBeUndefined()
  })

  it('reads lengths in the field’s units, fractions and mixed numbers included', () => {
    expect(parseList('0.03, 1/64, 1 1/4', 'length', 'in')).toEqual([0.397, 0.762, 31.75])
    expect(parseList('0.5, 1', 'length', 'mm')).toEqual([0.5, 1])
    expect(parseList('0.5, 0', 'length', 'mm')).toBeUndefined()
  })
})
