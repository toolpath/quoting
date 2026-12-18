import { describe, expect, it } from 'vitest'
import {
  assemblyPath,
  canBuildQuote,
  isPartTab,
  itemStagePath,
  notReadyToSend,
  partOpens,
  partPath,
  partRedirect,
  partStagePath,
  quotePath,
  resolvePartRoute,
  signOffProgress,
  tabFor,
  type PartTab,
} from './quote-route'
import { withRevision } from './revision-link'
import type { PartStage } from '@toolpath/quoting'

const part = ({ noQuote = false, estimated = false, unmarked = false } = {}) => ({
  noQuote,
  unmarked,
  state: {
    kind: 'priced' as const,
    review: estimated ? ('approved' as const) : ('new' as const),
    edited: false,
  },
})

describe('why the quote cannot go to the customer yet', () => {
  it('waits for its parts to be priced', () => {
    expect(notReadyToSend('pricing', [])).toBe('Pricing the parts…')
    expect(notReadyToSend('failed', [])).toBe('Quote pricing is unavailable')
  })

  it('waits for every part to be in Quote', () => {
    expect(notReadyToSend('priced', ['Housing'])).toBe('Move every part to Quote first')
    // Moved by assembly: once one is split, an item.
    expect(notReadyToSend('priced', ['Frame'], 'item')).toBe('Move every item to Quote first')
  })

  it('can go once every part is in Quote and priced', () => {
    expect(notReadyToSend('priced', [])).toBeNull()
  })
})

describe('whether the quote can be built', () => {
  it('opens with a part on it, signed off or not', () => {
    expect(canBuildQuote({ status: 'new', parts: [part()] })).toBe(true)
  })

  it('does not open with nothing on it', () => {
    expect(canBuildQuote({ status: 'new', parts: [] })).toBe(false)
    expect(canBuildQuote({ status: 'new', parts: [part({ noQuote: true })] })).toBe(false)
  })

  it('does not open with bodies not quoted alone on it: a part not marked is no part', () => {
    expect(canBuildQuote({ status: 'new', parts: [part({ unmarked: true })] })).toBe(false)
    expect(canBuildQuote({ status: 'new', parts: [part({ unmarked: true }), part()] })).toBe(true)
  })

  it('opens past new whatever the list in hand holds, which a search may have narrowed', () => {
    expect(canBuildQuote({ status: 'sent', parts: [] })).toBe(true)
  })
})

