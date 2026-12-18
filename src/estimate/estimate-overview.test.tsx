import type * as DfmFlags from '../common/dfm-flags'
import type * as Catalog from './program/catalog'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { UnitsProvider } from '../common/units-context'
import { EstimateRail } from './estimate-overview'
import type { ProgramCatalog } from './program/catalog'

const mocks = vi.hoisted(() => ({
  groups: [] as Array<Array<{ flag: { key: string; tags: Array<string> }; hit: unknown }>>,
}))
vi.mock('./program/catalog', async (original) => ({
  ...(await original<typeof Catalog>()),
  programRuleGroups: () => mocks.groups,
}))
vi.mock('../common/dfm-flags', async (original) => ({
  ...(await original<typeof DfmFlags>()),
  ruleName: (hit: { rule: { name: string } }) => hit.rule.name,
}))

afterEach(cleanup)

const rule = (index: number) => [
  {
    flag: { key: `flag-${index}`, tags: [`tag-${index}`], label: `Flag ${index}`, hits: [] },
    hit: {
      rule: { id: `r${index}`, setId: 's', name: `Rule ${index}`, color: 'yellow' },
      metric: 'm',
    },
  },
]

const shown = (
  rules: number,
  extras: {
    caption?: ReactNode
    link?: (label: string, target?: unknown, compact?: boolean) => ReactNode
    operations?: Array<unknown>
    flag?: Record<string, unknown>
  } = {},
) => {
  mocks.groups = Array.from({ length: rules }, (_, index) => rule(index + 1))
  if (extras.flag) {
    mocks.groups[0]![0]!.flag = { ...mocks.groups[0]![0]!.flag, ...extras.flag }
  }
  render(
    <UnitsProvider>
      <EstimateRail
        payload={{ dfm: { coverage: { notMachined: [1, 2, 3, 4] }, flags: [] } } as never}
        catalog={
          {
            operations: extras.operations ?? [],
            tools: new Map(),
            byFolder: new Map(),
          } as unknown as ProgramCatalog
        }
        flags={[]}
        thumbnail={<div data-testid="model" />}
        caption={extras.caption ?? null}
        link={extras.link ?? ((label) => <a href="/program">{label}</a>)}
        isolate={() => undefined}
        isolated={null}
        canIsolate={() => true}
        recheck={null}
        notMachined={null}
      />
    </UnitsProvider>,
  )
}

describe('the estimate rail', () => {
  it('shows the model with its DFM chips on it', () => {
    shown(2, { caption: <span>Folder 3 · 44 ops</span> })
    expect(screen.getByText('4 not machined')).toBeTruthy()
    expect(screen.getByTestId('model')).toBeTruthy()
    expect(screen.getByText('Folder 3 · 44 ops')).toBeTruthy()
    expect(screen.queryByText(/more$/)).toBeNull()
  })

  it('shows four rules, the rest behind +N more, and folds back', async () => {
    const user = userEvent.setup()
    shown(6)
    expect(screen.getByText(/Rule 4/)).toBeTruthy()
    expect(screen.queryByText(/Rule 5/)).toBeNull()
    await user.click(screen.getByRole('button', { name: '+2 more' }))
    expect(screen.getByText(/Rule 6/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Less' }))
    expect(screen.queryByText(/Rule 5/)).toBeNull()
  })

  it('keeps a pass flag’s features when the program holds no operation for it', () => {
    const link = vi.fn((label: string) => <a href="/program">{label}</a>)
    shown(1, { link, flag: { actionId: 'act-1', label: 'Rough pocket', tags: ['t1', 't2'] } })
    expect(link).toHaveBeenCalledWith(
      'Inspect Rough pocket in program',
      { kind: 'operations', keys: [], tags: ['t1', 't2'] },
      true,
    )
  })

  it('names the operation when the program holds the pass', () => {
    const link = vi.fn((label: string) => <a href="/program">{label}</a>)
    shown(1, {
      link,
      operations: [{ actionId: 'act-1', sourceKey: 'op-1', tags: ['t1'] }],
      flag: { actionId: 'act-1', label: 'Rough pocket', tags: ['t1'] },
    })
    expect(link).toHaveBeenCalledWith(
      'Inspect Rough pocket in program',
      { kind: 'operation', key: 'op-1' },
      true,
    )
  })
})
