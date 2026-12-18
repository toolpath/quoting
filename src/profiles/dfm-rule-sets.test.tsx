import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialog, Toast } from '@toolpath/ui'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { DfmRuleSetSummary } from '../api'
import { UnitsProvider } from '../common/units-context'
import {
  chooseRuleSets,
  DfmRuleSetPicker,
  ruleSetChoices,
  ruleSetsLabel,
} from './dfm-rule-set-picker'
import { DFM_RULE_SET_KIND } from './profile-kinds'
import { ProfileList } from './profile-list'
import { SettingsPage } from './settings-page'
import type * as ApiModule from '../api'
import { confirmDeleteThenProcesses, loaded, USING_PROCESS, usedByProcesses } from './test-support'

const api = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn() }))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return {
    ...actual,
    dfmRuleSetApi: { ...actual.dfmRuleSetApi, list: api.list, remove: api.remove },
  }
})
vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

const STANDARD: DfmRuleSetSummary = {
  id: 'std',
  name: 'Standard checks',
  rules: [],
}
const FINE: DfmRuleSetSummary = { id: 'fine', name: 'Fine features', rules: [] }
const DEEP: DfmRuleSetSummary = { id: 'deep', name: 'Deep work', rules: [] }

const renderList = () =>
  render(
    <Toast.Provider>
      <Dialog.Provider>
        <UnitsProvider>
          <ProfileList kind={DFM_RULE_SET_KIND} />
        </UnitsProvider>
      </Dialog.Provider>
    </Toast.Provider>,
  )

beforeEach(() => {
  vi.resetAllMocks()
  api.list.mockResolvedValue([STANDARD, FINE])
})

describe('Rule sets in Settings', () => {
  it('describes each set by its rules, with no default to mark or switch', async () => {
    renderList()
    expect(await screen.findAllByText('0 rules · All materials')).toHaveLength(2)
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.queryByText(/Default/)).toBeNull()
  })
})

describe('the DFM flags page', () => {
  it('explains how a part is checked in a help popover beside its heading, not a paragraph', async () => {
    render(
      <MemoryRouter initialEntries={['/settings/dfm-flags']}>
        <Routes>
          <Route
            path="/settings/:kind"
            element={
              <Toast.Provider>
                <Dialog.Provider>
                  <UnitsProvider>
                    <SettingsPage />
                  </UnitsProvider>
                </Dialog.Provider>
              </Toast.Provider>
            }
          />
        </Routes>
      </MemoryRouter>,
    )
    await screen.findByText('Standard checks')
    expect(screen.queryByText(/are flagged in each part’s summary/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'About rule sets' }))
    expect(await screen.findByText(/are flagged in each part’s summary/)).toBeInTheDocument()
    expect(screen.getByText(/that still exist, else every set/)).toBeInTheDocument()
  })

  it('shows nothing about a deleted set, and says an empty list is empty once', async () => {
    api.list.mockResolvedValue([FINE])
    api.remove.mockResolvedValue(undefined)
    renderList()
    await userEvent.click(
      await screen.findByRole('button', { name: 'More actions for Fine features' }),
    )
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    api.list.mockResolvedValue([])
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))

    expect(await screen.findByRole('heading', { name: 'None yet' })).toBeInTheDocument()
    expect(api.remove).toHaveBeenCalledWith('fine', [])
    expect(screen.queryByText(/has been deleted/)).not.toBeInTheDocument()
  })
})

describe('the rule set choice', () => {
  it('offers All sets, then each set; none chosen reads as All sets', () => {
    expect(ruleSetChoices([STANDARD, FINE, DEEP], []).map((choice) => choice.name)).toEqual([
      'All sets',
      'Standard checks',
      'Fine features',
      'Deep work',
    ])
    expect(ruleSetsLabel([STANDARD, FINE, DEEP], [])).toBe('All sets')
    expect(ruleSetsLabel([STANDARD, FINE, DEEP], ['fine', 'std'])).toBe(
      'Standard checks, Fine features',
    )
  })

  it('lists a held set the workspace no longer has as deleted, and reads the choice as the server resolves it', () => {
    expect(ruleSetChoices([STANDARD, FINE], ['gone', 'fine']).map((choice) => choice.id)).toEqual([
      '',
      'std',
      'fine',
      'gone',
    ])
    // Every chosen set gone: every set, as the server checks it.
    expect(ruleSetsLabel([STANDARD, FINE], ['gone'])).toBe('All sets')
    // Some left: those, the deleted one passed over.
    expect(ruleSetsLabel([STANDARD, FINE], ['fine', 'gone'])).toBe('Fine features')
  })

  it('keeps sets sorted, and never chooses no sets other than All sets', () => {
    const [all, standard, fine] = ruleSetChoices([STANDARD, FINE], [])
    // Ticked over All sets, a set is the choice; the last unticked, All sets again.
    expect(chooseRuleSets([], [all!, standard!])).toEqual(['std'])
    expect(chooseRuleSets(['std'], [standard!, fine!])).toEqual(['fine', 'std'])
    expect(chooseRuleSets(['std'], [])).toEqual([])
    // Unticking All sets where nothing was chosen leaves it All sets.
    expect(chooseRuleSets([], [])).toEqual([])
    // Ticking All sets over sets of the part's own lets them go.
    expect(chooseRuleSets(['std'], [standard!, all!])).toEqual([])
  })
})