describe('a part’s pages', () => {
  const p1 = { id: 'p-1', assemblyId: 'a-1' }

  it('is its assembly’s page with the part chosen, at the estimate unless another tab is named', () => {
    expect(partPath('q-1', p1)).toBe('/quotes/q-1/assemblies/a-1?part=p-1')
    expect(partPath('q-1', p1, 'estimate')).toBe('/quotes/q-1/assemblies/a-1?part=p-1')
    expect(partPath('q-1', p1, 'plan')).toBe('/quotes/q-1/assemblies/a-1/plan?part=p-1')
  })

  it('carries the revision beside the part chosen', () => {
    expect(withRevision(partPath('q-1', p1, 'plan'), 2)).toBe(
      '/quotes/q-1/assemblies/a-1/plan?part=p-1&revision=2',
    )
    expect(withRevision(quotePath('q-1'), 2)).toBe('/quotes/q-1?revision=2')
  })

  it('knows its tabs', () => {
    expect(isPartTab('plan')).toBe(true)
    expect(isPartTab('estimate')).toBe(true)
    expect(isPartTab('toolpaths')).toBe(false)
    expect(isPartTab(undefined)).toBe(false)
  })

  it('opens on the page its stage works on: the plan in Plan Part and Review Plan, the estimate in Estimate', () => {
    expect(tabFor({ stage: 'setup' })).toBe('plan')
    expect(tabFor({ stage: 'review' })).toBe('plan')
    expect(tabFor({ stage: 'estimate' })).toBe('estimate')
    expect(partStagePath('q-1', { ...p1, stage: 'review' })).toBe(
      '/quotes/q-1/assemblies/a-1/plan?part=p-1',
    )
    expect(partStagePath('q-1', { ...p1, stage: 'estimate' })).toBe(
      '/quotes/q-1/assemblies/a-1?part=p-1',
    )
    expect(partOpens({ stage: 'estimate' })).toBe('Estimate')
    expect(partOpens({ stage: 'setup' })).toBe('Estimate')
  })

  it('has no page in Quote: the part opens on the quote’s Quote page, which its link says', () => {
    expect(tabFor({ stage: 'quote' })).toBeNull()
    expect(partStagePath('q-1', { ...p1, stage: 'quote' })).toBe('/quotes/q-1/quote')
    expect(partOpens({ stage: 'quote' })).toBe('Quote')
  })

  it('opens a split assembly on its own page by its stage, a part alone ×1 as its part', () => {
    const split = (stage: PartStage) => ({ id: 'a-1', single: false, lead: { ...p1, stage } })
    expect(itemStagePath('q-1', split('setup'))).toBe('/quotes/q-1/assemblies/a-1/plan')
    expect(itemStagePath('q-1', split('estimate'))).toBe('/quotes/q-1/assemblies/a-1')
    expect(itemStagePath('q-1', split('quote'))).toBe('/quotes/q-1/quote')
    const single = { id: 'a-1', single: true, lead: { ...p1, stage: 'estimate' as const } }
    expect(itemStagePath('q-1', single)).toBe('/quotes/q-1/assemblies/a-1?part=p-1')
  })

  it('takes a part’s page to the one its stage works on, and a part in Quote to the quote', () => {
    expect(partRedirect('q-1', { ...p1, stage: 'estimate' }, 'estimate')).toBeNull()
    expect(partRedirect('q-1', { ...p1, stage: 'review' }, 'plan')).toBeNull()
    expect(partRedirect('q-1', { ...p1, stage: 'review' }, 'estimate')).toBe(
      '/quotes/q-1/assemblies/a-1/plan?part=p-1',
    )
    expect(partRedirect('q-1', { ...p1, stage: 'estimate' }, 'plan')).toBe(
      '/quotes/q-1/assemblies/a-1?part=p-1',
    )
    // Approved into Quote while its estimate was open: on to the quote's Quote page, on either tab.
    expect(partRedirect('q-1', { ...p1, stage: 'quote' }, 'estimate')).toBe('/quotes/q-1/quote')
    expect(partRedirect('q-1', { ...p1, stage: 'quote' }, 'plan')).toBe('/quotes/q-1/quote')
  })
})

