import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PartSummary } from '../api'
import { Dialog } from '@toolpath/ui'
import { UnitsProvider } from '../common/units-context'
import { partsToRetry, retryEach } from './assembly-panel'
import { AssemblyPlan } from './assembly-plan'
import { writePlanEdits } from './plan-edits-storage'
import { applyKeptAssembly, type ApplyResult } from './use-plan-draft'
import '../../test/helpers/ui-matchers'
import type * as ApiModule from '../api'
import type * as UsePlanDraftModule from './use-plan-draft'

/*
  Assembly mode's page over the Plan page's viewer: the assembly's name, its tree and panel, and
  Try again (N parts).
*/

const stub = vi.hoisted(() => ({
  /** Each part's Try again, in the order asked; a part named in `refuse` is refused. */
  retried: [] as Array<string>,
  refuse: new Map<string, string>(),
}))

vi.mock('./use-plan-draft', async (original) => ({
  ...(await original<typeof UsePlanDraftModule>()),
  applyKeptAssembly: vi.fn(),
}))
vi.mock('../api', async (original) => ({
  ...(await original<typeof ApiModule>()),
  retryPart: async (partId: string) => {
    stub.retried.push(partId)
    const refusal = stub.refuse.get(partId)
    if (refusal) {
      throw new Error(refusal)
    }
    return { jobId: `job-${partId}` }
  },
}))

const READY = { kind: 'priced', review: 'new', edited: false }
const FAILED = { kind: 'plan_failed', error: 'No setup reaches the bore.' }
const member = (id: string, count: number, state: object = READY) =>
  ({
    id,
    name: id,
    assemblyId: 'frame',
    assemblyName: 'Frame',
    assemblyQuantity: 3,
    sourceFilename: 'frame.step',
    count,
    shapeCount: count,
    countOverride: null,
    stockBodiesTaken: 0,
    directionsVersion: 0,
    stage: 'setup',
    state,
    plan: 'available',
    planned: true,
    sizeMm: null,
    assemblyDefaults: { machineProfileId: null, toolCrib: [], workholding: null },
  }) as unknown as PartSummary

const BRACKET = member('bracket', 1)
const BOLT = member('bolt', 4)
const SPACER = member('spacer', 0)

const show = (
  parts: ReadonlyArray<PartSummary>,
  props: Partial<ComponentProps<typeof AssemblyPlan>> = {},
) =>
  render(
    <Dialog.Provider>
      <UnitsProvider>
        <AssemblyPlan
          parts={parts}
          onPickPart={() => undefined}
          locked={false}
          onChanged={() => undefined}
          {...props}
        />
      </UnitsProvider>
    </Dialog.Provider>,
  )

const tree = () => within(document.querySelector<HTMLElement>('[data-assembly-tree]')!)
const panel = () => within(screen.getByRole('complementary', { name: 'Frame details' }))
/** Assembly mode's messages, at the head of the tree: what they say, '' while nothing. */
const messages = () => document.getElementById('assembly-messages')?.textContent ?? ''
const inMessages = () => within(document.getElementById('assembly-messages')!)

beforeEach(() => {
  stub.retried = []
  stub.refuse = new Map()
  window.localStorage.clear()
  vi.mocked(applyKeptAssembly).mockReset()
})