describe('DfmRuleSetPicker', () => {
  const renderPicker = (value: Array<string>, sets = [STANDARD, FINE]) => {
    const onChange = vi.fn()
    render(
      <DfmRuleSetPicker sets={loaded(sets)} value={value} disabled={false} onChange={onChange} />,
    )
    return onChange
  }

  it('reads as All sets, ticked, until a set is chosen', async () => {
    const onChange = renderPicker([])
    const picker = screen.getByRole('button', { name: 'Rules: All sets. Change' })
    await userEvent.click(picker)
    const popup = within(await screen.findByRole('dialog', { name: 'Rules' }))
    expect(popup.getByRole('checkbox', { name: /^All sets/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /^Fine features/ }))
    expect(onChange).toHaveBeenLastCalledWith(['fine'])
  })

  it('goes back to All sets once the last set is unticked', async () => {
    const onChange = renderPicker(['fine'])
    const picker = screen.getByRole('button', { name: /^Rules/ })
    expect(picker).toHaveTextContent('Fine features')
    await userEvent.click(picker)
    const fine = await screen.findByRole('checkbox', { name: /^Fine features/ })
    expect(fine).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(fine)
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('lists a held set since deleted unticked, and lets it go with the next change', async () => {
    const onChange = renderPicker(['gone', 'std'])
    const picker = screen.getByRole('button', { name: 'Rules: Standard checks. Change' })
    await userEvent.click(picker)
    expect(await screen.findByRole('checkbox', { name: /Rule set \(deleted\)/ })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(screen.getByRole('checkbox', { name: /^Standard checks/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /^Fine features/ }))
    expect(onChange).toHaveBeenLastCalledWith(['fine', 'std'])
  })

  it('reads a choice whose every set is gone as All sets, ticked, a set ticked over it', async () => {
    const onChange = renderPicker(['gone'])
    const picker = screen.getByRole('button', { name: 'Rules: All sets. Change' })
    await userEvent.click(picker)
    expect(await screen.findByRole('checkbox', { name: /^All sets/ })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(screen.getByRole('checkbox', { name: /Rule set \(deleted\)/ })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /^Fine features/ }))
    expect(onChange).toHaveBeenLastCalledWith(['fine'])
  })

  it('says once, in its list, that the sets failed to load, with Retry', async () => {
    const reload = vi.fn()
    render(
      <DfmRuleSetPicker
        sets={{ ...loaded([]), error: 'Could not load DFM rule sets', reload }}
        value={[]}
        disabled={false}
        onChange={vi.fn()}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /^Rules/ }))
    await screen.findByRole('dialog', { name: 'Rules' })
    expect(screen.getAllByText('Could not load DFM rule sets')).toHaveLength(1)
    // A note, in gray words: no red text (D-74).
    const said = screen.getByText('Could not load DFM rule sets').closest('[data-note]')
    expect(said?.getAttribute('data-note')).toBe('failed')
    expect(said?.className).not.toContain('text-danger')
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Rules' })).getByRole('button', {
        name: 'Retry',
      }),
    )
    expect(reload).toHaveBeenCalledOnce()
  })
})

describe('Rule sets in Settings that processes use', () => {
  describe('deleting one processes use', () => {
    it('asks again with the processes, and deletes them with it once confirmed', async () => {
      api.remove.mockRejectedValueOnce(usedByProcesses()).mockResolvedValueOnce(undefined)
      renderList()
      await userEvent.click(
        await screen.findByRole('button', { name: 'More actions for Fine features' }),
      )
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      const asked = await confirmDeleteThenProcesses()
      expect(asked).toHaveTextContent('3-axis aluminium')
      expect(asked).toHaveTextContent('afterwards no process will be the default')
      await userEvent.click(within(asked).getByRole('button', { name: 'Delete with 1 process' }))
      await waitFor(() => expect(api.remove).toHaveBeenLastCalledWith('fine', ['p1']))
      expect(api.remove).toHaveBeenCalledTimes(2)
      expect(api.remove).toHaveBeenNthCalledWith(1, 'fine', [])
      // The list is read again.
      await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2))
    })

    it('leaves the set and its processes alone when cancelled', async () => {
      api.remove.mockRejectedValueOnce(usedByProcesses())
      renderList()
      await userEvent.click(
        await screen.findByRole('button', { name: 'More actions for Fine features' }),
      )
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      const asked = await confirmDeleteThenProcesses()
      await userEvent.click(within(asked).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
      expect(api.remove).toHaveBeenCalledExactlyOnceWith('fine', [])
      expect(screen.getByText('Fine features')).toBeInTheDocument()
      expect(api.list).toHaveBeenCalledOnce()
    })

    it('asks again with the new list where a process came to use it meanwhile', async () => {
      const colleague = { id: 'p2', name: 'Colleague', isDefault: false }
      api.remove
        .mockRejectedValueOnce(usedByProcesses())
        .mockRejectedValueOnce(usedByProcesses([USING_PROCESS, colleague]))
        .mockResolvedValueOnce(undefined)
      renderList()
      await userEvent.click(
        await screen.findByRole('button', { name: 'More actions for Fine features' }),
      )
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
      const first = await confirmDeleteThenProcesses()
      await userEvent.click(within(first).getByRole('button', { name: 'Delete with 1 process' }))
      const again = await screen.findByRole('button', { name: 'Delete with 2 processes' })
      expect(screen.getByText('Colleague')).toBeInTheDocument()
      await userEvent.click(again)
      await waitFor(() => expect(api.remove).toHaveBeenLastCalledWith('fine', ['p1', 'p2']))
      expect(api.remove.mock.calls).toEqual([
        ['fine', []],
        ['fine', ['p1']],
        ['fine', ['p1', 'p2']],
      ])
    })
  })
})