describe('reading a part page’s address', () => {
  /*
    A migrated assembly takes its anchor part's id: `bracket` is both the assembly and its first
    part. `bolt` is another part of it, and `plate` a part uploaded alone.
  */
  const member = (
    id: string,
    assemblyId: string,
    {
      stage = 'estimate',
      count = 1,
      unmarked = false,
      assemblyBodiesUnmarked = 0,
      stockBodyIndex = null as number | null,
    } = {},
  ) => ({
    id,
    assemblyId,
    stage: stage as PartStage,
    count,
    unmarked,
    assemblyBodiesUnmarked,
    stockBodyIndex,
  })
  const bracket = member('bracket', 'bracket')
  const bolt = member('bolt', 'bracket')
  const plate = member('plate', 'plate-assembly', { stage: 'review' })
  const parts = [bracket, bolt, plate]
  const read = (address: {
    assemblyId?: string
    partId?: string
    selected?: string | null
    tab?: PartTab
  }) => resolvePartRoute('q-1', parts, { selected: null, tab: 'estimate', ...address })

  it('opens the part an assembly address chooses', () => {
    expect(read({ assemblyId: 'bracket', selected: 'bolt' })).toEqual({ kind: 'part', part: bolt })
    expect(read({ assemblyId: 'bracket', selected: 'bracket' })).toEqual({
      kind: 'part',
      part: bracket,
    })
  })

  it('takes an old part address to its assembly’s, the part chosen, keeping the tab its stage opens', () => {
    expect(read({ partId: 'bolt' })).toEqual({
      kind: 'redirect',
      part: bolt,
      to: '/quotes/q-1/assemblies/bracket?part=bolt',
    })
    expect(read({ partId: 'plate', tab: 'plan' })).toEqual({
      kind: 'redirect',
      part: plate,
      to: '/quotes/q-1/assemblies/plate-assembly/plan?part=plate',
    })
    // A tab its stage does not open goes straight to the one it does: one step, not two.
    expect(read({ partId: 'plate' })).toMatchObject({
      to: '/quotes/q-1/assemblies/plate-assembly/plan?part=plate',
    })
  })

  it('never loops or mixes up a migrated assembly’s id with its anchor part’s', () => {
    // The old address of the anchor part names the assembly of the same id, with the part chosen…
    const anchor = read({ partId: 'bracket' })
    expect(anchor).toEqual({
      kind: 'redirect',
      part: bracket,
      to: '/quotes/q-1/assemblies/bracket?part=bracket',
    })
    // …which is where it stays: read as an assembly address, it is that part's page.
    expect(read({ assemblyId: 'bracket', selected: 'bracket' })).toEqual({
      kind: 'part',
      part: bracket,
    })
    // An assembly address is never read as a part's: a part's own id names no assembly.
    expect(read({ assemblyId: 'bolt', selected: 'bolt' })).toEqual({ kind: 'none' })
    expect(read({ assemblyId: 'plate', selected: 'plate' })).toEqual({ kind: 'none' })
    // Every redirect lands on an address that reads as a page, never as another redirect.
    for (const address of [{ partId: 'bracket' }, { partId: 'bolt' }, { partId: 'plate' }]) {
      const first = read(address)
      expect(first.kind).toBe('redirect')
      const to = new URL((first as { to: string }).to, 'https://app.test')
      const [, , , , assemblyId, tab] = to.pathname.split('/')
      expect(
        read({
          assemblyId: assemblyId!,
          selected: to.searchParams.get('part'),
          tab: (tab ?? 'estimate') as PartTab,
        }).kind,
      ).toBe('part')
    }
  })

  it('reads an address naming no part of this revision as no part, as before', () => {
    expect(read({ partId: 'gone' })).toEqual({ kind: 'none' })
    expect(read({ assemblyId: 'gone', selected: 'bolt' })).toEqual({ kind: 'none' })
    expect(read({})).toEqual({ kind: 'none' })
  })

  describe('on the Estimate page', () => {
    it('opens a split assembly without a part chosen on its own Estimate page, where it is', () => {
      expect(read({ assemblyId: 'bracket' })).toEqual({
        kind: 'assembly',
        assemblyId: 'bracket',
        parts: [bracket, bolt],
        tab: 'estimate',
        to: null,
      })
      // One part counted above 1 is split too: its count is edited there.
      const lugs = [member('lug', 'lug-assembly', { count: 3 })]
      expect(
        resolvePartRoute('q-1', lugs, {
          assemblyId: 'lug-assembly',
          selected: null,
          tab: 'estimate',
        }),
      ).toMatchObject({ kind: 'assembly', tab: 'estimate', to: null })
    })

    it('opens a part chosen on its own estimate, a part counted 0 among them', () => {
      const counted = [member('bracket', 'bracket', { count: 0 }), bolt]
      const chosen = (selected: string) =>
        resolvePartRoute('q-1', counted, { assemblyId: 'bracket', selected, tab: 'estimate' })
      expect(chosen('bolt')).toEqual({ kind: 'part', part: bolt })
      expect(chosen('bracket')).toEqual({ kind: 'part', part: counted[0] })
    })

    it('drops a part chosen that is not one of its parts, falling back to the assembly’s page', () => {
      expect(read({ assemblyId: 'bracket', selected: 'plate' })).toEqual({
        kind: 'assembly',
        assemblyId: 'bracket',
        parts: [bracket, bolt],
        tab: 'estimate',
        to: '/quotes/q-1/assemblies/bracket',
      })
      // On the Plan tab its stage does not open, to the assembly's Estimate page in one step.
      expect(read({ assemblyId: 'bracket', tab: 'plan' })).toMatchObject({
        kind: 'assembly',
        tab: 'estimate',
        to: '/quotes/q-1/assemblies/bracket',
      })
    })

    it('opens an assembly of one part ×1 on that part, as a part alone always opened', () => {
      const sole = member('sole', 'sole-assembly')
      expect(
        resolvePartRoute('q-1', [sole], {
          assemblyId: 'sole-assembly',
          selected: null,
          tab: 'estimate',
        }),
      ).toEqual({
        kind: 'redirect',
        part: sole,
        to: '/quotes/q-1/assemblies/sole-assembly?part=sole',
      })
    })

    it('keeps a split assembly in Quote on its Estimate page, where its counts are edited', () => {
      const approved = [
        member('frame', 'frame', { stage: 'quote', count: 0 }),
        member('pin', 'frame', { stage: 'quote' }),
      ]
      const at = (address: { selected: string | null; tab: PartTab }) =>
        resolvePartRoute('q-1', approved, { assemblyId: 'frame', ...address })
      expect(at({ selected: null, tab: 'estimate' })).toEqual({
        kind: 'assembly',
        assemblyId: 'frame',
        parts: approved,
        tab: 'estimate',
        to: null,
      })
      // Its parts, or its plan, have no page in Quote: on to the quote, as a part in Quote goes.
      expect(at({ selected: 'pin', tab: 'estimate' })).toEqual({
        kind: 'redirect',
        part: approved[1],
        to: '/quotes/q-1/quote',
      })
      expect(at({ selected: null, tab: 'plan' })).toEqual({
        kind: 'redirect',
        part: approved[1],
        to: '/quotes/q-1/quote',
      })
    })

    it('opens an assembly of one part ×1 in Quote on the quote, as a part in Quote opens', () => {
      const sole = member('sole', 'sole-assembly', { stage: 'quote' })
      expect(
        resolvePartRoute('q-1', [sole], {
          assemblyId: 'sole-assembly',
          selected: null,
          tab: 'estimate',
        }),
      ).toEqual({ kind: 'redirect', part: sole, to: '/quotes/q-1/quote' })
    })
  })

  describe('on the Plan page', () => {
    // `frame` and `pin` are an assembly in Plan Part; `lug` an assembly of one part counted 3.
    const frame = member('frame', 'frame', { stage: 'setup' })
    const pin = member('pin', 'frame', { stage: 'setup', count: 0 })
    const lug = member('lug', 'lug-assembly', { stage: 'setup', count: 3 })
    const sole = member('sole', 'sole-assembly', { stage: 'setup' })
    const onPlan = [frame, pin, lug, sole, plate]
    const plan = (address: { assemblyId?: string; partId?: string; selected?: string | null }) =>
      resolvePartRoute('q-1', onPlan, { selected: null, tab: 'plan', ...address })

    it('opens a split assembly without a part chosen in assembly mode, where it is', () => {
      expect(plan({ assemblyId: 'frame' })).toEqual({
        kind: 'assembly',
        assemblyId: 'frame',
        parts: [frame, pin],
        tab: 'plan',
        to: null,
      })
      // One part counted above 1 is split too: its copies are shown as its count.
      expect(plan({ assemblyId: 'lug-assembly' })).toEqual({
        kind: 'assembly',
        assemblyId: 'lug-assembly',
        parts: [lug],
        tab: 'plan',
        to: null,
      })
    })

    it('opens a part chosen in part mode, a part counted 0 among them', () => {
      expect(plan({ assemblyId: 'frame', selected: 'pin' })).toEqual({ kind: 'part', part: pin })
      expect(plan({ assemblyId: 'lug-assembly', selected: 'lug' })).toEqual({
        kind: 'part',
        part: lug,
      })
    })

    it('drops a part chosen that is not one of its parts, falling back to assembly mode', () => {
      expect(plan({ assemblyId: 'frame', selected: 'plate' })).toEqual({
        kind: 'assembly',
        assemblyId: 'frame',
        parts: [frame, pin],
        tab: 'plan',
        to: '/quotes/q-1/assemblies/frame/plan',
      })
      // On the Estimate tab its stage does not open, to the Plan page's assembly mode in one step.
      expect(
        resolvePartRoute('q-1', onPlan, { assemblyId: 'frame', selected: null, tab: 'estimate' }),
      ).toMatchObject({ kind: 'assembly', to: '/quotes/q-1/assemblies/frame/plan' })
      // And the address it lands on is assembly mode, not another redirect.
      expect(plan({ assemblyId: 'frame' })).toMatchObject({ to: null })
    })

    it('opens an assembly of one part ×1 on that part, as a part alone always opened', () => {
      expect(plan({ assemblyId: 'sole-assembly' })).toEqual({
        kind: 'redirect',
        part: sole,
        to: '/quotes/q-1/assemblies/sole-assembly/plan?part=sole',
      })
      expect(plan({ assemblyId: 'sole-assembly', selected: 'frame' })).toMatchObject({
        to: '/quotes/q-1/assemblies/sole-assembly/plan?part=sole',
      })
      expect(plan({ assemblyId: 'sole-assembly', selected: 'sole' })).toEqual({
        kind: 'part',
        part: sole,
      })
    })

    it('keeps one part ×1 with bodies not quoted in assembly mode, where they are marked', () => {
      const marked = member('marked', 'three-bodies', { stage: 'setup', assemblyBodiesUnmarked: 2 })
      expect(
        resolvePartRoute('q-1', [marked], {
          assemblyId: 'three-bodies',
          selected: null,
          tab: 'plan',
        }),
      ).toEqual({
        kind: 'assembly',
        assemblyId: 'three-bodies',
        parts: [marked],
        tab: 'plan',
        to: null,
      })
    })

    it('opens assembly mode for one part ×1 cut from a blank of its file, drawn round it', () => {
      const blank = member('blank', 'blank-and-part', { stage: 'setup', count: 0, unmarked: true })
      const cut = member('cut', 'blank-and-part', { stage: 'setup', stockBodyIndex: 0 })
      expect(
        resolvePartRoute('q-1', [blank, cut], {
          assemblyId: 'blank-and-part',
          selected: null,
          tab: 'plan',
        }),
      ).toMatchObject({ kind: 'assembly', parts: [blank, cut], to: null })
    })

    it('opens assembly mode for a part not marked, which is a body with no page', () => {
      const upload = member('upload', 'file', {
        stage: 'setup',
        count: 0,
        unmarked: true,
        assemblyBodiesUnmarked: 3,
      })
      expect(
        resolvePartRoute('q-1', [upload], { assemblyId: 'file', selected: 'upload', tab: 'plan' }),
      ).toEqual({
        kind: 'assembly',
        assemblyId: 'file',
        parts: [upload],
        tab: 'plan',
        to: '/quotes/q-1/assemblies/file/plan',
      })
    })

    it('still takes an old part address to its part, never to assembly mode', () => {
      expect(plan({ partId: 'pin' })).toEqual({
        kind: 'redirect',
        part: pin,
        to: '/quotes/q-1/assemblies/frame/plan?part=pin',
      })
    })

    it('names the assembly’s own page', () => {
      expect(assemblyPath('q-1', 'frame')).toBe('/quotes/q-1/assemblies/frame/plan')
      expect(assemblyPath('q-1', 'frame', 'estimate')).toBe('/quotes/q-1/assemblies/frame')
    })
  })

  it('takes a part on a tab its stage does not open to the one it does', () => {
    expect(read({ assemblyId: 'plate-assembly', selected: 'plate' })).toEqual({
      kind: 'redirect',
      part: plate,
      to: '/quotes/q-1/assemblies/plate-assembly/plan?part=plate',
    })
  })
})

describe('how far the sign-off has got', () => {
  const member = (assemblyId: string, { count = 1, signedOff = false, noQuote = false } = {}) => ({
    name: assemblyId,
    assemblyId,
    assemblyName: assemblyId,
    count,
    noQuote,
    state: {
      kind: 'priced' as const,
      review: signedOff ? ('approved' as const) : ('new' as const),
      edited: false,
    },
  })

  it('counts each assembly once, signed off once every part made is', () => {
    expect(
      signOffProgress([
        member('solo', { signedOff: true }),
        member('fixture', { signedOff: true }),
        member('fixture'),
        member('spare', { noQuote: true }),
      ]),
    ).toEqual({ outstanding: 1, quoted: 2 })
  })

  it('never counts a part counted 0 as not approved', () => {
    expect(
      signOffProgress([member('fixture', { signedOff: true }), member('fixture', { count: 0 })]),
    ).toEqual({ outstanding: 0, quoted: 1 })
  })
})
