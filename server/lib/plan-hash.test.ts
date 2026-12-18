import { describe, expect, it, vi } from 'vitest'
import type { DraftPlan } from '@toolpath/plan'
import type { EntityManager } from 'typeorm'
import type { StoredDraftPlan } from '../data/entities/part-plan-draft'
import { fingerprintText, planInputsOf } from '@toolpath/quoting/pipeline'
import { log } from '../log'
import {
  partFingerprint,
  plannedDraft,
  plannedDraftsFor,
  readPlannedDraft,
  readStoredPlan,
  sentDraft,
  stampedPlan,
} from './plan-hash'

const up = { x: 0, y: 0, z: 1 }
const crib = [{ kind: 'implicit' as const, id: 'lib-a' }]

const draft = {
  setups: [],
  mayAddSetups: true,
  doneRegions: [],
  doneKernelVersion: null,
  kernelVersion: null,
  threads: [{ regions: [3], preparationId: 'prep-1', threading: null }],
}

/** A plan as saved, of one 3 axis setup on `m1` held as `workholding`. */
const savedPlan = (workholding: 'syntheticVise' | 'thinAir' = 'syntheticVise'): DraftPlan => ({
  mayAddSetups: true,
  setups: [
    {
      id: 'top',
      name: 'Top',
      machineProfileId: 'm1',
      toolCrib: crib,
      workholding,
      process: '3axis' as const,
      direction: up,
      features: [{ tag: 'b' }, { tag: 'a' }],
    },
  ],
})

/**
 * A draft row as stored: saved before `plan` (`setups`), or with one, stamped with the row's version
 * unless it has a stamp of its own; saved once unless it says.
 */
const row = ({
  plan,
  version = 1,
  ...stored
}: {
  plan?: DraftPlan | StoredDraftPlan
  setups?: Array<unknown>
  version?: number
}) => ({
  plan: plan ? { version, ...plan } : null,
  setups: [],
  additionalDirections: null,
  version,
  doneRegions: [],
  doneKernelVersion: null,
  kernelVersion: 'k1',
  threads: [],
  ...stored,
})
const oldTop = { id: 'top', name: 'Top', direction: up, features: ['b', 'a'], groups: [] }

/**
 * A draft saved before `plan` that can't be read as one: seventy setups each held its own
 * way, more than the sixty-four setups a plan takes.
 */
const unreadableRow = () =>
  row({
    setups: Array.from({ length: 70 }, (_, at) => ({
      id: `s${at}`,
      name: `Setup ${at}`,
      direction: { x: Math.sin(at / 40), y: 0, z: Math.cos(at / 40) },
      features: [],
      groups: [],
    })),
  })

describe('threads in what a part is planned from', () => {
  it('counts stated threads in the fingerprint', () => {
    expect(sentDraft(draft)).toEqual(draft)
    const part = { machineProfileId: null, toolCrib: null }
    expect(partFingerprint(part, draft)).not.toBe(partFingerprint(part, { ...draft, threads: [] }))
  })

  it('sends a stored thread only as the Plan page reads it', () => {
    const unread = { regions: [4], preparationId: 'prep-1', threading: { name: 'not a thread' } }
    const stored = { ...draft, threads: [...draft.threads, unread] } as typeof draft
    expect(sentDraft(stored)?.threads).toEqual(draft.threads)
  })
})

describe('a stored draft’s plan', () => {
  const part = { id: 'p1', machineProfileId: 'm1', toolCrib: crib }

  it('reads a plan saved as it is, checked as a save checks it', () => {
    expect(readStoredPlan(row({ plan: savedPlan() }), part)).toEqual(savedPlan())
    const unread = { setups: [{ id: 'top', name: 'Top' }] } as unknown as DraftPlan
    expect(readStoredPlan(row({ plan: unread }), part)).toEqual({ invalid: { kind: 'notAPlan' } })
  })

  it('reads a draft saved before `plan` as setups on the part’s machine and crib, in a vise', () => {
    expect(readStoredPlan(row({ setups: [oldTop] }), part)).toEqual({
      mayAddSetups: true,
      setups: [
        {
          id: 'top',
          name: 'Top',
          machineProfileId: 'm1',
          toolCrib: crib,
          workholding: 'syntheticVise',
          process: '3axis',
          direction: up,
          features: [{ tag: 'b' }, { tag: 'a' }],
        },
      ],
    })
    expect(readStoredPlan(row({}), part)).toEqual({ mayAddSetups: true, setups: [] })
    // Saved then as letting Toolpath add no setup.
    expect(
      readStoredPlan({ ...row({ setups: [oldTop] }), additionalDirections: [] }, part),
    ).toMatchObject({ mayAddSetups: false })
  })
})

