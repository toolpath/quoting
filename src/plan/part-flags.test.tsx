import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PartDfmView } from '../api'
import { UNMACHINED_METRIC } from '../common/dfm-flags'
import { UnitsProvider } from '../common/units-context'
import { makeRule } from '../common/dfm-rule-sets'
import { PartFlags } from './part-flags'
import '../../test/helpers/ui-matchers'

const rule = (metric: string, color: string) => ({
  ...makeRule('feature', 'hole', 'ld', 'mm', { id: metric, value: 8 }),
  setId: 's',
  metric,
  color,
})

const flag = (key: string, metric: string, color: string, unmachined = false) => ({
  key,
  target: 'feature',
  label: key,
  tag: key,
  tags: [key],
  color,
  unmachined,
  hits: [{ rule: rule(metric, color), metric, value: 10 }],
})

/** The DFM badge's counts, each with its colour: `[['yellow', '1']]`. */
const badgeCounts = () =>
  [...screen.getByRole('img', { name: /^Rules/ }).children].map((pill) => [
    pill.getAttribute('data-color'),
    pill.textContent,
  ])

const dfmOf = (flags: Array<ReturnType<typeof flag>>) =>
  ({
    rulesKey: 'r',
    checkedAt: '2026-01-01',
    geometry: true,
    checked: { rules: 1, sets: 1 },
    flags,
    stale: false,
  }) as unknown as PartDfmView

/** `notMachined` is the Not machined rows' tags, null for a face in no feature. */
const mount = (dfm: PartDfmView | null, notMachined: Array<string | null> | null) =>
  render(
    <UnitsProvider>
      <PartFlags dfm={dfm} notMachined={notMachined && notMachined.map((tag) => ({ tag }))} />
    </UnitsProvider>,
  )

describe('PartFlags', () => {
  it('shows nothing with nothing flagged, or before the part is checked', () => {
    const { container } = mount(null, [])
    expect(container.childElementCount).toBe(0)
    const clean = mount(dfmOf([]), [])
    expect(clean.container.childElementCount).toBe(0)
  })

  it('counts the features not machined, with DFM not checked yet', () => {
    mount(null, ['c'])
    expect(
      screen.getByRole('img', { name: '1 feature not machined by Toolpath' }),
    ).toHaveTextContent('1')
    expect(screen.queryByRole('img', { name: /^Rules/ })).toBeNull()
  })

  it('D-9: says the DFM flags as the parts list does, a count per colour, worst first', () => {
    mount(dfmOf([flag('a', 'ld', 'yellow'), flag('b', 'diameter', 'red')]), [])
    expect(badgeCounts()).toEqual([
      ['red', '1'],
      ['yellow', '1'],
    ])
    expect(
      screen.getByRole('img', {
        name: /^Rules: 1 · Holes with diameter .*; 1 · Holes with L\/D/,
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /not machined/ })).toBeNull()
  })

  it('counts a feature nothing machines once, as Not machined, not as a red DFM flag too', () => {
    mount(dfmOf([flag('c', UNMACHINED_METRIC.key, 'red', true), flag('a', 'ld', 'yellow')]), ['c'])
    expect(
      screen.getByRole('img', { name: '1 feature not machined by Toolpath' }),
    ).toBeInTheDocument()
    expect(badgeCounts()).toEqual([['yellow', '1']])
  })

  it('shows no empty DFM badge where what nothing machines is the only flag', () => {
    mount(dfmOf([flag('c', UNMACHINED_METRIC.key, 'red', true)]), ['c'])
    expect(screen.queryByRole('img', { name: /^Rules/ })).toBeNull()
  })

  it('shows no empty DFM badge where a feature nothing machines also breaks another rule', () => {
    mount(dfmOf([flag('c', 'ld', 'red', true)]), ['c'])
    expect(screen.queryByRole('img', { name: /^Rules/ })).toBeNull()
  })

  it('counts a feature once where the plan in hand leaves it and the priced one machined it', () => {
    mount(dfmOf([flag('c', 'ld', 'yellow'), flag('a', 'ld', 'yellow')]), ['c'])
    expect(
      screen.getByRole('img', { name: '1 feature not machined by Toolpath' }),
    ).toBeInTheDocument()
    expect(badgeCounts()).toEqual([['yellow', '1']])
  })

  it('keeps a feature in the badge where the priced plan left it and the plan in hand does not', () => {
    mount(dfmOf([flag('c', UNMACHINED_METRIC.key, 'red', true)]), [])
    expect(screen.queryByRole('img', { name: /not machined/ })).toBeNull()
    expect(badgeCounts()).toEqual([['unmachined', '1']])
  })

  it('counts what the flags say is not machined until a plan is read', () => {
    mount(dfmOf([flag('c', UNMACHINED_METRIC.key, 'red', true), flag('a', 'ld', 'yellow')]), null)
    expect(
      screen.getByRole('img', { name: '1 feature not machined by Toolpath' }),
    ).toBeInTheDocument()
    expect(badgeCounts()).toEqual([['yellow', '1']])
  })

  const toolFlag = (tags: Array<string>) => ({
    ...flag('tool:t', 'stickout', 'yellow'),
    target: 'tool',
    tag: undefined,
    tags,
  })

  it('leaves out a tool’s flag on features in the count alone', () => {
    mount(dfmOf([flag('c', 'ld', 'red', true), toolFlag(['c'])] as never), ['c'])
    expect(screen.queryByRole('img', { name: /^Rules/ })).toBeNull()
  })

  it('folds a tool into the flagged feature left, as the DFM list does, not counting it apart', () => {
    mount(
      dfmOf([
        flag('c', 'ld', 'red', true),
        flag('a', 'ld', 'yellow'),
        toolFlag(['c', 'a']),
      ] as never),
      ['c'],
    )
    expect(badgeCounts()).toEqual([['yellow', '1']])
  })

  it('keeps a flag on no features', () => {
    mount(dfmOf([toolFlag([])] as never), ['c'])
    expect(badgeCounts()).toEqual([['yellow', '1']])
  })

  it('matches a flag to its row however each spells the tag', () => {
    mount(dfmOf([flag('C', 'ld', 'yellow')]), ['c'])
    expect(screen.queryByRole('img', { name: /^Rules/ })).toBeNull()
  })

  it('counts a face in no feature, leaving every flag in the badge', () => {
    mount(dfmOf([flag('a', 'ld', 'yellow')]), [null])
    expect(
      screen.getByRole('img', { name: '1 feature not machined by Toolpath' }),
    ).toBeInTheDocument()
    expect(badgeCounts()).toEqual([['yellow', '1']])
  })
})
