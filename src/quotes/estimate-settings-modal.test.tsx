import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import { DEFAULT_PROFILE_DELIVERIES } from './offer'
import { EstimateSettingsModal } from './estimate-settings-modal'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({
  profile: { list: vi.fn(), update: vi.fn() },
  saveQuote: vi.fn(),
  templates: vi.fn(),
}))

vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  estimateProfileApi: api.profile,
  saveQuoteEstimateProfile: api.saveQuote,
  fetchTemplates: api.templates,
}))

vi.mock('../account/currency-context', () => ({
  useAccountCurrency: () => ({ currency: 'USD' }),
}))

beforeEach(() => {
  vi.resetAllMocks()
  api.profile.list.mockResolvedValue([
    {
      id: 'standard',
      name: 'Standard',
      machiningRatePerHour: 100,
      setupCost: 50,
      nre: 0,
      templateId: null,
      deliveries: DEFAULT_PROFILE_DELIVERIES,
    },
  ])
  api.templates.mockResolvedValue([])
  api.saveQuote.mockResolvedValue({ estimateProfileId: 'standard' })
})

it('edits the selected profile and reapplies its defaults to the draft from estimate settings', async () => {
  const onSaved = vi.fn()
  render(
    <EstimateSettingsModal
      quoteId="quote"
      revisionId="revision"
      estimateProfileId="standard"
      sent={false}
      onClose={vi.fn()}
      onSaved={onSaved}
    />,
  )
  const defaults = within(await screen.findByRole('region', { name: 'Default line items' }))
  await userEvent.click(defaults.getByRole('button', { name: 'Add line item' }))
  await userEvent.type(defaults.getByRole('textbox', { name: 'Name for item 1' }), 'Deburring')
  const amount = defaults.getByRole('spinbutton', { name: 'Amount for item 1' })
  await userEvent.clear(amount)
  await userEvent.type(amount, '5')
  const scope = within(defaults.getByRole('group', { name: 'Apply to for item 1' }))
  await userEvent.click(scope.getByRole('combobox'))
  await userEvent.click(await screen.findByRole('option', { name: 'Entire job' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(api.saveQuote).toHaveBeenCalledExactlyOnceWith('quote', 'standard', 'revision', [
    { id: expect.any(String), name: 'Deburring', amount: 5, scope: 'quote' },
  ])
  expect(api.profile.update).not.toHaveBeenCalled()
})