describe('the draft as planned', () => {
  const part = { id: 'p1', machineProfileId: 'm1', toolCrib: crib }

  it('plans no draft, or one of no setups, as stating nothing; a part with none starts adding no setups', () => {
    expect(plannedDraft(null, part)).toEqual({
      stated: false,
      unreadable: false,
      setups: [],
      mayAddSetups: false,
      doneRegions: [],
      doneKernelVersion: null,
      kernelVersion: null,
      threads: [],
    })
    // A draft saved before `plan`, never saying: free to add, as it was read.
    expect(plannedDraft(row({}), part)).toMatchObject({ setups: [], mayAddSetups: true })
    expect(plannedDraft(row({ plan: { mayAddSetups: false, setups: [] } }), part)).toMatchObject({
      stated: false,
      setups: [],
      mayAddSetups: false,
    })
  })

  it('reads a plan row as saved', () => {
    expect(plannedDraft(row({ plan: savedPlan('thinAir') }), part)).toMatchObject({
      ...savedPlan('thinAir'),
      stated: true,
      unreadable: false,
    })
  })

  it('says only a plan of setups a person saved is stated', () => {
    expect(plannedDraft(row({ plan: savedPlan() }), part).stated).toBe(true)
    expect(plannedDraft(row({ plan: { mayAddSetups: true, setups: [] } }), part).stated).toBe(false)
    expect(plannedDraft(row({ setups: [oldTop] }), part).stated).toBe(false)
  })

  it('reads a plan stamped with the row’s version, and none of the stamp, fingerprint included', () => {
    const stamped = row({ plan: stampedPlan(savedPlan(), 3), version: 3 })
    expect(readStoredPlan(stamped, part)).toEqual(savedPlan())
    expect(plannedDraft(stamped, part).stated).toBe(true)
    expect(partFingerprint(part, plannedDraft(stamped, part))).toBe(
      partFingerprint(part, plannedDraft(row({ plan: savedPlan() }), part)),
    )
  })

  it('reads the columns saved before `plan` once a save by an earlier release passed its stamp', () => {
    const other = { ...savedPlan(), mayAddSetups: false }
    // Saved at 3 by this release, then at 4 by one that writes only `setups`.
    const passed = row({ plan: stampedPlan(other, 3), setups: [oldTop], version: 4 })
    expect(readStoredPlan(passed, part)).toEqual(readStoredPlan(row({ setups: [oldTop] }), part))
    expect(plannedDraft(passed, part).stated).toBe(false)
  })

  it('reads the columns saved before `plan` where the plan has no stamp: no release stored one', () => {
    const unstamped = {
      ...row({ setups: [oldTop] }),
      plan: savedPlan('thinAir') as StoredDraftPlan,
    }
    expect(readStoredPlan(unstamped, part)).toEqual(readStoredPlan(row({ setups: [oldTop] }), part))
    expect(plannedDraft(unstamped, part).stated).toBe(false)
  })

  it('fingerprints an old draft, upgraded, as origin/main did, and as its next save', () => {
    const text = (stored: Parameters<typeof plannedDraft>[0]) =>
      fingerprintText(planInputsOf({ materialId: 'al', ...part }, plannedDraft(stored, part)))
    // `origin/main`'s text for the same part (machine `m1`, crib `lib-a`) and its setups.
    expect(text(row({ setups: [oldTop] }))).toBe(
      '{"done":null,"machineProfileId":"m1","materialId":"al","statement":' +
        '[[{"direction":{"x":0,"y":0,"z":1},"features":["a","b"]}]],"stock":null,' +
        '"toolCrib":["lib-a"]}',
    )
    expect(text(row({ setups: [oldTop] }))).toBe(text(row({ plan: savedPlan() })))
    // And one never edited as a part never planned by hand.
    expect(text(null)).toBe(
      '{"done":null,"machineProfileId":"m1","materialId":"al","statement":null,"stock":null,' +
        '"toolCrib":["lib-a"]}',
    )
    // Whatever a draft of no setups says of adding setups: Toolpath adds any.
    expect(text(row({ plan: { mayAddSetups: false, setups: [] } }))).toBe(text(null))
    expect(text(row({ plan: { mayAddSetups: true, setups: [] } }))).toBe(text(null))
  })

  it('fingerprints a part of no machine and no crib as origin/main did: no machine, no crib', () => {
    const bare = { id: 'p2', machineProfileId: null, toolCrib: [] }
    const text = (stored: Parameters<typeof plannedDraft>[0]) =>
      fingerprintText(planInputsOf({ materialId: 'al', ...bare }, plannedDraft(stored, bare)))
    expect(text(null)).toBe(
      '{"done":null,"machineProfileId":null,"materialId":"al","statement":null,"stock":null,' +
        '"toolCrib":[]}',
    )
    expect(text(row({ setups: [oldTop] }))).toBe(
      '{"done":null,"machineProfileId":null,"materialId":"al","statement":' +
        '[[{"direction":{"x":0,"y":0,"z":1},"features":["a","b"]}]],"stock":null,"toolCrib":[]}',
    )
  })
})

