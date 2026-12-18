import { render, screen, within } from '@testing-library/react'
import type { PlanToolLibrary } from './plan-tool-library'
import { describe, expect, it } from 'vitest'
import { PlanToolLibraries, usedWords } from './plan-tool-libraries'
import '../../test/helpers/ui-matchers'

const library = (fields: Partial<PlanToolLibrary> = {}): PlanToolLibrary => ({
  name: 'Shop tools',
  version: 2,
  used: 9,
  deleted: false,
  newerVersion: null,
  ...fields,
})

const list = () => screen.getByRole('list', { name: 'Uploaded tool libraries in the plan' })

describe('PlanToolLibraries', () => {
  it('is nothing for a plan sent with no uploaded library', () => {
    const { container } = render(<PlanToolLibraries libraries={[]} />)
    expect(container.childElementCount).toBe(0)
  })

  it('says each library and version, and how many of its tools were used, offering nothing to open', () => {
    render(
      <PlanToolLibraries
        libraries={[
          library(),
          library({ name: 'Harvey catalog', version: 1, used: 1 }),
          library({ name: 'Uploaded library', version: null, used: 0 }),
        ]}
      />,
    )
    expect(within(list()).getByText('Shop tools · v2')).toBeInTheDocument()
    expect(within(list()).getByText('9 tools used')).toBeInTheDocument()
    expect(within(list()).getByText('Harvey catalog · v1')).toBeInTheDocument()
    expect(within(list()).getByText('1 tool used')).toBeInTheDocument()
    expect(within(list()).getByText('Uploaded library')).toBeInTheDocument()
    expect(within(list()).getByText('No tools used')).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows no count for a plan copy stored before plans said it', () => {
    // As such a copy reads back: its old fields, and no `used`.
    const stored = { ...library({ newerVersion: 3 }), imported: 61, refused: [] }
    delete (stored as Partial<PlanToolLibrary>).used
    render(<PlanToolLibraries libraries={[stored]} />)
    const [line] = within(list()).getAllByRole('listitem')
    expect(line).toHaveTextContent(/^Shop tools · v2v3 uploaded since this plan$/)
    expect(line).not.toHaveTextContent(/NaN|undefined|used|imported/)
  })

  it('says a library deleted since, or with a newer version since', () => {
    render(
      <PlanToolLibraries
        libraries={[
          library({ name: 'Fixture cutters', version: 4, deleted: true, newerVersion: 5 }),
          library({ name: 'Harvey catalog', version: 1, newerVersion: 2 }),
        ]}
      />,
    )
    expect(screen.getByText('Deleted since this plan.')).toBeInTheDocument()
    expect(screen.getByText('v2 uploaded since this plan')).toBeInTheDocument()
    // Deleted says it all: no word of the newer version beside it.
    expect(screen.queryByText(/v5/)).not.toBeInTheDocument()
  })
})

describe('usedWords', () => {
  it('counts the tools used, and says none in words', () => {
    expect(usedWords({ used: 1234 })).toBe(`${(1234).toLocaleString()} tools used`)
    expect(usedWords({ used: 1 })).toBe('1 tool used')
    expect(usedWords({ used: 0 })).toBe('No tools used')
    expect(usedWords({})).toBeNull()
  })
})
