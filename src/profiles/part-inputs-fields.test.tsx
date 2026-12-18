import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import { WorkholdingPicker } from './workholding'
import { PartInputsFields } from './part-inputs-fields'
import { newDraft } from './part-inputs'
import { loadedStates } from './test-support'
import '../../test/helpers/ui-matchers'

describe('PartInputsFields', () => {
  it('says what failed to load as a note, and Retry reads again every list that failed (D-74)', async () => {
    const reloadMaterials = vi.fn()
    const reloadLibraries = vi.fn()
    const reloadMachines = vi.fn()
    const profiles = loadedStates({ materials: [], machines: [], libraries: [] })
    render(
      <UnitsProvider>
        <PartInputsFields
          value={newDraft()}
          profiles={{
            ...profiles,
            materials: {
              ...profiles.materials,
              error: 'Could not load materials',
              reload: reloadMaterials,
            },
            machines: { ...profiles.machines, reload: reloadMachines },
            libraries: {
              ...profiles.libraries,
              error: 'Could not load tool libraries',
              reload: reloadLibraries,
            },
          }}
          disabled={false}
          onChange={vi.fn()}
        />
      </UnitsProvider>,
    )
    const said = screen.getByText('Could not load materials').closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('failed')
    expect(said?.className).not.toContain('text-danger')
    await userEvent.click(screen.getAllByRole('button', { name: 'Retry' })[0]!)
    expect(reloadMaterials).toHaveBeenCalledOnce()
    expect(reloadLibraries).toHaveBeenCalledOnce()
    expect(reloadMachines).not.toHaveBeenCalled()
  })

  it('offers the Engine’s workholdings, a few fixed choices, for a setup', async () => {
    const onChange = vi.fn()
    render(<WorkholdingPicker value="syntheticVise" disabled={false} onChange={onChange} />)
    const picker = screen.getByRole('combobox', { name: 'Workholding' })
    expect(picker).toHaveTextContent('Vise')
    await userEvent.click(picker)
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Vise',
      'Vacuum table',
      'None',
    ])
    // A few fixed choices: no search.
    expect(screen.queryByPlaceholderText('Search workholdings…')).toBeNull()
    await userEvent.click(screen.getByRole('option', { name: 'Vacuum table' }))
    expect(onChange).toHaveBeenCalledWith('vacuumTable')
  })

  it('leaves workholding out of a part’s inputs: it is each setup’s', () => {
    render(
      <UnitsProvider>
        <PartInputsFields
          value={newDraft()}
          profiles={loadedStates({ materials: [], machines: [], libraries: [] })}
          disabled={false}
          onChange={vi.fn()}
        />
      </UnitsProvider>,
    )
    expect(screen.queryByRole('combobox', { name: 'Workholding' })).toBeNull()
  })
})