/*
  What the viewer draws in assembly mode — every part with its count, a pick opening one, what is
  read for them — is the Plan page's one viewer's: `viewer/plan-canvas.test.tsx` and
  `plan-shell.test.tsx`.
*/
describe('an assembly’s Plan page with no part chosen', () => {
  it('names the assembly and its parts, and no more', () => {
    show([BRACKET, BOLT, SPACER])
    expect(screen.getByRole('heading', { name: 'Frame', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('Assembly · 3 parts')).toBeInTheDocument()
    expect(screen.queryByText(/Pick a part to plan it/)).toBeNull()
  })

  it('says how many parts are waiting for their model', () => {
    show([BRACKET, member('nut', 1, { kind: 'analyzing' })])
    expect(screen.getByText(/1 waiting for their model/)).toBeInTheDocument()
  })
})

describe('the assembly’s tree in assembly mode', () => {
  it('puts the assembly at the root, selected, and each part beneath with its count and pipeline', async () => {
    const nut = member('nut', 1, { kind: 'analyzing' })
    const washer = member('washer', 2, FAILED)
    show([BRACKET, BOLT, SPACER, nut, washer])
    expect(tree().getByRole('button', { name: 'Frame' })).toHaveAttribute('aria-pressed', 'true')
    const row = (name: string) =>
      within(document.querySelector<HTMLElement>(`[data-assembly-tree] [data-part-id="${name}"]`)!)
    expect(row('bracket').getByRole('button', { name: 'bracket' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    expect(row('bracket').getByRole('img', { name: 'Planned' })).toBeInTheDocument()
    // Copies once, labelled ×N.
    expect(row('bolt').getByLabelText('4 in the assembly')).toHaveTextContent('×4')
    // Counted 0: not made, and no pipeline of its own.
    expect(row('spacer').getByText('not made')).toBeInTheDocument()
    expect(row('spacer').queryByRole('img')).toBeNull()
    expect(row('nut').getByRole('img', { name: 'Analyzing…' })).toBeInTheDocument()
    expect(row('washer').getByRole('img', { name: 'Calculation failed' })).toBeInTheDocument()
    // Copies are never listed apart: one row per part.
    expect(document.querySelectorAll('[data-assembly-tree] [data-part-id]')).toHaveLength(5)
  })

  it('opens a part pressed in the tree, which is part mode', () => {
    const onPickPart = vi.fn()
    show([BRACKET, BOLT], { onPickPart })
    fireEvent.click(tree().getByRole('button', { name: 'bolt' }))
    expect(onPickPart).toHaveBeenCalledWith(BOLT)
  })
})

describe('the assembly’s panel', () => {
  it('reads its file, stage, approval and quantity, and each part’s count and pieces', () => {
    show([BRACKET, BOLT, SPACER])
    const read = panel()
    expect(read.getByRole('heading', { name: 'Frame', level: 2 })).toBeInTheDocument()
    const facts = Object.fromEntries(
      [...document.querySelectorAll('aside dl > div')].map((row) => [
        row.querySelector('dt')!.textContent,
        row.querySelector('dd')!.textContent,
      ]),
    )
    expect(facts).toEqual({
      File: 'frame.step',
      Stage: 'Plan Part',
      Approval: 'Not approved',
      Quantity: '3',
    })
    const line = (id: string) =>
      document.querySelector<HTMLElement>(`aside [data-part-id="${id}"]`)!.textContent
    expect(line('bracket')).toBe('bracket×13 pieces')
    expect(line('bolt')).toBe('bolt×412 pieces')
    expect(line('spacer')).toBe('spacerNot made')
    // Where counts are set is the Parts heading's tooltip.
    expect(read.queryByText(/Counts are/)).toBeNull()
    expect(
      read.getByRole('img', { name: 'Counts are set on the Estimate page' }),
    ).toBeInTheDocument()
    // Read here, not edited: nothing to type into.
    expect(read.queryByRole('textbox')).toBeNull()
    expect(read.queryByRole('spinbutton')).toBeNull()
    // Nothing refused: nothing to try again.
    expect(read.queryByRole('button', { name: /Try again/ })).toBeNull()
  })

  it('says an assembly approved once every part made is signed off', () => {
    const approved = { kind: 'priced', review: 'approved', edited: false }
    show([{ ...member('bracket', 1, approved), stage: 'quote' }, member('spacer', 0)])
    expect(panel().getByText('Approved')).toBeInTheDocument()
    expect(panel().getByText('Quote')).toBeInTheDocument()
  })

  it('offers the in/mm switch, as part mode does, turning each part’s size', () => {
    const sized = { ...BOLT, sizeMm: { length: 50.8, width: 25.4, height: 12.7 } }
    show([BRACKET, sized])
    const size = () =>
      document.querySelector('aside [data-part-id="bolt"] .text-xs')?.textContent ?? ''
    const inMm = size()
    expect(inMm).toMatch(/50\.8/)
    fireEvent.click(screen.getByText('in'))
    expect(size()).not.toBe(inMm)
    expect(size()).toMatch(/2(\.0+)?\D/)
  })
})

describe('Try again (N parts)', () => {
  const WASHER = member('washer', 2, FAILED)
  const NUT = member('nut', 1, { kind: 'analysis_failed', error: 'The model could not be read.' })
  /** Refused, but counted 0: never sent. */
  const SHIM = member('shim', 0, FAILED)

  it('tries only the failed parts made, one at a time, and says those not sent again', async () => {
    stub.refuse.set('nut', 'This part can’t be sent again yet.')
    const onChanged = vi.fn()
    show([BRACKET, WASHER, NUT, SHIM, SPACER], { onChanged })
    const button = panel().getByRole('button', { name: 'Try again (2 parts)' })
    await act(async () => {
      fireEvent.click(button)
    })
    expect(stub.retried).toEqual(['washer', 'nut'])
    // What went is seen on its row; what did not is said, at the head of the tree.
    expect(screen.queryByText(/sent again$/)).toBeNull()
    expect(inMessages().getByRole('alert')).toHaveTextContent(
      'nut: This part can’t be sent again yet.',
    )
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('waits for the quote read again before it can send the same parts again', async () => {
    const page = (parts: ReadonlyArray<PartSummary>) => (
      <Dialog.Provider>
        <UnitsProvider>
          <AssemblyPlan
            parts={parts}
            onPickPart={() => undefined}
            locked={false}
            onChanged={() => undefined}
          />
        </UnitsProvider>
      </Dialog.Provider>
    )
    const { rerender } = show([BRACKET, WASHER])
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: 'Try again (1 part)' }))
    })
    // Read as before, however often the page draws it: never sent twice meanwhile (billed).
    rerender(page([BRACKET, { ...WASHER }]))
    expect(panel().getByRole('button', { name: 'Try again (1 part)' })).toBeDisabled()
    // The quote read again: planning, then refused once more — a new refusal, to try again.
    rerender(page([BRACKET, { ...WASHER, state: { kind: 'planning' } }]))
    expect(panel().queryByRole('button', { name: /Try again/ })).toBeNull()
    rerender(page([BRACKET, WASHER]))
    expect(panel().getByRole('button', { name: 'Try again (1 part)' })).not.toBeDisabled()
    expect(stub.retried).toEqual(['washer'])
  })

  it('sends a part counted 0 that a part made waits on to be measured, and only while it waits', async () => {
    // The cut part is cut from a body of the stock part's shape, which has no size yet.
    const cut = {
      ...BRACKET,
      id: 'cut',
      name: 'cut',
      stockSizePending: true,
      stockShapePartId: 'stock',
    } as PartSummary
    const stock = { ...member('stock', 0), shapeCount: 1, stockBodiesTaken: 1 }
    const shown = show([cut, stock, SHIM])
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: 'Try again (1 part)' }))
    })
    expect(stub.retried).toEqual(['stock'])
    shown.unmount()
    // Measured (the cut part waits no more), or being read: nothing to send.
    const reading = { ...stock, state: { kind: 'analyzing' } } as PartSummary
    expect(partsToRetry([{ ...cut, stockSizePending: false }, stock])).toEqual([])
    expect(partsToRetry([cut, reading])).toEqual([])
    // No part made waiting on it: a part counted 0 is sent nothing.
    expect(partsToRetry([BRACKET, stock])).toEqual([])
  })

  it('points Try again at the parts it could not send, while they are still to send', async () => {
    stub.refuse.set('nut', 'This part can’t be sent again yet.')
    const page = (parts: ReadonlyArray<PartSummary>) => (
      <Dialog.Provider>
        <UnitsProvider>
          <AssemblyPlan
            parts={parts}
            onPickPart={() => undefined}
            locked={false}
            onChanged={() => undefined}
          />
        </UnitsProvider>
      </Dialog.Provider>
    )
    const { rerender } = show([BRACKET, WASHER, NUT])
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: 'Try again (2 parts)' }))
    })
    expect(messages()).toBe('nut: This part can’t be sent again yet.')
    expect(
      panel()
        .getByRole('button', { name: /^Try again/ })
        .getAttribute('aria-describedby'),
    ).toBe('assembly-messages')
    // The quote read again: the washer on its way, the nut still as it was — still said.
    const sent = { ...WASHER, state: { kind: 'planning' } } as PartSummary
    rerender(page([BRACKET, sent, NUT]))
    expect(messages()).toBe('nut: This part can’t be sent again yet.')
    // Sent since from elsewhere: nothing left to say of it, and nothing for Try again to point at.
    const reading = { ...NUT, state: { kind: 'analyzing' } } as PartSummary
    rerender(page([BRACKET, sent, reading]))
    expect(messages()).toBe('')
    // Refused again later: a new refusal, not the last one's words.
    rerender(page([BRACKET, sent, NUT]))
    expect(messages()).toBe('')
    expect(
      panel()
        .getByRole('button', { name: /^Try again/ })
        .getAttribute('aria-describedby'),
    ).toBeNull()
  })

  it('says one part', () => {
    show([BRACKET, WASHER])
    expect(panel().getByRole('button', { name: 'Try again (1 part)' })).toBeInTheDocument()
  })

  it('is not offered on a closed revision, nor for a refused part counted 0 alone', () => {
    const closed = show([BRACKET, WASHER], { locked: true })
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull()
    closed.unmount()
    show([BRACKET, SHIM])
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull()
  })

  it('picks and sends as the panel does, a refusal stopping none of the rest', async () => {
    expect(partsToRetry([BRACKET, WASHER, SHIM, NUT]).map(({ id }) => id)).toEqual([
      'washer',
      'nut',
    ])
    const retry = vi.fn(async (id: string) => {
      if (id === 'washer') {
        throw new Error('Refused')
      }
    })
    expect(await retryEach([WASHER, NUT], retry)).toEqual([
      { partId: 'washer', name: 'washer', error: 'Refused' },
      { partId: 'nut', name: 'nut', error: null },
    ])
  })
})

