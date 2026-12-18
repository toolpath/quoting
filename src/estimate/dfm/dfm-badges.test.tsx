// @vitest-environment jsdom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { colorValue } from '@toolpath/rules'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DfmSummary } from '../../common/dfm-flags'
import { makeRule, type DfmRuleRef } from '../../common/dfm-rule-sets'
import { UnitsProvider } from '../../common/units-context'
import { DfmBadge, DfmTip } from './dfm-badge'
import { DfmPills } from './dfm-pills'

let root: Root | null = null
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
  vi.unstubAllGlobals()
})

const mount = (node: ReactNode) => {
  root = createRoot(host)
  act(() => root?.render(<UnitsProvider>{node}</UnitsProvider>))
}

const rule = (overrides: Partial<DfmRuleRef>): DfmRuleRef =>
  ({
    ...makeRule('feature', 'hole', 'ld', 'mm', { id: 'r', value: 8 }),
    setId: 's',
    ...overrides,
  }) as DfmRuleRef

/** A palette colour as the browser reads it back from a style: `rgb(185, 28, 28)`. */
const rgb = (color: string): string => {
  const hex = colorValue(color)
  const channels = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
  return `rgb(${channels.join(', ')})`
}

const summary = (overrides: Partial<DfmSummary>): DfmSummary => ({
  unmachined: 0,
  byColor: [],
  stale: false,
  machined: null,
  unmachinedFaces: 0,
  rules: [],
  ...overrides,
})

describe('DfmPills', () => {
  it('shows nothing for a part that breaks no rule', () => {
    mount(<DfmPills summary={summary({ stale: true })} />)
    expect(host.textContent).toBe('')
  })

  it('F-7, D-9, D-29: counts not machined first by its octagon, then a dot and count per colour, worst first', () => {
    mount(
      <DfmPills
        summary={summary({
          unmachined: 6,
          byColor: [
            { color: 'orange', count: 2 },
            { color: 'yellow', count: 3 },
          ],
          rules: [
            {
              rule: rule({
                setId: 'builtin',
                id: 'unmachined',
                metric: 'unmachined',
                color: 'red',
              }),
              count: 6,
            },
            {
              rule: rule({ id: 'h', color: 'orange', note: 'Needs the extended holder' }),
              count: 2,
            },
            { rule: rule({ color: 'yellow' }), count: 3 },
          ],
        })}
      />,
    )
    const badge = host.querySelector('[role="img"]')
    expect(badge?.getAttribute('aria-label')).toBe(
      'Rules: 6 · Not machined; 2 · Needs the extended holder; 3 · Holes with L/D to top of part ≥ 8',
    )
    expect(host.textContent).not.toMatch(/critical|warning/i)
    const [uncut, orange, yellow] = [...(badge?.children ?? [])] as Array<HTMLElement>
    // Not machined: its octagon, in rank-1 red; the count never coloured.
    expect([uncut?.textContent, uncut?.querySelector('svg')?.style.color]).toEqual([
      '6',
      rgb('red'),
    ])
    const dot = (pill: HTMLElement | undefined) =>
      (pill?.querySelector('span[aria-hidden]') as HTMLElement | null)?.style.backgroundColor
    expect([orange?.textContent, dot(orange)]).toEqual(['2', rgb('orange')])
    expect([yellow?.textContent, dot(yellow)]).toEqual(['3', rgb('yellow')])
  })
})

describe('DfmBadge', () => {
  it('shows nothing for a row with no reasons', () => {
    mount(<DfmBadge reasons={[]} />)
    expect(host.textContent).toBe('')
  })

  it('names the flag and its reasons for a screen reader, in not machined’s red', () => {
    mount(
      <DfmBadge
        reasons={[
          { color: 'yellow', text: 'Hole …a: too deep.' },
          { color: 'red', unmachined: true, text: 'Slot …b: not machined.' },
        ]}
      />,
    )
    const badge = host.querySelector('[role="img"]')
    expect(badge?.getAttribute('aria-label')).toBe(
      'Not machined: Hole …a: too deep. Slot …b: not machined.',
    )
    expect(badge?.querySelector('svg')?.style.color).toBe(rgb('red'))
  })

  it('B-2: is in its highest-ranked rule’s colour', () => {
    mount(
      <DfmBadge
        reasons={[
          { color: 'yellow', text: 'Too deep.' },
          { color: 'orange', text: 'Too long.' },
        ]}
      />,
    )
    expect(host.querySelector('svg')?.style.color).toBe(rgb('orange'))
  })

  it('is a button that shows its features, what nothing machines first', () => {
    const onShow = vi.fn()
    mount(
      <DfmBadge
        reasons={[
          { color: 'yellow', text: 'Too deep.', tags: ['Hole1'] },
          { color: 'red', unmachined: true, text: 'Not machined.', tags: ['Slot1'] },
        ]}
        onShow={onShow}
      />,
    )
    const button = host.querySelector('button')
    expect(button?.getAttribute('aria-label')).toBe(
      'Show on the part — Not machined: Too deep. Not machined.',
    )
    act(() => button?.click())
    expect(onShow).toHaveBeenCalledWith(['Slot1', 'Hole1'])
  })
})

describe('DfmTip', () => {
  it('heads its lines, dots each in its rule’s colour, with its note above and the rest below', () => {
    mount(
      <DfmTip
        heading="Rules"
        note={<p>Above</p>}
        rows={[
          { key: 'a', color: 'red', text: 'Not machined' },
          { key: 'b', color: 'amber', text: 'Holes with L/D to top of part ≥ 8' },
        ]}
      >
        <p>Below</p>
      </DfmTip>,
    )
    expect([...host.querySelectorAll('p, li')].map((node) => node.textContent)).toEqual([
      'Rules',
      'Above',
      'Not machined',
      'Holes with L/D to top of part ≥ 8',
      'Below',
    ])
    expect(
      [...host.querySelectorAll('li > span[aria-hidden]')].map(
        (dot) => (dot as HTMLElement).style.backgroundColor,
      ),
    ).toEqual([rgb('red'), rgb('amber')])
  })
})
