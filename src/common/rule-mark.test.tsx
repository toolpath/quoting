import { render, screen } from '@testing-library/react'
import { colorValue, NOT_MACHINED_COLOR, RULE_COLORS } from '@toolpath/rules'
import { describe, expect, it } from 'vitest'
import { inkOn, RuleMark } from './rule-mark'
import '../../test/helpers/ui-matchers'

describe('the mark of a rule or what nothing machines', () => {
  it('draws its "!" white on the dark colours and dark on the light ones', () => {
    expect(RULE_COLORS.map((each) => [each.id, inkOn(each.value)])).toEqual([
      ['red', '#ffffff'],
      ['orange', '#18181b'],
      ['amber', '#18181b'],
      ['yellow', '#18181b'],
      ['brown', '#ffffff'],
    ])
    expect(inkOn(NOT_MACHINED_COLOR)).toBe('#ffffff')
  })

  it('draws the "!" over a solid octagon, never the page showing through the colour', () => {
    const { container } = render(<RuleMark color={colorValue('yellow')} className="size-3.5" />)
    const [octagon, mark] = [...container.querySelectorAll('svg')]
    // jsdom reads a style's colour back as rgb().
    expect(octagon?.style.color).toBe('rgb(253, 224, 71)')
    expect(mark?.style.color).toBe('rgb(24, 24, 27)')
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true')
  })

  it('is an image with a name when labelled', () => {
    render(<RuleMark color={NOT_MACHINED_COLOR} aria-label="Not machined" />)
    expect(screen.getByRole('img', { name: 'Not machined' })).toBeInTheDocument()
  })
})