describe('a stored draft that can’t be read', () => {
  const part = { id: 'p1', machineProfileId: 'm1', toolCrib: crib }

  it('is read as stating nothing, unreadable, its faces done kept, and says so once in the log', () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    const planned = plannedDraft({ ...unreadableRow(), doneRegions: [4] }, part)
    // Read again, as every pass reads it: logged once a process, not on each read.
    plannedDraft(unreadableRow(), part)
    expect(planned).toMatchObject({
      stated: false,
      unreadable: true,
      setups: [],
      mayAddSetups: false,
      doneRegions: [4],
    })
    expect(warn).toHaveBeenCalledExactlyOnceWith('A stored plan draft could not be read', {
      partId: 'p1',
      invalid: 'tooManySetups',
    })
    // Its contents are not logged.
    expect(JSON.stringify(warn.mock.calls)).not.toContain('s0')
    warn.mockRestore()
  })

  it('is listed with the rest, read alone too, nothing thrown', async () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined)
    const rows = [
      { partId: 'p1', ...unreadableRow() },
      { partId: 'p2', ...row({ plan: savedPlan() }) },
    ]
    const manager = {
      find: async () => rows,
      findOneBy: async () => rows[0],
    } as unknown as EntityManager
    const listed = await plannedDraftsFor([part, { ...part, id: 'p2' }], manager)
    expect(listed.get('p1')).toMatchObject({ unreadable: true })
    expect(listed.get('p2')).toMatchObject({ unreadable: false, stated: true })
    expect(await readPlannedDraft(part, manager)).toMatchObject({ unreadable: true })
    warn.mockRestore()
  })
})

describe('reading drafts as planned', () => {
  const part = { id: 'p1', machineProfileId: null, toolCrib: [] }

  it('reads the draft rows alone: no assembly, whatever the part has', async () => {
    const find = vi.fn(async () => [{ partId: 'p1', ...row({ setups: [oldTop] }) }])
    const findOneBy = vi.fn(async () => null)
    const manager = { find, findOneBy } as unknown as EntityManager
    const listed = await plannedDraftsFor([part], manager)
    expect(listed.get('p1')?.setups[0]).toMatchObject({ machineProfileId: '', toolCrib: [] })
    expect(find).toHaveBeenCalledOnce()
    expect(find.mock.calls[0]).toEqual([
      expect.objectContaining({ name: 'PartPlanDraft' }),
      expect.anything(),
    ])
    expect((await readPlannedDraft(part, manager)).setups).toEqual([])
    expect(findOneBy).toHaveBeenCalledOnce()
    expect(findOneBy.mock.calls[0]).toEqual([
      expect.objectContaining({ name: 'PartPlanDraft' }),
      { partId: 'p1' },
    ])
  })
})

