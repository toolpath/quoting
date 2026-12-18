import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import '../../test/helpers/ui-matchers'
import type { DfmRuleSetInput, MaterialSummary } from '../api'
import { makeRule, vocabularyFor } from '../common/dfm-rule-sets'
import { UnitsProvider } from '../common/units-context'
import { DfmRuleSetFields } from './dfm-rule-set-fields'
import type * as ApiModule from '../api'

const api = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('../api', async (original) => {
  const actual = await original<typeof ApiModule>()
  return { ...actual, materialApi: { ...actual.materialApi, list: api.list } }
})

const ALUMINIUM: MaterialSummary = {
  id: 'al',
  name: 'Aluminium 6061',
  family: 'N',
  pricePerKg: 5,
  density: 2700,
  units: 'mm',
}
const STEEL: MaterialSummary = { ...ALUMINIUM, id: 'st', name: 'Steel 1018', family: 'P' }

const Held = ({ start }: { start: DfmRuleSetInput }) => {
  const [value, setValue] = useState(start)
  return (
    <UnitsProvider>
      <DfmRuleSetFields value={value} onChange={setValue} />
    </UnitsProvider>
  )
}

const ruleFor = (...materialIds: Array<string>) =>
  makeRule('feature', 'any', 'ld', 'mm', { materialIds })

beforeEach(() => {
  vi.resetAllMocks()
  api.list.mockResolvedValue([ALUMINIUM, STEEL])
})

describe('DfmRuleSetFields', () => {
  it('says there are no rules once, with one way to add one', async () => {
    render(<Held start={{ name: 'Standard', rules: [] }} />)

    expect(screen.getByText('+ New feature rule')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add feature rule' }))
    expect(screen.getByRole('switch', { name: 'Turn rule off' })).toBeInTheDocument()
  })

  it('says in the row, not on hover, that a rule whose materials are all deleted flags nothing', async () => {
    render(<Held start={{ name: 'Standard', rules: [ruleFor('gone')] }} />)

    const picker = await screen.findByRole('button', { name: 'Materials: Deleted material' })
    const note = await screen.findByText(/Its materials were deleted, so it flags nothing/)
    expect(note).toHaveTextContent('choose materials or All materials')
    expect(picker).toHaveAttribute('aria-describedby', note.id)
    expect(picker).not.toHaveAttribute('title')

    await userEvent.click(picker)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Steel 1018' }))
    await waitFor(() =>
      expect(screen.queryByText(/Its materials were deleted/)).not.toBeInTheDocument(),
    )
  })

  it('duplicates a rule just after it, its materials kept, under a new id', async () => {
    const user = userEvent.setup()
    const first = ruleFor('al')
    render(<Held start={{ name: 'Standard', rules: [first, ruleFor()] }} />)

    await screen.findByRole('button', { name: 'Materials: Aluminium 6061' })
    await user.click(screen.getAllByRole('button', { name: 'Duplicate rule' })[0]!)
    expect(
      await screen.findAllByRole('button', { name: 'Materials: Aluminium 6061' }),
    ).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Duplicate rule' })).toHaveLength(3)
  })

  it('F-6: renders the shared editor only, with no other form to switch to', async () => {
    render(<Held start={{ name: 'Standard', rules: [ruleFor()] }} />)

    await screen.findByRole('button', { name: 'Materials: All materials' })
    expect(screen.queryByText(/current form|shared editor/i)).toBeNull()
    for (const name of ['Import…', 'Export', 'Copy LLM prompt']) {
      expect(screen.getAllByRole('button', { name })).toHaveLength(1)
    }
    for (const placeholder of ['+ New feature rule', '+ New tool rule', '+ New operation rule']) {
      expect(screen.getAllByText(placeholder)).toHaveLength(1)
    }
  })

  it('B-33: copies one LLM prompt covering features, tools and operations', async () => {
    const user = userEvent.setup()
    render(<Held start={{ name: 'Standard', rules: [ruleFor()] }} />)

    await user.click(screen.getByRole('button', { name: 'Copy LLM prompt' }))
    const prompt = await navigator.clipboard.readText()
    expect(prompt).toContain('for Features, Tools, Operations')
    for (const target of ['feature', 'tool', 'operation'] as const) {
      expect(prompt).toContain(`\`${target}\``)
      for (const subject of vocabularyFor(target).subjects) {
        expect(prompt, `${target} ${subject.value}`).toContain(`\`${subject.value}\``)
      }
    }
  })

  it('names the materials of a rule in a tooltip, not a native title', async () => {
    const user = userEvent.setup()
    render(<Held start={{ name: 'Standard', rules: [ruleFor('al', 'st')] }} />)

    const picker = await screen.findByRole('button', {
      name: 'Materials: Aluminium 6061 +1',
    })
    expect(picker).not.toHaveAttribute('title')
    await user.hover(picker)
    expect(await screen.findByText('Aluminium 6061, Steel 1018')).toBeInTheDocument()
  })
})