describe('edits held across the assembly’s parts', () => {
  const keep = (partId: string) =>
    writePlanEdits(partId, {
      version: 1,
      intent: { setups: [], mayAddSetups: true, done: [3], doneKernel: 'k1' },
    })
  const row = (id: string) =>
    within(document.querySelector<HTMLElement>(`[data-assembly-tree] [data-part-id="${id}"]`)!)
  const applying = vi.mocked(applyKeptAssembly)
  const pressApply = async () => {
    await act(async () => {
      fireEvent.click(panel().getByRole('button', { name: 'Apply' }))
    })
  }

  it('marks each part holding edits in the tree', async () => {
    keep('bolt')
    show([BRACKET, BOLT])
    expect(await row('bolt').findByRole('img', { name: 'Changes not applied' })).toBeInTheDocument()
    expect(row('bracket').queryByRole('img', { name: 'Changes not applied' })).toBeNull()
  })

  it('applies them all from the panel, in the assembly’s one Apply', async () => {
    keep('bolt')
    keep('spacer')
    applying.mockResolvedValueOnce({ kind: 'applied', stage: 'review' })
    const onChanged = vi.fn()
    show([BRACKET, BOLT, SPACER], { onChanged })
    // The tree marks the parts holding edits: the panel does not count them again.
    await panel().findByRole('button', { name: 'Apply' })
    expect(panel().queryByText(/Changes not applied/)).toBeNull()
    await pressApply()
    expect(applying).toHaveBeenCalledWith('frame', [BRACKET, BOLT, SPACER], expect.any(Function))
    // Applied, nothing says so.
    expect(screen.queryByText('Changes applied.')).toBeNull()
    expect(messages()).toBe('')
    expect(onChanged).toHaveBeenCalledOnce()
  })

  it('asks before unsending a sent quote in words for the assembly’s approval', async () => {
    keep('bolt')
    applying.mockImplementationOnce(async (_assemblyId, _parts, ask) => {
      await ask()
      return { kind: 'declined' }
    })
    show([BRACKET, BOLT])
    await panel().findByRole('button', { name: 'Apply' })
    await pressApply()
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'This quote was sent. Changing its plan changes what it offers, so it will be marked as not sent, and the assembly will need approving again.',
    )
  })

  it('says where another part kept the assembly in Plan Part, the edits applied', async () => {
    keep('bolt')
    const blocked = { partId: 'bracket', message: 'bracket: Toolpath let this part go.' }
    applying.mockResolvedValueOnce({ kind: 'applied', stage: 'setup', blocked })
    show([BRACKET, BOLT])
    await panel().findByRole('button', { name: 'Apply' })
    await pressApply()
    // Said at the head of the tree as it stands, naming the part, and not that anything applied.
    expect(inMessages().getByRole('alert')).toHaveTextContent(
      'The assembly stays in Plan Part: bracket: Toolpath let this part go.',
    )
    expect(screen.queryByText(/Changes applied/)).toBeNull()
  })

  it('says so no more once the part that kept it changes', async () => {
    keep('bolt')
    const blocked = { partId: 'bracket', message: 'bracket: Toolpath let this part go.' }
    applying.mockResolvedValueOnce({ kind: 'applied', stage: 'setup', blocked })
    const { rerender } = show([BRACKET, BOLT])
    await panel().findByRole('button', { name: 'Apply' })
    await pressApply()
    expect(messages()).toBe('The assembly stays in Plan Part: bracket: Toolpath let this part go.')
    const page = (parts: ReadonlyArray<PartSummary>) => (
      <Dialog.Provider>
        <UnitsProvider>
          <AssemblyPlan
            parts={parts}
            onPickPart={() => undefined}
            locked={false}
            onChanged={() => undefined}
          />
        </UnitsProvider>
      </Dialog.Provider>
    )
    // Read again as it was: still so.
    rerender(page([{ ...BRACKET }, BOLT]))
    expect(messages()).toBe('The assembly stays in Plan Part: bracket: Toolpath let this part go.')
    rerender(page([{ ...BRACKET, state: { kind: 'planning' } }, BOLT]))
    expect(messages()).toBe('')
  })

  it('says why it was refused and marks the part it names', async () => {
    keep('bolt')
    const refused: ApplyResult = { kind: 'refused', reason: 'bolt: Pick a stock.', partId: 'bolt' }
    applying.mockResolvedValueOnce(refused)
    show([BRACKET, BOLT])
    await panel().findByRole('button', { name: 'Apply' })
    await pressApply()
    expect(inMessages().getByRole('alert')).toHaveTextContent('bolt: Pick a stock.')
    // Apply points at why, while it is said.
    expect(panel().getByRole('button', { name: 'Apply' }).getAttribute('aria-describedby')).toBe(
      'assembly-messages',
    )
    expect(document.querySelector('[data-part-id="bolt"][data-refused]')).not.toBeNull()
    expect(row('bolt').getByRole('img', { name: 'bolt: Pick a stock.' })).toBeInTheDocument()
  })

  it('offers no Apply with none held, on a closed revision, or past Plan Part', async () => {
    const none = show([BRACKET, BOLT])
    expect(panel().queryByRole('button', { name: 'Apply' })).toBeNull()
    none.unmount()
    keep('bolt')
    const closed = show([BRACKET, BOLT], { locked: true })
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
    closed.unmount()
    show([BRACKET, BOLT].map((part) => ({ ...part, stage: 'review' as const })))
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
  })
})