describe('an old draft with an indexed setup, read with its machines’ tilts', () => {
  const side = { x: 1, y: 0, z: 0 }
  const down = { x: 0, y: 0, z: -1 }
  const MILL = '00000000-0000-4000-8000-0000000000aa'
  /** Saved before `plan`: a 3+2 setup from above, turned to the side and to the bottom. */
  const indexed = row({
    setups: [
      {
        id: 'top',
        name: 'Top',
        direction: up,
        process: '3+2',
        features: ['a'],
        groups: [
          { id: 'side', name: 'Side', direction: side, features: ['b'], groups: [] },
          { id: 'under', name: 'Under', direction: down, features: ['c'], groups: [] },
        ],
      },
    ],
  })
  const shape = (setups: DraftPlan['setups']) =>
    setups.map(({ id, process, direction, features }) => ({ id, process, direction, features }))

  it('splits every orientation of a part with no machine into its own 3 axis setup, as it was sent', async () => {
    const part = { id: 'p1', machineProfileId: null, toolCrib: [] }
    const query = vi.fn()
    const manager = { find: vi.fn(async () => [{ partId: 'p1', ...indexed }]), query }
    const planned = (await plannedDraftsFor([part], manager as unknown as EntityManager)).get('p1')!
    expect(shape(planned.setups)).toEqual([
      { id: 'top', process: '3axis', direction: up, features: [{ tag: 'a' }] },
      { id: 'side', process: '3axis', direction: side, features: [{ tag: 'b' }] },
      { id: 'under', process: '3axis', direction: down, features: [{ tag: 'c' }] },
    ])
    // No machine named: nothing to read.
    expect(query).not.toHaveBeenCalled()
  })

  it('keeps what the machine of the part’s workspace tilts to, and splits the rest', async () => {
    const part = { id: 'p1', machineProfileId: MILL, toolCrib: [] }
    const query = vi.fn(async () => [
      { partId: 'p1', id: MILL, processes: ['3axis', '3+2'], maxTiltDeg: null },
    ])
    const findOneBy = vi.fn(async () => indexed)
    const manager = { findOneBy, query } as unknown as EntityManager
    const planned = await readPlannedDraft(part, manager)
    // 90° (none stated reads as the backfill’s) reaches the side, never the bottom.
    expect(shape(planned.setups)).toEqual([
      {
        id: 'top',
        process: '3+2',
        direction: up,
        features: [{ tag: 'a' }, { tag: 'b', direction: side }],
      },
      { id: 'under', process: '3axis', direction: down, features: [{ tag: 'c' }] },
    ])
    // Scoped to the workspace of the part's quote.
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('m."workspaceId" = q."workspaceId"'),
      [['p1'], [MILL]],
    )
  })

  it('reads a draft with no indexed setup without reading any machine', async () => {
    const query = vi.fn()
    const findOneBy = vi.fn(async () => row({ setups: [oldTop] }))
    const manager = { findOneBy, query } as unknown as EntityManager
    await readPlannedDraft({ id: 'p1', machineProfileId: MILL, toolCrib: [] }, manager)
    expect(query).not.toHaveBeenCalled()
  })

  it('reads a 3+2 setup stored with its frames, an empty one too, as it is, without reading any machine', async () => {
    const query = vi.fn()
    const framed = {
      id: 'top',
      name: 'Top',
      machineProfileId: MILL,
      toolCrib: [],
      workholding: 'syntheticVise' as const,
      process: '3+2' as const,
      direction: up,
      features: [{ tag: 'b', direction: side }],
      frames: [side, down],
    }
    const findOneBy = vi.fn(async () => row({ plan: { mayAddSetups: false, setups: [framed] } }))
    const manager = { findOneBy, query } as unknown as EntityManager
    const planned = await readPlannedDraft(
      { id: 'p1', machineProfileId: MILL, toolCrib: [] },
      manager,
    )
    expect(planned.setups).toEqual([framed])
    expect(query).not.toHaveBeenCalled()
  })

  it('copies a part’s crib onto its old setups as it was sent: each library once, the first sixteen', () => {
    const libraries = Array.from({ length: 17 }, (_, at) => ({
      kind: 'implicit' as const,
      id: `lib-${at}`,
    }))
    const planned = plannedDraft(row({ setups: [oldTop] }), {
      id: 'p1',
      machineProfileId: null,
      toolCrib: [libraries[0]!, ...libraries],
    })
    expect(planned.unreadable).toBe(false)
    expect(planned.setups[0]!.toolCrib).toEqual(libraries.slice(0, 16))
  })
})
