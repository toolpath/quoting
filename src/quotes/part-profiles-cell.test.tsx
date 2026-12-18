import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { PartProfilesCell } from './part-profiles-cell'
import '../../test/helpers/ui-matchers'

describe('PartProfilesCell', () => {
  it('reads the material and machine as applied, each a link to the part’s plan, with no dropdown', () => {
    render(
      <MemoryRouter>
        <PartProfilesCell
          part={{
            name: 'Bracket',
            material: '6061-T6',
            machineProfileName: null,
            estimateProfileName: null,
          }}
          href="/quotes/q1/assemblies/a1/plan?part=p1"
          estimateHref="/quotes/q1/assemblies/a1?part=p1"
        />
      </MemoryRouter>,
    )
    const material = screen.getByRole('link', { name: /^Material for Bracket: 6061-T6/ })
    expect(material).toHaveAttribute('href', '/quotes/q1/assemblies/a1/plan?part=p1')
    expect(material).toHaveTextContent('6061-T6')
    expect(screen.getByRole('link', { name: /^Machine for Bracket: none/ })).toHaveTextContent(
      'No machine',
    )
    expect(screen.queryByRole('button')).toBeNull()
    // Priced at no profile, its own or its quote's: the built-in rates.
    expect(
      screen.getByRole('link', { name: /^Estimate profile for Bracket: none/ }),
    ).toHaveTextContent('Built-in rates')
  })

  it('names the estimate profile it is priced at on a third line, a link to the part’s estimate', () => {
    render(
      <MemoryRouter>
        <PartProfilesCell
          part={{
            name: 'Bracket',
            material: '6061-T6',
            machineProfileName: 'Haas',
            estimateProfileName: 'Rush rates',
          }}
          href="/quotes/q1/assemblies/a1/plan?part=p1"
          estimateHref="/quotes/q1/assemblies/a1?part=p1"
        />
      </MemoryRouter>,
    )
    const profile = screen.getByRole('link', {
      name: 'Estimate profile for Bracket: Rush rates. Changed on the part’s estimate',
    })
    expect(profile).toHaveAttribute('href', '/quotes/q1/assemblies/a1?part=p1')
    expect(profile).toHaveTextContent('Rush rates')
  })
})
